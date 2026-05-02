import { logger } from "../utils/logger.js";
import { config } from "../config.js";
import type { ToolDefinition } from "../tools/registry.js";

// ─── Simple In-Memory/Log Logger (could upgrade to SQLite) ───────────
interface UsageRecord {
    timestamp: Date;
    chatId: number;
    model: string;
    promptTokens: number;
    completionTokens: number;
    latencyMs: number;
    costEstimate: number;
}

const usageLogs: UsageRecord[] = [];

// Estimated costs per 1M tokens (very rough averages for DeepSeek/Claude/GPT)
const COST_PER_1M_PROMPT = 0.5; // $0.50
const COST_PER_1M_COMPLETION = 1.5; // $1.50

export function logUsage(data: {
    chatId: number;
    model: string;
    promptTokens: number;
    completionTokens: number;
    latencyMs: number;
}) {
    const costPrompt = (data.promptTokens / 1_000_000) * COST_PER_1M_PROMPT;
    const costCompletion = (data.completionTokens / 1_000_000) * COST_PER_1M_COMPLETION;

    const record: UsageRecord = {
        ...data,
        timestamp: new Date(),
        costEstimate: costPrompt + costCompletion
    };

    usageLogs.push(record);
    logger.debug("Usage logged", {
        chatId: record.chatId,
        model: record.model,
        tokens: record.promptTokens + record.completionTokens,
        cost: record.costEstimate
    });
}

export function getUsageSummary(chatId?: number) {
    const filtered = chatId ? usageLogs.filter(l => l.chatId === chatId) : usageLogs;

    const totalPrompts = filtered.reduce((acc, l) => acc + l.promptTokens, 0);
    const totalCompletions = filtered.reduce((acc, l) => acc + l.completionTokens, 0);
    const totalCost = filtered.reduce((acc, l) => acc + l.costEstimate, 0);
    const avgLatency = filtered.length > 0
        ? filtered.reduce((acc, l) => acc + l.latencyMs, 0) / filtered.length
        : 0;

    return {
        count: filtered.length,
        prompt_tokens: totalPrompts,
        completion_tokens: totalCompletions,
        total_tokens: totalPrompts + totalCompletions,
        total_cost_usd: totalCost.toFixed(4),
        avg_latency_ms: avgLatency.toFixed(0)
    };
}

// ─── Tool ──────────────────────────────────────────────────────────
export const usageTools: ToolDefinition[] = [
    {
        name: "get_own_usage",
        description: "Get token usage and cost summary for the current chat.",
        inputSchema: {
            type: "object",
            properties: {
                chat_id: { type: "number", description: "The ID of the current chat" }
            },
            required: ["chat_id"]
        },
        async execute(input) {
            const summary = getUsageSummary(input.chat_id as number);
            return JSON.stringify(summary, null, 2);
        }
    }
];
