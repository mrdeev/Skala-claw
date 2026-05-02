import { getSupabase } from "./supabase.js";
import { config } from "../config.js";
import { logger } from "../utils/logger.js";
import { saveMemoryEmbedding, type MemoryEmbedding } from "./supabase.js";
import type { MessageParam } from "../llm/claude.js";
import OpenAI from "openai";

// ─── Embedding client ───────────────────────────────────────────────

const embeddingClient = new OpenAI({
    baseURL: config.LLM_BASE_URL,
    apiKey: config.LLM_API_KEY,
});

// Embedding model — using nvidia/nv-embedqa-e5-v5 or compatible
const EMBEDDING_MODEL = process.env.EMBEDDING_MODEL ?? "nvidia/nv-embedqa-e5-v5";
const EMBEDDING_DIMS = 1024;

// ─── Embedding generation ───────────────────────────────────────────

/**
 * Generate an embedding vector for a text string.
 * Returns a float array of EMBEDDING_DIMS dimensions.
 */
export async function generateEmbedding(text: string, isQuery: boolean = false): Promise<number[] | null> {
    try {
        // Truncate very long texts to avoid API limits
        const truncated = text.slice(0, 8000);

        const response = await embeddingClient.embeddings.create({
            model: EMBEDDING_MODEL,
            input: truncated,
            ...(EMBEDDING_MODEL.includes("nvidia") || EMBEDDING_MODEL.includes("embed") ? { input_type: isQuery ? "query" : "document" } : {})
        } as any);

        const embedding = response.data[0]?.embedding;
        if (!embedding || embedding.length === 0) {
            logger.warn("Supabase vector: empty embedding returned");
            return null;
        }

        logger.debug("Supabase vector: embedding generated", {
            dimensions: embedding.length,
        });
        return embedding;
    } catch (err) {
        logger.error("Supabase vector: embedding generation failed", {
            error: err instanceof Error ? err.message : String(err),
        });
        return null;
    }
}

// ─── Store with embedding ───────────────────────────────────────────

/**
 * Store content in memory_embeddings with a real pgvector embedding.
 */
export async function storeWithEmbedding(
    chatId: number,
    content: string,
    summary?: string,
    metadata?: Record<string, unknown>
): Promise<void> {
    try {
        const embedding = await generateEmbedding(content);

        const { error } = await getSupabase()
            .from("memory_embeddings")
            .insert({
                chat_id: chatId,
                content,
                summary: summary ?? content.slice(0, 200),
                embedding: embedding ? JSON.stringify(embedding) : null,
                metadata: metadata ?? {},
                relevance_score: 1.0,
                access_count: 0,
                last_accessed_at: new Date().toISOString(),
            });

        if (error) {
            logger.error("Supabase vector: store failed", { error: error.message });
        } else {
            logger.debug("Supabase vector: stored with embedding", { chatId });
        }
    } catch (err) {
        logger.error("Supabase vector: store error", {
            error: err instanceof Error ? err.message : String(err),
        });
    }
}

// ─── Semantic search via pgvector ───────────────────────────────────

export interface VectorSearchResult {
    id: number;
    content: string;
    summary: string | null;
    metadata: Record<string, unknown>;
    similarity: number;
    access_count: number;
    relevance_score: number;
}

/**
 * Semantic similarity search using pgvector cosine distance.
 * Uses the match_memories RPC function in Supabase.
 */
export async function semanticSearch(
    chatId: number,
    query: string,
    limit: number = 5,
    threshold: number = 0.5
): Promise<VectorSearchResult[]> {
    try {
        const queryEmbedding = await generateEmbedding(query, true);
        if (!queryEmbedding) {
            logger.warn("Supabase vector: cannot search without embedding");
            return [];
        }

        const { data, error } = await getSupabase().rpc("match_memories", {
            query_embedding: JSON.stringify(queryEmbedding),
            match_chat_id: chatId,
            match_count: limit,
            match_threshold: threshold,
        });

        if (error) {
            logger.error("Supabase vector: search RPC failed", {
                error: error.message,
            });
            return [];
        }

        const results: VectorSearchResult[] = (data ?? []).map((row: Record<string, unknown>) => ({
            id: row.id as number,
            content: row.content as string,
            summary: (row.summary as string) ?? null,
            metadata: (row.metadata as Record<string, unknown>) ?? {},
            similarity: row.similarity as number,
            access_count: (row.access_count as number) ?? 0,
            relevance_score: (row.relevance_score as number) ?? 1.0,
        }));

        logger.debug("Supabase vector: search results", {
            query: query.slice(0, 50),
            results: results.length,
        });

        return results;
    } catch (err) {
        logger.error("Supabase vector: search error", {
            error: err instanceof Error ? err.message : String(err),
        });
        return [];
    }
}

// ─── Session persistence ────────────────────────────────────────────

/**
 * Save a chat session for cross-device persistence.
 * Upserts the session data (conversation messages) to Supabase.
 */
export async function saveChatSession(
    chatId: number,
    messages: MessageParam[]
): Promise<void> {
    try {
        // Serialize messages (strip tool-specific content)
        const sessionData = messages
            .filter((m) => m.role === "user" || m.role === "assistant")
            .map((m) => ({
                role: m.role,
                content:
                    typeof m.content === "string"
                        ? m.content
                        : Array.isArray(m.content)
                            ? m.content
                                .filter(
                                    (b) => b.type === "text" && b.text
                                )
                                .map((b) => b.text!)
                                .join("\n")
                            : "",
                timestamp: new Date().toISOString(),
            }));

        const { error } = await getSupabase()
            .from("chat_sessions")
            .upsert(
                {
                    chat_id: chatId,
                    session_data: sessionData,
                    updated_at: new Date().toISOString(),
                },
                { onConflict: "chat_id" }
            );

        if (error) {
            logger.error("Session save failed", { error: error.message });
        } else {
            logger.debug("Session saved", { chatId, messageCount: sessionData.length });
        }
    } catch (err) {
        logger.error("Session save error", {
            error: err instanceof Error ? err.message : String(err),
        });
    }
}

/**
 * Load a chat session for cross-device persistence.
 * Returns the stored messages or an empty array.
 */
export async function loadChatSession(
    chatId: number
): Promise<MessageParam[]> {
    try {
        const { data, error } = await getSupabase()
            .from("chat_sessions")
            .select("session_data")
            .eq("chat_id", chatId)
            .single();

        if (error || !data) {
            return [];
        }

        const sessionData = data.session_data as Array<{
            role: string;
            content: string;
            timestamp: string;
        }>;

        return sessionData.map((m) => ({
            role: m.role as "user" | "assistant",
            content: m.content,
        }));
    } catch (err) {
        logger.error("Session load error", {
            error: err instanceof Error ? err.message : String(err),
        });
        return [];
    }
}

/**
 * Delete a chat session from Supabase.
 */
export async function clearChatSession(chatId: number): Promise<void> {
    try {
        const { error } = await getSupabase()
            .from("chat_sessions")
            .delete()
            .eq("chat_id", chatId);

        if (error) {
            logger.error("Session clear failed", { error: error.message });
        } else {
            logger.info("Session cleared from Supabase", { chatId });
        }
    } catch (err) {
        logger.error("Session clear error", {
            error: err instanceof Error ? err.message : String(err),
        });
    }
}
