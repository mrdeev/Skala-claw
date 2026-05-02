import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { config } from "../config.js";
import { logger } from "../utils/logger.js";

// ─── Supabase client ────────────────────────────────────────────────

let _client: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient {
    if (!_client) {
        _client = createClient(config.SUPABASE_URL, config.SUPABASE_ANON_KEY);
    }
    return _client;
}

// ─── Structured Data (generic table) ───────────────────────────────

/**
 * Save arbitrary JSON data to a Supabase table.
 * Ensure the table exists and allows inserts.
 */
export async function saveData(
    tableName: string,
    data: Record<string, unknown>
): Promise<any> {
    const { data: result, error } = await getSupabase()
        .from(tableName)
        .insert(data)
        .select()
        .single();

    if (error) {
        logger.error(`Failed to save data to ${tableName}`, { error: error.message });
        throw new Error(error.message);
    }

    return result;
}

/**
 * Query arbitrary JSON data from a Supabase table.
 * Supports simple equality matching for now.
 */
export async function queryData(
    tableName: string,
    matchCriteria: Record<string, unknown> = {},
    limit: number = 10
): Promise<any[]> {
    let query = getSupabase().from(tableName).select("*");

    // Apply filters
    for (const [key, value] of Object.entries(matchCriteria)) {
        query = query.eq(key, value);
    }

    // Default chronological order if created_at exists usually, but we don't know the schema.
    const { data, error } = await query.limit(limit);

    if (error) {
        logger.error(`Failed to query data from ${tableName}`, { error: error.message });
        throw new Error(error.message);
    }

    return data ?? [];
}

// ─── Semantic Memory (memory_embeddings table) ──────────────────────

export interface MemoryEmbedding {
    id?: number;
    chat_id: number;
    content: string;
    summary?: string;
    embedding?: number[];
    metadata?: Record<string, unknown>;
}

/** Save an embedded memory chunk */
export async function saveMemoryEmbedding(
    entry: MemoryEmbedding
): Promise<void> {
    const { error } = await getSupabase()
        .from("memory_embeddings")
        .insert({
            chat_id: entry.chat_id,
            content: entry.content,
            summary: entry.summary ?? null,
            embedding: entry.embedding
                ? JSON.stringify(entry.embedding)
                : null,
            metadata: entry.metadata ?? {},
        });

    if (error) {
        logger.error("Failed to save memory embedding", {
            error: error.message,
        });
    }
}

/** Search semantic memory by text similarity (simple text match fallback) */
export async function searchMemories(
    chatId: number,
    query: string,
    limit: number = 5
): Promise<MemoryEmbedding[]> {
    // For now, do a text-based search using ilike
    // This will be upgraded to vector similarity once embeddings are flowing
    const { data, error } = await getSupabase()
        .from("memory_embeddings")
        .select("*")
        .eq("chat_id", chatId)
        .or(`content.ilike.%${query.slice(0, 50)}%,summary.ilike.%${query.slice(0, 50)}%`)
        .order("created_at", { ascending: false })
        .limit(limit);

    if (error) {
        logger.error("Failed to search memories", { error: error.message });
        return [];
    }

    return data ?? [];
}


