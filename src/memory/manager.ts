import { logger } from "../utils/logger.js";
import {
    saveMessage,
    upsertCoreFact,
    getCoreMemories,
    getMessageCount,
    getRecentMessages,
    getMessagesBefore,
    getLatestSummary,
    saveSummary,
    deleteMessagesBefore,
    type CoreMemory,
} from "./sqlite.js";
import {
    upsertMemory as pineconeUpsert,
    searchMemories as pineconeSearch,
} from "./pinecone.js";
import { chunkConversation } from "./embeddings.js";
import { extractCoreFacts } from "./core-extractor.js";
import { summarizeMessages } from "./context-pruner.js";
import { randomUUID } from "crypto";

// ─── Recall cache (mirrors openclaw active-memory TTL cache) ────────────────
const RECALL_CACHE_TTL_MS = 15_000;
const RECALL_TIMEOUT_MS = 15_000;
const MAX_CACHE_ENTRIES = 500;

type RecallCacheEntry = { result: string; timestamp: number };
const recallCache = new Map<string, RecallCacheEntry>();

function getCacheKey(chatId: number, message: string): string {
    // Use first 120 chars of message as key discriminator
    return `${chatId}:${message.slice(0, 120)}`;
}

function evictStaleCache(): void {
    if (recallCache.size <= MAX_CACHE_ENTRIES) return;
    const now = Date.now();
    for (const [key, entry] of recallCache) {
        if (now - entry.timestamp > RECALL_CACHE_TTL_MS) {
            recallCache.delete(key);
        }
        if (recallCache.size <= MAX_CACHE_ENTRIES) break;
    }
}

// ─── New memory systems ─────────────────────────────────────────────
import { knowledgeGraph } from "./knowledge-graph.js";
import { getAllMarkdownMemory, appendFact, mapToMarkdownCategory } from "./markdown-store.js";
import { semanticSearch, storeWithEmbedding, saveChatSession } from "./supabase-vector.js";
import { recordAccess, runMaintenance, MAINTENANCE_INTERVAL } from "./self-evolving.js";

// ─── Commit counter for self-evolving maintenance ───────────────────
const commitCounters = new Map<number, number>();

/**
 * MemoryManager orchestrates all memory tiers:
 * - Episodic + Core → Supabase (SQL)
 * - Semantic → Pinecone (vector search + reranking) + Supabase pgvector
 * - Knowledge Graph → Supabase (entity-relation graph)
 * - Markdown → Local .md files
 * - Self-Evolving → Access tracking, decay, merge
 */
export class MemoryManager {
    /**
     * Recall relevant context from long-term memory.
     * Wrapped with a 15 s timeout and a 15 s TTL cache to avoid blocking
     * responses and redundant vector searches (mirrors openclaw active-memory).
     */
    async recall(chatId: number, userMessage: string): Promise<string> {
        const key = getCacheKey(chatId, userMessage);
        const cached = recallCache.get(key);
        if (cached && Date.now() - cached.timestamp < RECALL_CACHE_TTL_MS) {
            logger.debug("Memory recall cache hit", { chatId });
            return cached.result;
        }

        try {
            const result = await Promise.race([
                this.recallInternal(chatId, userMessage),
                new Promise<string>((_, reject) =>
                    setTimeout(
                        () => reject(new Error("Memory recall timed out")),
                        RECALL_TIMEOUT_MS
                    )
                ),
            ]);

            evictStaleCache();
            recallCache.set(key, { result, timestamp: Date.now() });
            return result;
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            logger.warn("Memory recall skipped", { reason: msg, chatId });
            return "";
        }
    }

