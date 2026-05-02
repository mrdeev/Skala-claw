import { logger } from "../utils/logger.js";

/**
 * Chunk a conversation exchange into meaningful pieces for semantic memory.
 * Each chunk represents one user-assistant exchange with context.
 */
export function chunkConversation(
    userMessage: string,
    assistantResponse: string
): string[] {
    const fullExchange = `User: ${userMessage}\nAssistant: ${assistantResponse}`;

    // If the exchange is short enough, keep as one chunk
    if (fullExchange.length <= 1000) {
        return [fullExchange];
    }

    // Split longer exchanges into paragraphs/sections
    const chunks: string[] = [];
    const contextPrefix = `User asked: "${userMessage.slice(0, 100)}${userMessage.length > 100 ? "..." : ""}"`;

    // Split assistant response into paragraphs
    const paragraphs = assistantResponse
        .split(/\n\n+/)
        .filter((p) => p.trim().length > 50); // Skip tiny paragraphs

    if (paragraphs.length <= 1) {
        // Can't meaningfully split, store as-is
        chunks.push(fullExchange);
    } else {
        // First chunk includes the user message
        chunks.push(`User: ${userMessage}\nAssistant: ${paragraphs[0]}`);

        // Remaining chunks get context prefix
        for (let i = 1; i < paragraphs.length; i++) {
            chunks.push(`${contextPrefix}\nAssistant (continued): ${paragraphs[i]}`);
        }
    }

    logger.debug("Chunked conversation", {
        inputLength: fullExchange.length,
        chunks: chunks.length,
    });

    return chunks;
}

/**
 * Generate a brief summary of a conversation exchange.
 * Uses the reasoning model via a simple prompt.
 */
export function generateSummary(
    userMessage: string,
    assistantResponse: string
): string {
    // For V1, generate a simple text summary without an LLM call
    // (to avoid extra latency per message — can upgrade later)
    const userPreview = userMessage.slice(0, 100);
    const assistantPreview = assistantResponse.slice(0, 150);
    return `User asked about: "${userPreview}" → Response: "${assistantPreview}"`;
}
