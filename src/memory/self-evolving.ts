import { getSupabase } from "./supabase.js";
import { logger } from "../utils/logger.js";

// ─── Constants ──────────────────────────────────────────────────────

/** Decay rate: memories lose ~10% relevance per day without access */
const DECAY_RATE = 0.1;
/** Minimum relevance score before a memory is eligible for cleanup */
const MIN_RELEVANCE = 0.05;
/** Similarity threshold for duplicate detection (Levenshtein-based) */
const SIMILARITY_THRESHOLD = 0.85;
/** Run maintenance every N commits */
export const MAINTENANCE_INTERVAL = 50;

// ─── Access tracking ────────────────────────────────────────────────

/**
 * Record an access to a memory (increments counter, updates timestamp).
 * Call this when a memory is returned in search results.
 */
export async function recordAccess(memoryIds: number[]): Promise<void> {
    if (memoryIds.length === 0) return;

    try {
        const now = new Date().toISOString();
        for (const id of memoryIds) {
            const { data } = await getSupabase()
                .from("memory_embeddings")
                .select("access_count")
                .eq("id", id)
                .single();

            if (data) {
                await getSupabase()
                    .from("memory_embeddings")
                    .update({
                        access_count: (data.access_count ?? 0) + 1,
                        last_accessed_at: now,
                    })
                    .eq("id", id);
            }
        }

        logger.debug("Self-evolving: recorded access", { count: memoryIds.length });
    } catch (err) {
        logger.error("Self-evolving: access tracking failed", {
            error: err instanceof Error ? err.message : String(err),
        });
    }
}

// ─── Memory decay ───────────────────────────────────────────────────

/**
 * Apply exponential decay to memories that haven't been accessed recently.
 * Score = currentScore * e^(-DECAY_RATE * daysSinceAccess)
 */
export async function applyDecay(chatId: number): Promise<number> {
    try {
        const { data: memories, error } = await getSupabase()
            .from("memory_embeddings")
            .select("id, relevance_score, last_accessed_at")
            .eq("chat_id", chatId)
            .gt("relevance_score", MIN_RELEVANCE);

        if (error || !memories) {
            logger.error("Self-evolving: decay query failed", { error: error?.message });
            return 0;
        }

        const now = Date.now();
        let updated = 0;

        for (const mem of memories) {
            const lastAccess = new Date(mem.last_accessed_at ?? now).getTime();
            const daysSinceAccess = (now - lastAccess) / (1000 * 60 * 60 * 24);

            if (daysSinceAccess < 1) continue; // Skip recently accessed

            const currentScore = mem.relevance_score ?? 1.0;
            const newScore = currentScore * Math.exp(-DECAY_RATE * daysSinceAccess);

            if (Math.abs(newScore - currentScore) > 0.01) {
                await getSupabase()
                    .from("memory_embeddings")
                    .update({ relevance_score: Math.max(newScore, MIN_RELEVANCE) })
                    .eq("id", mem.id);
                updated++;
            }
        }

        logger.debug("Self-evolving: decay applied", { chatId, updated });
        return updated;
    } catch (err) {
        logger.error("Self-evolving: decay failed", {
            error: err instanceof Error ? err.message : String(err),
        });
        return 0;
    }
}

// ─── Duplicate detection & merging ──────────────────────────────────

/** Simple string similarity (Sørensen–Dice coefficient on bigrams) */
function similarity(a: string, b: string): number {
    if (a === b) return 1;
    if (a.length < 2 || b.length < 2) return 0;

    const bigramsA = new Set<string>();
    for (let i = 0; i < a.length - 1; i++) {
        bigramsA.add(a.slice(i, i + 2).toLowerCase());
    }

    const bigramsB = new Set<string>();
    for (let i = 0; i < b.length - 1; i++) {
        bigramsB.add(b.slice(i, i + 2).toLowerCase());
    }

    let intersection = 0;
    for (const bigram of bigramsA) {
        if (bigramsB.has(bigram)) intersection++;
    }

    return (2 * intersection) / (bigramsA.size + bigramsB.size);
}

