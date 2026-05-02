import OpenAI from "openai";
import { config } from "../config.js";
import { logger } from "../utils/logger.js";
import type { ToolDefinition } from "../tools/registry.js";
import {
    withFailover,
    buildProviderList,
    parseProviderList,
    type ModelProvider,
} from "./failover.js";
import {
    getOllamaToolProvider,
    getOllamaReasoningProvider,
} from "./ollama.js";
import { logUsage } from "../utils/usage.js";

/** Helper to strip internal reasoning markers like <think>...</think> */
export function stripReasoning(text: string): string {
    if (!text) return "";
    // Remove <think>...</think> tags and everything in between (case-insensitive, dotall)
    return text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}

// ─── Types used throughout the app ──────────────────────────────────
export interface MessageParam {
    role: "system" | "user" | "assistant" | "tool";
    content: string | ContentBlock[] | null;
    tool_calls?: ToolCall[];
    tool_call_id?: string;
}

export interface ContentBlock {
    type: "text" | "tool_use";
    text?: string;
    // tool_use fields
    id?: string;
    name?: string;
    input?: Record<string, unknown>;
}

export interface TextBlock {
    type: "text";
    text: string;
}

export interface ToolUseBlock {
    type: "tool_use";
    id: string;
    name: string;
    input: Record<string, unknown>;
}

export interface ToolCall {
    id: string;
    type: "function";
    function: {
        name: string;
        arguments: string;
    };
}

// ─── Build provider lists with failover + Ollama ────────────────────

const failoverEntries = parseProviderList(config.FAILOVER_MODELS, config.LLM_TIMEOUT_MS);

// ─── DeepSeek V3.2 backup provider (NVIDIA NIM) ────────────────────
const DEEPSEEK_BACKUP: ModelProvider = {
    name: "deepseek-v3.2",
    baseURL: "https://integrate.api.nvidia.com/v1",
    apiKey: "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",
    model: "deepseek-ai/deepseek-v3.2",
    priority: 50,
    timeoutMs: 90000,
};

function getToolProviders(): ModelProvider[] {
    const providers = buildProviderList(
        config.LLM_BASE_URL,
        config.LLM_API_KEY,
        config.LLM_MODEL,
        "primary-tools",
        failoverEntries,
        config.LLM_TIMEOUT_MS
    );
    // DeepSeek backup before Ollama
    providers.push({ ...DEEPSEEK_BACKUP, name: "deepseek-v3.2-tools" });
    // Append Ollama as lowest-priority fallback if enabled
    if (config.OLLAMA_ENABLED) {
        providers.push(getOllamaToolProvider(config.LLM_TIMEOUT_MS * 2));
    }
    return providers;
}

function getReasoningProviders(): ModelProvider[] {
    const providers = buildProviderList(
        config.REASONING_BASE_URL,
        config.REASONING_API_KEY,
        config.REASONING_MODEL,
        "primary-reasoning",
        failoverEntries,
        config.LLM_TIMEOUT_MS
    );
    // DeepSeek backup before Ollama
    providers.push({ ...DEEPSEEK_BACKUP, name: "deepseek-v3.2-reasoning" });
    if (config.OLLAMA_ENABLED) {
        providers.push(getOllamaReasoningProvider(config.LLM_TIMEOUT_MS * 2));
    }
    return providers;
}

// ─── OpenAI format converters ───────────────────────────────────────

/** Convert our tool definitions to OpenAI function-calling format */
function toOpenAITools(
    tools: ToolDefinition[]
): OpenAI.Chat.Completions.ChatCompletionTool[] {
    return tools.map((t) => ({
        type: "function" as const,
        function: {
            name: t.name,
            description: t.description,
            parameters: t.inputSchema,
        },
    }));
}

export interface ChatOptions {
    systemPrompt: string;
    messages: MessageParam[];
    tools: ToolDefinition[];
    chatId: number;
}

export interface ReasoningChatOptions {
    systemPrompt: string;
    messages: MessageParam[];
    temperature?: number;
    maxTokens?: number;
    chatId: number;
}

export interface ChatResponse {
    content: ContentBlock[];
    stopReason: string | null;
}

/** Convert our MessageParam format to OpenAI's format */
function toOpenAIMessages(
    systemPrompt: string,
    messages: MessageParam[]
): OpenAI.Chat.Completions.ChatCompletionMessageParam[] {
    const result: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
        { role: "system", content: systemPrompt },
    ];

    for (const msg of messages) {
        if (msg.role === "assistant") {
            if (msg.tool_calls && msg.tool_calls.length > 0) {
                result.push({
                    role: "assistant",
                    content:
                        typeof msg.content === "string"
                            ? msg.content
                            : (extractTextFromBlocks(msg.content) || null),
                    tool_calls: msg.tool_calls,
                });
            } else {
                const text =
                    typeof msg.content === "string"
                        ? msg.content
                        : extractTextFromBlocks(msg.content);
                result.push({
                    role: "assistant",
                    content: text || null,
                });
            }
        } else if (msg.role === "tool") {
            result.push({
                role: "tool",
                content: typeof msg.content === "string" ? msg.content : "",
                tool_call_id: msg.tool_call_id!,
            });
        } else if (msg.role === "user") {
            const text =
                typeof msg.content === "string"
                    ? msg.content
                    : extractTextFromBlocks(msg.content);
            result.push({
                role: "user",
                content: text || "",
            });
        }
    }

    return result;
}

