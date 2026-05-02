import { config } from "../config.js";
import { logger } from "../utils/logger.js";
import { chat, reasoningChat, stripReasoning } from "../llm/claude.js";
import {
    getSystemPrompt,
    getReasoningSystemPrompt,
} from "./system-prompt.js";
import { memoryManager } from "../memory/manager.js";
import { pruneContext } from "../memory/context-pruner.js";
import { saveChatSession, loadChatSession } from "../memory/supabase-vector.js";
import { getThinkingConfig } from "../llm/thinking.js";
import type { ToolRegistry, ToolDefinition } from "../tools/registry.js";
import type { MessageParam, ToolUseBlock, ContentBlock, ToolCall } from "../llm/claude.js";

/**
 * In-memory conversation history per chat.
 */
const conversations = new Map<number, MessageParam[]>();

/** Extract the final text from content blocks */
function extractText(content: ContentBlock[] | string | null): string {
    if (!content) return "";
    if (typeof content === "string") return content;
    return content
        .filter((block) => block.type === "text" && block.text)
        .map((block) => block.text!)
        .join("\n");
}

/** Extract tool_use blocks from the tool model's response */
function extractToolUses(content: ContentBlock[]): ToolUseBlock[] {
    return content.filter(
        (block): block is ToolUseBlock =>
            block.type === "tool_use" && !!block.id && !!block.name
    );
}

/** Get conversation history (for /compact command) */
export function getConversation(chatId: number): MessageParam[] {
    return conversations.get(chatId) ?? [];
}

/** Set conversation history (after compaction) */
export function setConversation(chatId: number, messages: MessageParam[]): void {
    conversations.set(chatId, messages);
}

/**
 * Unified agentic loop.
 *
 * Uses a SINGLE model that both reasons and calls tools natively.
 * The model sees the full conversation + tool results in each iteration,
 * so it can chain multiple tool calls without losing context.
 *
 * Flow:
 *   1. User message added to conversation
 *   2. Tool model called with full context + all tools
 *   3. If model calls tools → execute them → feed results back → repeat
 *   4. If model gives text answer → done
 *   5. Max 20 iterations before graceful stop
 */