/**
 * Find and merge duplicate/near-duplicate memories.
 * Keeps the one with the higher access count and merges metadata.
 */
export async function findAndMergeDuplicates(chatId: number): Promise<number> {
    try {
        const { data: memories, error } = await getSupabase()
            .from("memory_embeddings")
            .select("id, content, access_count, relevance_score")
            .eq("chat_id", chatId)
            .order("created_at", { ascending: true })
            .limit(200);

        if (error || !memories) return 0;

        const toDelete: number[] = [];
        const processed = new Set<number>();

        for (let i = 0; i < memories.length; i++) {
            if (processed.has(memories[i].id)) continue;

            for (let j = i + 1; j < memories.length; j++) {
                if (processed.has(memories[j].id)) continue;

                const sim = similarity(memories[i].content, memories[j].content);
                if (sim >= SIMILARITY_THRESHOLD) {
                    // Keep the one with higher access count
                    const keepIdx =
                        (memories[i].access_count ?? 0) >= (memories[j].access_count ?? 0) ? i : j;
                    const deleteIdx = keepIdx === i ? j : i;

                    // Boost the kept memory
                    const boostedScore =
                        Math.max(
                            memories[keepIdx].relevance_score ?? 1,
                            memories[deleteIdx].relevance_score ?? 1
                        ) * 1.1;

                    await getSupabase()
                        .from("memory_embeddings")
                        .update({
                            relevance_score: Math.min(boostedScore, 2.0),
                            access_count:
                                (memories[keepIdx].access_count ?? 0) +
                                (memories[deleteIdx].access_count ?? 0),
                        })
                        .eq("id", memories[keepIdx].id);

                    toDelete.push(memories[deleteIdx].id);
                    processed.add(memories[deleteIdx].id);
                }
            }
        }

        // Delete duplicates
        if (toDelete.length > 0) {
            await getSupabase()
                .from("memory_embeddings")
                .delete()
                .in("id", toDelete);
        }

        logger.info("Self-evolving: merged duplicates", {
            chatId,
            merged: toDelete.length,
        });
        return toDelete.length;
    } catch (err) {
        logger.error("Self-evolving: merge failed", {
            error: err instanceof Error ? err.message : String(err),
        });
        return 0;
    }
}

// ─── Cleanup low-relevance memories ─────────────────────────────────

/**
 * Remove memories that have decayed below the minimum relevance threshold.
 */
export async function cleanupDecayed(chatId: number): Promise<number> {
    try {
        const { data, error } = await getSupabase()
            .from("memory_embeddings")
            .delete()
            .eq("chat_id", chatId)
            .lt("relevance_score", MIN_RELEVANCE)
            .select("id");

        if (error) {
            logger.error("Self-evolving: cleanup failed", { error: error.message });
            return 0;
        }

        const count = data?.length ?? 0;
        if (count > 0) {
            logger.info("Self-evolving: cleaned up decayed memories", { chatId, count });
        }
        return count;
    } catch (err) {
        logger.error("Self-evolving: cleanup error", {
            error: err instanceof Error ? err.message : String(err),
        });
        return 0;
    }
}

// ─── Full maintenance cycle ─────────────────────────────────────────

/**
 * Run a full maintenance cycle: decay → merge → cleanup.
 * Should be called periodically (e.g., every MAINTENANCE_INTERVAL commits).
 */
export async function runMaintenance(chatId: number): Promise<void> {
    logger.info("Self-evolving: starting maintenance", { chatId });

    const decayed = await applyDecay(chatId);
    const merged = await findAndMergeDuplicates(chatId);
    const cleaned = await cleanupDecayed(chatId);

    logger.info("Self-evolving: maintenance complete", {
        chatId,
        decayed,
        merged,
        cleaned,
    });
}
