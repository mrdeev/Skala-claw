import { reasoningChat } from "../llm/claude.js";
import { logger } from "../utils/logger.js";
import type { MessageParam } from "../llm/claude.js";

// ─── Token estimation ───────────────────────────────────────────────

/** Fast token estimation: ~4 characters per token on average */
export function estimateTokens(text: string): number {
    return Math.ceil(text.length / 4);
}

/** Estimate total tokens in a message array */
export function estimateMessagesTokens(messages: MessageParam[]): number {
    let total = 0;
    for (const msg of messages) {
        const text =
            typeof msg.content === "string"
                ? msg.content
                : Array.isArray(msg.content)
                    ? msg.content
                        .filter((b) => b.type === "text" && b.text)
                        .map((b) => b.text!)
                        .join("\n")
                    : "";
        total += estimateTokens(text) + 4; // +4 for role/metadata overhead
    }
    return total;
}

// ─── Summarization ──────────────────────────────────────────────────

const SUMMARIZE_PROMPT = `You are a conversation summarizer. Condense the following conversation into a concise summary.

Rules:
- Preserve ALL key facts, decisions, and action items.
- Keep names, dates, numbers, and specific details.
- Remove filler, greetings, and redundant back-and-forth.
- Use bullet points for clarity.
- Keep the summary under 300 words.
- Write in past tense as a record of what was discussed.`;

/**
 * Summarize a block of messages into a compact summary.
 */
export async function summarizeMessages(
    messages: MessageParam[],
    chatId: number
): Promise<string> {
    const conversation = messages
        .map((m) => {
            const text =
                typeof m.content === "string"
                    ? m.content
                    : Array.isArray(m.content)
                        ? m.content
                            .filter((b) => b.type === "text" && b.text)
                            .map((b) => b.text!)
                            .join("\n")
                        : "";
            return `${m.role}: ${text}`;
        })
        .join("\n\n");

    try {
        const summary = await reasoningChat({
            systemPrompt: SUMMARIZE_PROMPT,
            messages: [
                {
                    role: "user",
                    content: `Summarize this conversation:\n\n${conversation}`,
                },
            ],
            chatId,
        });

        return summary.trim();
    } catch (err) {
        logger.error("Context pruning: summarization failed", {
            error: err instanceof Error ? err.message : String(err),
        });
        // Fallback: truncate instead of summarize
        return `[Summary of ${messages.length} messages — summarization failed, keeping last messages only]`;
    }
}

// ─── Pruning logic ──────────────────────────────────────────────────

const DEFAULT_MAX_TOKENS = 6_000; // Conversation token budget (excludes system prompt + response)
const PRUNE_THRESHOLD = 0.75; // Start pruning at 75% capacity

/**
 * Prune conversation context when approaching token limits.
 * Replaces the oldest messages with a summary.
 * Returns the pruned message array (mutates in place).
 */
export async function pruneContext(
    messages: MessageParam[],
    chatId: number,
    maxTokens: number = DEFAULT_MAX_TOKENS
): Promise<MessageParam[]> {
    const totalTokens = estimateMessagesTokens(messages);
    const threshold = maxTokens * PRUNE_THRESHOLD;

    if (totalTokens <= threshold) {
        return messages; // No pruning needed
    }

    logger.info("Context pruning triggered", {
        totalTokens,
        threshold,
        messageCount: messages.length,
    });

    // Keep the last 6 messages (3 exchanges) intact
    const keepRecent = 6;
    if (messages.length <= keepRecent + 2) {
        return messages; // Too few messages to prune
    }

    const toSummarize = messages.slice(0, messages.length - keepRecent);
    const toKeep = messages.slice(messages.length - keepRecent);

    const summary = await summarizeMessages(toSummarize, chatId);

    // Replace old messages with a summary message
    const summaryMessage: MessageParam = {
        role: "system" as const,
        content: `[CONVERSATION SUMMARY — earlier messages were condensed to save context]\n\n${summary}`,
    };

    const pruned = [summaryMessage, ...toKeep];

    logger.info("Context pruned", {
        before: messages.length,
        after: pruned.length,
        removedMessages: toSummarize.length,
        savedTokens: totalTokens - estimateMessagesTokens(pruned),
    });

    return pruned;
}

/**
 * Force-compact a conversation (for /compact command).
 * Summarizes ALL but the most recent 2 messages.
 */
export async function compactConversation(
    messages: MessageParam[],
    chatId: number
): Promise<{ messages: MessageParam[]; summary: string }> {
    if (messages.length <= 2) {
        return { messages, summary: "Nothing to compact." };
    }

    const toSummarize = messages.slice(0, -2);
    const toKeep = messages.slice(-2);

    const summary = await summarizeMessages(toSummarize, chatId);

    const summaryMessage: MessageParam = {
        role: "system" as const,
        content: `[COMPACTED CONVERSATION SUMMARY]\n\n${summary}`,
    };

    return {
        messages: [summaryMessage, ...toKeep],
        summary,
    };
}