export async function runAgentLoop(
    chatId: number,
    userMessage: string,
    toolRegistry: ToolRegistry
): Promise<string> {
    // Restore session if first message
    if (!conversations.has(chatId)) {
        const restored = await loadChatSession(chatId);
        conversations.set(chatId, restored);
        if (restored.length > 0) {
            logger.info("Restored session from Supabase", { chatId, messages: restored.length });
        }
    }
    let messages = conversations.get(chatId)!;

    // Add user message
    messages.push({ role: "user", content: userMessage });

    // Auto-prune context
    messages = await pruneContext(messages, chatId);
    conversations.set(chatId, messages);

    // Recall memory context
    let memoryContext = "";
    try {
        memoryContext = await memoryManager.recall(chatId, userMessage);
    } catch (err) {
        logger.error("Memory recall failed", { error: err instanceof Error ? err.message : String(err) });
    }

    const systemPrompt = getSystemPrompt();
    const fullSystemPrompt = memoryContext
        ? `${systemPrompt}\n\n## Context from memory\n${memoryContext}`
        : systemPrompt;

    const tools = toolRegistry.getAll();
    const thinkingConfig = getThinkingConfig(chatId);
    const maxIterations = Math.max(config.MAX_AGENT_ITERATIONS, 20); // at least 20

    logger.debug("Thinking level", {
        level: thinkingConfig.level,
        skipReasoning: thinkingConfig.skipReasoning,
    });

    // ── Unified agentic loop ──────────────────────────────────────────────────
    // Track per-run tool failure counts so we can detect retry storms.
    // If the same tool fails 3+ times (e.g. unknown tool, repeated crashes)
    // we inject a note telling the model to stop retrying it.
    // Mirrors openclaw's agent/tools loop-detection fix (2026.4.11).
    const toolFailureCounts = new Map<string, number>();
    const MAX_TOOL_RETRIES = 3;

    let iterations = 0;

    while (iterations < maxIterations) {
        iterations++;
        logger.debug(`Agent loop iteration ${iterations}/${maxIterations}`);

        // Call the tool model with full conversation context
        const response = await chat({
            systemPrompt: fullSystemPrompt,
            messages,
            tools,
            chatId,
        });

        const toolUses = extractToolUses(response.content);
        const textContent = extractText(response.content);

        // ── No tool calls: final text answer ────────────────────────────────
        if (toolUses.length === 0) {
            const finalAnswer = stripReasoning(textContent.trim()) || "(No response generated)";

            // Add to conversation history
            messages.push({ role: "assistant", content: finalAnswer });
            trimConversation(chatId);

            // Persist in background
            memoryManager.commit(chatId, userMessage, finalAnswer).catch(() => { });
            saveChatSession(chatId, conversations.get(chatId) ?? []).catch(() => { });

            logger.info(`Agent loop completed in ${iterations} iteration(s)`);
            return finalAnswer;
        }

        // ── Tool calls: build proper OpenAI-format tool call messages ────────
        // Record the assistant turn with tool_calls (OpenAI format)
        const toolCallObjects: ToolCall[] = toolUses.map((tu) => ({
            id: tu.id,
            type: "function" as const,
            function: {
                name: tu.name,
                arguments: JSON.stringify(tu.input),
            },
        }));

        messages.push({
            role: "assistant",
            content: textContent || null,
            tool_calls: toolCallObjects,
        });

        logger.info(`Executing ${toolUses.length} tool(s) in parallel`, {
            tools: toolUses.map((t) => t.name),
        });

        // ── Execute tools in parallel ────────────────────────────────────────
        // Tools that operate on a specific Telegram chat need the chat_id.
        // The agent often omits it (it doesn't know its own chat ID), so we
        // inject it automatically for any scheduling-related tool call.
        const CHAT_ID_TOOLS = new Set([
            "schedule_reminder",
            "schedule_task",
            "list_scheduled_tasks",
            "cancel_scheduled_task",
        ]);

        const toolResultPromises = toolUses.map(async (toolUse) => {
            try {
                const rawInput = toolUse.input as Record<string, unknown>;
                const input = CHAT_ID_TOOLS.has(toolUse.name) && !rawInput.chat_id
                    ? { ...rawInput, chat_id: chatId }
                    : rawInput;

                const result = await toolRegistry.execute(
                    toolUse.name,
                    input
                );
                logger.debug(`Tool "${toolUse.name}" completed`);
                return { id: toolUse.id, name: toolUse.name, result };
            } catch (err) {
                const errMsg = err instanceof Error ? err.message : String(err);
                logger.error(`Tool "${toolUse.name}" failed`, { error: errMsg });
                return { id: toolUse.id, name: toolUse.name, result: `Error: ${errMsg}` };
            }
        });

        const toolResults = await Promise.all(toolResultPromises);

        // Feed each tool result back as a proper tool message
        for (const { id, name, result } of toolResults) {
            messages.push({
                role: "tool",
                content: result,
                tool_call_id: id,
            });

            // Track failures for retry-loop detection
            if (typeof result === "string" && result.startsWith("Error:")) {
                toolFailureCounts.set(name, (toolFailureCounts.get(name) ?? 0) + 1);
            }
        }

        // Inject a system note for any tool that has crossed the retry threshold,
        // so the model stops wasting iterations on it and finds another approach.
        const stuckTools = [...toolFailureCounts.entries()].filter(
            ([, count]) => count >= MAX_TOOL_RETRIES
        );
        if (stuckTools.length > 0) {
            const notice = stuckTools
                .map(([t, c]) => `"${t}" (failed ${c} times)`)
                .join(", ");
            messages.push({
                role: "user",
                content: `[SYSTEM NOTE: The following tool(s) keep failing and should NOT be retried: ${notice}. Please provide the best response you can without them.]`,
            });
            // Reset counts so the note isn't duplicated every iteration
            for (const [t] of stuckTools) toolFailureCounts.set(t, 0);
        }

        // Loop — model will see the tool results and either call more tools or give a final answer
    }

    // Safety limit reached
    logger.warn(`Agent loop hit iteration limit (${maxIterations})`);

    // Try to return the last meaningful assistant message
    for (let i = messages.length - 1; i >= 0; i--) {
        const msg = messages[i];
        if (msg.role === "assistant" && !msg.tool_calls) {
            const partialText = extractText(msg.content);
            if (partialText) {
                return `${partialText}\n\n⚠️ Reached max steps for this request. Ask me to continue if needed.`;
            }
        }
    }

    return "⚠️ I reached the maximum number of steps. Please try a simpler request or ask me to continue.";
}

/**
 * Trim conversation to prevent unbounded memory growth.
 * Keeps the last N message pairs.
 */
const MAX_HISTORY_PAIRS = 30;

function trimConversation(chatId: number): void {
    const messages = conversations.get(chatId);
    if (!messages) return;

    const maxMessages = MAX_HISTORY_PAIRS * 3;
    if (messages.length > maxMessages) {
        const trimmed = messages.slice(-maxMessages);
        conversations.set(chatId, trimmed);
        logger.debug(`Trimmed conversation for chat ${chatId}`, {
            before: messages.length,
            after: trimmed.length,
        });
    }
}

/**
 * Tool for the agent to introspect on its own state.
 */
export const agentStatusTool: ToolDefinition = {
    name: "agent_status",
    description: "Get information about the current agent session, including conversation length and configuration.",
    inputSchema: {
        type: "object",
        properties: {
            chat_id: { type: "number", description: "The ID of the current chat" }
        },
        required: ["chat_id"]
    },
    async execute(input: Record<string, any>) {
        const chatId = input.chat_id as number;
        const messages = conversations.get(chatId) || [];
        const thinking = getThinkingConfig(chatId);

        return JSON.stringify({
            messages_count: messages.length,
            max_iterations: Math.max(config.MAX_AGENT_ITERATIONS, 20),
            thinking_level: thinking.level,
            history_limit_pairs: MAX_HISTORY_PAIRS,
            environment: process.env.NODE_ENV || "development"
        });
    }
};

/** Clear conversation history for a chat (useful for /clear command) */
export function clearConversation(chatId: number): void {
    conversations.delete(chatId);
    logger.info(`Cleared conversation for chat ${chatId}`);
}