    /** Internal recall — runs all memory tiers without timeout/cache logic. */
    private async recallInternal(chatId: number, userMessage: string): Promise<string> {
        const sections: string[] = [];

        // 1. Core memories (always included) — from Supabase
        try {
            const coreMemories = getCoreMemories(chatId);
            if (coreMemories.length > 0) {
                const grouped = this.groupByCategory(coreMemories);
                const coreSection = Object.entries(grouped)
                    .map(
                        ([cat, facts]) =>
                            `**${cat}:**\n${facts.map((f) => `- ${f}`).join("\n")}`
                    )
                    .join("\n\n");
                sections.push(`## Core Memories\n${coreSection}`);
            }
        } catch (err) {
            logger.error("Failed to recall core memories", {
                error: err instanceof Error ? err.message : String(err),
            });
        }

        // 2. Semantic search — from Pinecone
        try {
            const relevantMemories = await pineconeSearch(
                userMessage,
                chatId,
                10, // fetch top 10
                5   // rerank to top 5
            );
            if (relevantMemories.length > 0) {
                const contextItems = relevantMemories
                    .map((m) => `- ${m.content.slice(0, 300)}`)
                    .join("\n");
                sections.push(
                    `## Relevant Past Conversations\n${contextItems}`
                );
            }
        } catch (err) {
            logger.error("Failed to search Pinecone", {
                error: err instanceof Error ? err.message : String(err),
            });
        }

        // 3. Knowledge Graph context
        try {
            const graphContext = await knowledgeGraph.getGraphContext(chatId);
            if (graphContext) {
                sections.push(graphContext);
            }
        } catch (err) {
            logger.error("Failed to recall knowledge graph", {
                error: err instanceof Error ? err.message : String(err),
            });
        }

        // 4. Markdown memory (local .md files)
        try {
            const mdMemory = getAllMarkdownMemory(chatId);
            if (mdMemory) {
                sections.push(mdMemory);
            }
        } catch (err) {
            logger.error("Failed to recall markdown memory", {
                error: err instanceof Error ? err.message : String(err),
            });
        }

        // 5. Supabase pgvector semantic search (complement to Pinecone)
        try {
            const vectorResults = await semanticSearch(chatId, userMessage, 3, 0.5);
            if (vectorResults.length > 0) {
                // Track access for self-evolving memory
                const ids = vectorResults.map((r) => r.id);
                recordAccess(ids).catch(() => { }); // fire-and-forget

                const deduplicated = vectorResults
                    .filter((r) => r.content.length > 20) // skip tiny entries
                    .map((r) => `- ${r.content.slice(0, 300)} (relevance: ${r.similarity.toFixed(2)})`)
                    .join("\n");

                if (deduplicated) {
                    sections.push(`## Deep Memory (pgvector)\n${deduplicated}`);
                }
            }
        } catch (err) {
            logger.error("Failed to search Supabase vector", {
                error: err instanceof Error ? err.message : String(err),
            });
        }

        if (sections.length === 0) {
            return "";
        }

        const memoryContext = `\n\n# Your Memory\nYou have access to stored memories about this user. Use them naturally — don't explicitly say "from my memory" unless asked.\n\n${sections.join("\n\n")}`;

        logger.debug("Memory recall", {
            sections: sections.length,
            contextLength: memoryContext.length,
        });

        return memoryContext;
    }

    /**
     * Commit a conversation turn to all memory tiers.
     * Runs in the background — doesn't block the response.
     */
    async commit(
        chatId: number,
        userMessage: string,
        assistantResponse: string
    ): Promise<void> {
        try {
            // 1. Save to episodic memory (SQLite)
            const userMsgId = saveMessage({
                chat_id: chatId,
                role: "user",
                content: userMessage,
            });

            saveMessage({
                chat_id: chatId,
                role: "assistant",
                content: assistantResponse,
            });

            logger.debug("Saved to episodic memory", { chatId, userMsgId });

            // 2. Save to semantic memory (Pinecone — auto-embeds)
            const chunks = chunkConversation(userMessage, assistantResponse);
            for (const chunk of chunks) {
                const id = `${chatId}-${Date.now()}-${randomUUID().slice(0, 6)}`;
                await pineconeUpsert(id, chunk, {
                    chat_id: chatId,
                    source_message_id: userMsgId,
                    timestamp: new Date().toISOString(),
                });
            }

            logger.debug("Saved to Pinecone semantic memory", {
                chatId,
                chunks: chunks.length,
            });

            // 3. Extract and save core facts (async, non-blocking)
            this.extractAndSaveFacts(chatId, userMessage, assistantResponse, userMsgId)
                .catch((err) => {
                    logger.error("Background fact extraction failed", {
                        error: err instanceof Error ? err.message : String(err),
                    });
                });

            // 4. Knowledge Graph extraction (async, non-blocking)
            knowledgeGraph
                .extractAndStore(chatId, userMessage, assistantResponse)
                .catch((err) => {
                    logger.error("Background KG extraction failed", {
                        error: err instanceof Error ? err.message : String(err),
                    });
                });

            // 5. Supabase pgvector storage (async, non-blocking)
            const fullExchange = `User: ${userMessage}\nAssistant: ${assistantResponse}`;
            storeWithEmbedding(chatId, fullExchange, undefined, {
                source_message_id: userMsgId,
            }).catch((err) => {
                logger.error("Background pgvector storage failed", {
                    error: err instanceof Error ? err.message : String(err),
                });
            });

            // 6. Context Compaction (Tier 1 SQLite)
            this.checkAndCompactMemory(chatId).catch((err) => {
                logger.error("Background context compaction failed", {
                    error: err instanceof Error ? err.message : String(err),
                });
            });

            // 7. Self-evolving: periodic maintenance
            const count = (commitCounters.get(chatId) ?? 0) + 1;
            commitCounters.set(chatId, count);
            if (count % MAINTENANCE_INTERVAL === 0) {
                runMaintenance(chatId).catch((err) => {
                    logger.error("Background maintenance failed", {
                        error: err instanceof Error ? err.message : String(err),
                    });
                });
            }
        } catch (err) {
            logger.error("Memory commit failed", {
                error: err instanceof Error ? err.message : String(err),
                chatId,
            });
        }
    }

