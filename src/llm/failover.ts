import OpenAI from "openai";
import { logger } from "../utils/logger.js";

// ─── Types ──────────────────────────────────────────────────────────

export interface ModelProvider {
    name: string;
    baseURL: string;
    apiKey: string;
    model: string;
    priority: number;
    timeoutMs: number;
}

/** Errors that trigger failover to next provider */
const RETRYABLE_STATUS_CODES = new Set([429, 500, 502, 503, 504]);

// ─── Provider list parsing ──────────────────────────────────────────

/**
 * Parse FAILOVER_MODELS env var into ModelProvider list.
 * Format: "name|baseURL|apiKey|model,name|baseURL|apiKey|model,..."
 * Each entry gets ascending priority (0, 1, 2...).
 */
export function parseProviderList(
    envVar: string | undefined,
    defaultTimeout: number = 30000
): ModelProvider[] {
    if (!envVar || envVar.trim() === "") return [];

    const providers: ModelProvider[] = [];
    const entries = envVar.split(",").map((s) => s.trim()).filter(Boolean);

    for (let i = 0; i < entries.length; i++) {
        const parts = entries[i].split("|").map((s) => s.trim());
        if (parts.length < 4) {
            logger.warn(`Skipping invalid failover entry: "${entries[i]}" (need name|baseURL|apiKey|model)`);
            continue;
        }

        providers.push({
            name: parts[0],
            baseURL: parts[1],
            apiKey: parts[2],
            model: parts[3],
            priority: i,
            timeoutMs: defaultTimeout,
        });
    }

    return providers;
}

// ─── Failover wrapper ───────────────────────────────────────────────

/** Create an OpenAI client for a given provider */
function createClient(provider: ModelProvider): OpenAI {
    return new OpenAI({
        baseURL: provider.baseURL,
        apiKey: provider.apiKey,
    });
}

/** Sleep utility for backoff */
function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Check if an error is retryable */
function isRetryable(error: unknown): boolean {
    if (error instanceof OpenAI.APIError) {
        return RETRYABLE_STATUS_CODES.has(error.status);
    }
    if (error instanceof Error) {
        const msg = error.message.toLowerCase();
        return (
            msg.includes("timeout") ||
            msg.includes("abort") ||
            msg.includes("econnrefused") ||
            msg.includes("econnreset") ||
            msg.includes("rate limit") ||
            msg.includes("too many requests")
        );
    }
    return false;
}

/**
 * Execute an LLM call with failover across multiple providers.
 *
 * @param providers - Sorted list of providers to try (primary first)
 * @param callFn - The actual API call function, receives (client, model, signal)
 * @returns The result from the first successful call
 */
export async function withFailover<T>(
    providers: ModelProvider[],
    callFn: (client: OpenAI, model: string, signal: AbortSignal) => Promise<T>
): Promise<T> {
    if (providers.length === 0) {
        throw new Error("No providers configured for failover");
    }

    const errors: { provider: string; error: string }[] = [];

    for (const provider of providers) {
        const client = createClient(provider);
        const controller = new AbortController();

        // Set timeout
        const timer = setTimeout(() => {
            controller.abort();
        }, provider.timeoutMs);

        try {
            logger.debug(`Failover: trying ${provider.name}`, {
                model: provider.model,
                timeout: provider.timeoutMs,
            });

            const result = await callFn(client, provider.model, controller.signal);

            clearTimeout(timer);
            logger.debug(`Failover: ${provider.name} succeeded`);
            return result;
        } catch (error) {
            clearTimeout(timer);

            const errorMsg = error instanceof Error ? error.message : String(error);
            // Log full error details for API errors
            if (error instanceof OpenAI.APIError) {
                logger.error(`Failover: ${provider.name} API error details`, {
                    status: error.status,
                    message: error.message,
                    body: JSON.stringify(error.error ?? {}).slice(0, 500),
                    headers: error.headers ? Object.fromEntries(
                        Object.entries(error.headers).filter(([k]) => k.startsWith('x-'))
                    ) : undefined,
                });
            }
            errors.push({ provider: provider.name, error: errorMsg });

            if (isRetryable(error)) {
                logger.warn(`Failover: ${provider.name} failed (retryable), trying next`, {
                    error: errorMsg,
                    provider: provider.name,
                });

                // Exponential backoff before next provider
                const backoff = Math.min(200 * Math.pow(2, providers.indexOf(provider)), 2000);
                await sleep(backoff);
                continue;
            }

            // Non-retryable error — still try next provider but log as error
            logger.error(`Failover: ${provider.name} failed (non-retryable)`, {
                error: errorMsg,
                provider: provider.name,
            });
        }
    }

    // All providers failed
    const summary = errors.map((e) => `${e.provider}: ${e.error}`).join("; ");
    throw new Error(`All ${providers.length} providers failed: ${summary}`);
}

/**
 * Build the default provider list from config values.
 * Primary providers come first (tool + reasoning), then failover entries.
 */
export function buildProviderList(
    primaryBaseURL: string,
    primaryApiKey: string,
    primaryModel: string,
    primaryName: string,
    failoverProviders: ModelProvider[],
    timeoutMs: number
): ModelProvider[] {
    const primary: ModelProvider = {
        name: primaryName,
        baseURL: primaryBaseURL,
        apiKey: primaryApiKey,
        model: primaryModel,
        priority: 0,
        timeoutMs,
    };

    // Sort failover by priority and offset priorities
    const sorted = [...failoverProviders].sort((a, b) => a.priority - b.priority);
    for (let i = 0; i < sorted.length; i++) {
        sorted[i].priority = i + 1;
        sorted[i].timeoutMs = sorted[i].timeoutMs || timeoutMs;
    }

    return [primary, ...sorted];
}