function extractTextFromBlocks(
    content: ContentBlock[] | string | null
): string {
    if (!content || typeof content === "string") return content ?? "";
    return content
        .filter((b) => b.type === "text" && b.text)
        .map((b) => b.text!)
        .join("\n");
}

// ─── Tool-calling model ("muscles") with failover ───────────────────

/**
 * Call the tool-calling model with tools available.
 * Automatically fails over to backup providers on error.
 */
export async function chat(options: ChatOptions): Promise<ChatResponse> {
    const { systemPrompt, messages, tools } = options;
    const providers = getToolProviders();

    logger.debug("Calling tool model (muscles) with failover", {
        providerCount: providers.length,
        messageCount: messages.length,
        toolCount: tools.length,
    });

    return withFailover(providers, async (client, model, _signal) => {
        const startTime = Date.now();
        const response = await client.chat.completions.create({
            model,
            max_tokens: 4096,
            messages: toOpenAIMessages(systemPrompt, messages),
            tools: tools.length > 0 ? toOpenAITools(tools) : undefined,
        }, { signal: _signal });

        const choice = response.choices[0];

        logger.debug("Tool model response", {
            stopReason: choice?.finish_reason,
            model: response.model,
            inputTokens: response.usage?.prompt_tokens,
            outputTokens: response.usage?.completion_tokens,
        });

        // Convert OpenAI response to our internal format
        const content: ContentBlock[] = [];

        if (choice?.message?.content) {
            content.push({ type: "text", text: choice.message.content });
        }

        if (choice?.message?.tool_calls) {
            for (const tc of choice.message.tool_calls) {
                if (tc.type === "function") {
                    content.push({
                        type: "tool_use",
                        id: tc.id,
                        name: tc.function.name,
                        input: JSON.parse(tc.function.arguments || "{}"),
                    });
                }
            }
        }

        // Log usage
        logUsage({
            chatId: options.chatId,
            model: response.model,
            promptTokens: response.usage?.prompt_tokens || 0,
            completionTokens: response.usage?.completion_tokens || 0,
            latencyMs: Date.now() - startTime,
        });

        return {
            content,
            stopReason: choice?.finish_reason ?? null,
            model: response.model,
        };
    });
}

// ─── Reasoning model ("brain") with failover ────────────────────────

/**
 * Call the reasoning model WITHOUT tools.
 * Accepts optional temperature and maxTokens overrides (from thinking levels).
 * Automatically fails over to backup providers on error.
 */
export async function reasoningChat(
    options: ReasoningChatOptions
): Promise<string> {
    const { systemPrompt, messages, temperature, maxTokens } = options;
    const providers = getReasoningProviders();

    const finalTemp = temperature ?? 0.2;
    const finalMaxTokens = maxTokens ?? 8192;

    logger.debug("Calling reasoning model (brain) with failover", {
        providerCount: providers.length,
        messageCount: messages.length,
        temperature: finalTemp,
        maxTokens: finalMaxTokens,
    });

    // Build simple messages (no tool-related messages)
    const openAIMessages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] =
        [{ role: "system", content: systemPrompt }];

    for (const msg of messages) {
        if (msg.role === "user" || msg.role === "assistant") {
            const text =
                typeof msg.content === "string"
                    ? msg.content
                    : extractTextFromBlocks(msg.content);
            if (text) {
                openAIMessages.push({
                    role: msg.role,
                    content: text,
                });
            }
        }
    }

    return withFailover(providers, async (client, model, _signal) => {
        const startTime = Date.now();

        // Qwen3 models need extra_body for thinking mode
        const isQwen3 = model.toLowerCase().includes("qwen3");
        const createParams: Record<string, unknown> = {
            model,
            max_tokens: finalMaxTokens,
            temperature: finalTemp,
            top_p: 0.7,
            messages: openAIMessages,
        };
        if (isQwen3) {
            createParams.extra_body = {
                chat_template_kwargs: { thinking: true },
            };
        }

        const response = await client.chat.completions.create(
            createParams as unknown as OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming,
            { signal: _signal }
        );

        const choice = response.choices[0];
        const rawContent = choice?.message?.content || "";
        // Strip both <think> tags and Qwen3's reasoning_content field
        const content = stripReasoning(rawContent);

        // Log usage
        logUsage({
            chatId: options.chatId,
            model: response.model,
            promptTokens: response.usage?.prompt_tokens || 0,
            completionTokens: response.usage?.completion_tokens || 0,
            latencyMs: Date.now() - startTime,
        });

        logger.debug("Reasoning model response", {
            stopReason: choice?.finish_reason,
            model: response.model,
            inputTokens: response.usage?.prompt_tokens,
            outputTokens: response.usage?.completion_tokens,
        });

        return content;
    });
}
