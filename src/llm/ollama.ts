import { logger } from "../utils/logger.js";
import type { ModelProvider } from "./failover.js";

// ─── Constants ──────────────────────────────────────────────────────

const DEFAULT_OLLAMA_URL = "http://localhost:11434/v1";
const DEFAULT_OLLAMA_MODEL = "llama3.2";
const HEALTH_CHECK_TIMEOUT = 2000; // 2 seconds

// ─── Configuration ──────────────────────────────────────────────────

export interface OllamaConfig {
    enabled: boolean;
    baseURL: string;
    model: string;
    reasoningModel: string;
}

/** Parse Ollama configuration from environment variables */
export function getOllamaConfig(): OllamaConfig {
    return {
        enabled: process.env.OLLAMA_ENABLED === "true",
        baseURL: process.env.OLLAMA_BASE_URL ?? DEFAULT_OLLAMA_URL,
        model: process.env.OLLAMA_MODEL ?? DEFAULT_OLLAMA_MODEL,
        reasoningModel: process.env.OLLAMA_REASONING_MODEL ?? process.env.OLLAMA_MODEL ?? DEFAULT_OLLAMA_MODEL,
    };
}

// ─── Health check ───────────────────────────────────────────────────

/**
 * Check if Ollama is running locally by pinging its API.
 * Returns true if the server responds within the timeout.
 */
export async function isOllamaAvailable(): Promise<boolean> {
    const ollamaConfig = getOllamaConfig();
    if (!ollamaConfig.enabled) return false;

    // Ping the Ollama root endpoint (not /v1)
    const rootUrl = ollamaConfig.baseURL.replace(/\/v1\/?$/, "");

    try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), HEALTH_CHECK_TIMEOUT);

        const response = await fetch(rootUrl, {
            signal: controller.signal,
        });

        clearTimeout(timer);

        if (response.ok) {
            logger.info("Ollama: local server detected", { url: rootUrl });
            return true;
        }
        return false;
    } catch {
        logger.debug("Ollama: not available", { url: rootUrl });
        return false;
    }
}

// ─── Provider creation ──────────────────────────────────────────────

/**
 * Create a ModelProvider for Ollama (tool-calling model).
 * Uses Ollama's OpenAI-compatible API endpoint.
 */
export function getOllamaToolProvider(timeoutMs: number = 60000): ModelProvider {
    const ollamaConfig = getOllamaConfig();
    return {
        name: "ollama-tools",
        baseURL: ollamaConfig.baseURL,
        apiKey: "ollama", // Ollama doesn't require auth, but OpenAI SDK needs a value
        model: ollamaConfig.model,
        priority: 99, // Lowest priority — last resort
        timeoutMs,
    };
}

/**
 * Create a ModelProvider for Ollama (reasoning model).
 */
export function getOllamaReasoningProvider(timeoutMs: number = 60000): ModelProvider {
    const ollamaConfig = getOllamaConfig();
    return {
        name: "ollama-reasoning",
        baseURL: ollamaConfig.baseURL,
        apiKey: "ollama",
        model: ollamaConfig.reasoningModel,
        priority: 99,
        timeoutMs,
    };
}

/**
 * Initialize Ollama: check availability and log status.
 * Call this at startup to inform the user of Ollama availability.
 */
export async function initOllama(): Promise<boolean> {
    const ollamaConfig = getOllamaConfig();

    if (!ollamaConfig.enabled) {
        logger.debug("Ollama: disabled (set OLLAMA_ENABLED=true to enable)");
        return false;
    }

    const available = await isOllamaAvailable();
    if (available) {
        logger.info("✅ Ollama: ready for offline operation", {
            model: ollamaConfig.model,
            reasoningModel: ollamaConfig.reasoningModel,
            url: ollamaConfig.baseURL,
        });
    } else {
        logger.warn("⚠️ Ollama: enabled but server not reachable", {
            url: ollamaConfig.baseURL,
        });
    }

    return available;
}