    /**
     * Check if SQLite messages exceed 30, and if so, compact them.
     * Generates a rolling summary of older messages and trims the table.
     */
    private async checkAndCompactMemory(chatId: number): Promise<void> {
        try {
            const count = getMessageCount(chatId);
            if (count > 30) {
                logger.info("Context compaction triggered for SQLite", { chatId, count });

                // Keep the last 20 messages
                const recentMsgs = getRecentMessages(chatId, 20);
                if (recentMsgs.length < 20) return;

                // Oldest message to keep
                const oldestToKeep = recentMsgs[0];
                if (!oldestToKeep.id) return;
                const beforeId = oldestToKeep.id - 1;

                // Fetch messages to summarize (older than beforeId)
                const msgsToSummarize = getMessagesBefore(chatId, beforeId, 50);
                if (msgsToSummarize.length === 0 || !msgsToSummarize[0].id) return;

                // Format messages for the summarizer
                const formattedMsgs = msgsToSummarize.map(m => ({
                    role: m.role as "user" | "assistant" | "system",
                    content: m.content
                }));

                // Prepend the previous summary if it exists so the LLM incorporates it
                const previousSummary = getLatestSummary(chatId);
                if (previousSummary) {
                    formattedMsgs.unshift({
                        role: "system",
                        content: `[Previous Rolling Summary]:\n${previousSummary.summary}`
                    });
                }

                const newSummaryText = await summarizeMessages(formattedMsgs, chatId);

                // Save the new rolling summary to SQLite
                saveSummary({
                    chat_id: chatId,
                    summary: newSummaryText,
                    first_message_id: msgsToSummarize[0].id,
                    last_message_id: msgsToSummarize[msgsToSummarize.length - 1].id!
                });

                // Delete the summarized messages
                deleteMessagesBefore(chatId, beforeId);

                logger.info("Context compaction complete", {
                    chatId,
                    summarizedCount: msgsToSummarize.length,
                    deletedBeforeId: beforeId
                });
            }
        } catch (err) {
            logger.error("Failed to compact SQLite memory", {
                error: err instanceof Error ? err.message : String(err),
                chatId
            });
        }
    }

    /** Extract core facts and save them (runs in background) */
    private async extractAndSaveFacts(
        chatId: number,
        userMessage: string,
        assistantResponse: string,
        sourceMessageId: number | null
    ): Promise<void> {
        const existing = getCoreMemories(chatId);
        const existingFacts = existing.map((m) => m.fact);

        const newFacts = await extractCoreFacts(
            userMessage,
            assistantResponse,
            existingFacts,
            chatId
        );

        for (const fact of newFacts) {
            upsertCoreFact({
                chat_id: chatId,
                category: fact.category,
                fact: fact.fact,
                source_message_id: sourceMessageId ?? undefined,
            });

            // Also sync to markdown memory
            const mdCategory = mapToMarkdownCategory(fact.category);
            appendFact(chatId, mdCategory, fact.fact);

            logger.info("New core fact stored", {
                chatId,
                category: fact.category,
                fact: fact.fact,
            });
        }
    }

    /** Group core memories by category for display */
    private groupByCategory(
        memories: CoreMemory[]
    ): Record<string, string[]> {
        const grouped: Record<string, string[]> = {};
        for (const m of memories) {
            if (!grouped[m.category]) {
                grouped[m.category] = [];
            }
            grouped[m.category].push(m.fact);
        }
        return grouped;
    }
}

/** Singleton instance */
export const memoryManager = new MemoryManager();
