import { logger } from "../utils/logger.js";

// ─── Types ──────────────────────────────────────────────────────────

export type ThinkingLevel = "off" | "low" | "medium" | "high";

export interface ThinkingConfig {
    level: ThinkingLevel;
    temperature: number;
    maxTokens: number;
    skipReasoning: boolean;
    description: string;
}

// ─── Level presets ──────────────────────────────────────────────────

const THINKING_PRESETS: Record<ThinkingLevel, ThinkingConfig> = {
    off: {
        level: "off",
        temperature: 0.3,
        maxTokens: 2048,
        skipReasoning: true,
        description: "🔇 *Thinking OFF* — Direct responses, no reasoning step. Fastest mode.",
    },
    low: {
        level: "low",
        temperature: 0.3,
        maxTokens: 1024,
        skipReasoning: false,
        description: "💡 *Thinking LOW* — Quick reasoning, concise answers.",
    },
    medium: {
        level: "medium",
        temperature: 0.6,
        maxTokens: 4096,
        skipReasoning: false,
        description: "🧠 *Thinking MEDIUM* — Balanced reasoning depth. (Default)",
    },
    high: {
        level: "high",
        temperature: 0.8,
        maxTokens: 8192,
        skipReasoning: false,
        description: "🔬 *Thinking HIGH* — Deep reasoning, detailed analysis. Slower but thorough.",
    },
};

// ─── Per-chat state ─────────────────────────────────────────────────

const chatThinkingLevels = new Map<number, ThinkingLevel>();

/** Get the current thinking level for a chat (defaults to "medium") */
export function getThinkingLevel(chatId: number): ThinkingLevel {
    return chatThinkingLevels.get(chatId) ?? "medium";
}

/** Set the thinking level for a chat */
export function setThinkingLevel(chatId: number, level: ThinkingLevel): void {
    chatThinkingLevels.set(chatId, level);
    logger.info("Thinking level set", { chatId, level });
}

/** Get the full thinking config for a chat */
export function getThinkingConfig(chatId: number): ThinkingConfig {
    const level = getThinkingLevel(chatId);
    return THINKING_PRESETS[level];
}

/** Validate a string as a valid thinking level */
export function isValidThinkingLevel(value: string): value is ThinkingLevel {
    return value === "off" || value === "low" || value === "medium" || value === "high";
}

/** Get a formatted status message showing all levels */
export function getThinkingStatusMessage(chatId: number): string {
    const current = getThinkingLevel(chatId);
    const levels = Object.entries(THINKING_PRESETS)
        .map(([key, preset]) => {
            const marker = key === current ? "→ " : "  ";
            const label = key.toUpperCase();
            return `${marker}*${label}*: ${preset.description.split("—")[1]?.trim() ?? ""}`;
        })
        .join("\n");

    return `🧠 *Thinking Level: ${current.toUpperCase()}*\n\n${levels}\n\nUse \`/think <level>\` to change.`;
}
