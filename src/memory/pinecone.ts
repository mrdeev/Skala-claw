import { logger } from "../utils/logger.js";

const PINECONE_INDEX = "gravityclaw-memory";
const PINECONE_NAMESPACE_CONV = "conversations";
const PINECONE_NAMESPACE_KNOW = "knowledge";
const PINECONE_HOST =
    "https://gravityclaw-memory-akgisc4.svc.aped-4627-b74a.pinecone.io";

/**
 * Get Pinecone API key from environment.
 * We reuse the config pattern but load lazily to avoid circular imports.
 */
function getApiKey(): string {
    const key = process.env.PINECONE_API_KEY;
    if (!key) throw new Error("PINECONE_API_KEY is not set");
    return key;
}

/**
 * Upsert a conversation chunk into Pinecone.
 * Pinecone auto-embeds the "content" field using multilingual-e5-large.
 */
export async function upsertMemory(
    id: string,
    content: string,
    metadata: Record<string, unknown> = {},
    namespace: string = PINECONE_NAMESPACE_CONV
): Promise<void> {
    try {
        const response = await fetch(
            `${PINECONE_HOST}/records/namespaces/${namespace}/upsert`,
            {
                method: "POST",
                headers: {
                    "Api-Key": getApiKey(),
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({
                    records: [
                        {
                            _id: id,
                            content,
                            ...metadata,
                        },
                    ],
                }),
            }
        );

        if (!response.ok) {
            const error = await response.text();
            logger.error("Pinecone upsert failed", {
                status: response.status,
                error,
            });
            return;
        }

        logger.debug("Pinecone upsert success", { id });
    } catch (err) {
        logger.error("Pinecone upsert error", {
            error: err instanceof Error ? err.message : String(err),
        });
    }
}

/**
 * Search Pinecone for relevant memories using semantic similarity.
 * Returns the top matches with content and metadata.
 */
export async function searchMemories(
    query: string,
    chatId: number,
    topK: number = 10,
    topN: number = 3 // changed default rank to 3
): Promise<Array<{ id: string; content: string; score: number; namespace: string }>> {
    try {
        const fetchSearch = async (namespace: string) => {
            const response = await fetch(
                `${PINECONE_HOST}/records/namespaces/${namespace}/search`,
                {
                    method: "POST",
                    headers: {
                        "Api-Key": getApiKey(),
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify({
                        query: {
                            inputs: { text: query },
                            top_k: topK,
                            filter: { chat_id: { $eq: chatId } },
                        },
                        rerank: {
                            model: "pinecone-rerank-v0",
                            top_n: topN,
                            rank_fields: ["content"],
                        },
                    }),
                }
            );

            if (!response.ok) {
                const error = await response.text();
                logger.error(`Pinecone search failed for namespace ${namespace}`, {
                    status: response.status,
                    error,
                });
                return [];
            }

            const data = (await response.json()) as {
                result: {
                    hits: Array<{
                        _id: string;
                        fields: Record<string, string>;
                        _score: number;
                    }>;
                };
            };

            return (data.result?.hits ?? []).map((hit) => ({
                id: hit._id,
                content: hit.fields?.content ?? "",
                score: hit._score ?? 0,
                namespace
            }));
        };

        // Query both namespaces concurrently
        const [convResults, knowResults] = await Promise.all([
            fetchSearch(PINECONE_NAMESPACE_CONV),
            fetchSearch(PINECONE_NAMESPACE_KNOW)
        ]);

        // Combine, filter by threshold 0.3, sort by score descending, and take topN overall
        const combined = [...convResults, ...knowResults]
            .filter(r => r.score >= 0.3)
            .sort((a, b) => b.score - a.score)
            .slice(0, topN);

        logger.debug("Pinecone search results", {
            query: query.slice(0, 50),
            results: combined.length,
        });

        return combined;
    } catch (err) {
        logger.error("Pinecone search error", {
            error: err instanceof Error ? err.message : String(err),
        });
        return [];
    }
}

/**
 * Helper to chunk text for knowledge ingestion.
 * Creates chunks of ~1000 characters with 150 characters overlap.
 */
function chunkText(text: string, chunkSize = 1000, overlap = 150): string[] {
    const chunks: string[] = [];
    let startIndex = 0;
    while (startIndex < text.length) {
        const chunk = text.slice(startIndex, startIndex + chunkSize);
        chunks.push(chunk);
        startIndex += chunkSize - overlap;
    }
    return chunks;
}

/**
 * Ingest larger blocks of knowledge into the 'knowledge' namespace.
 * Chunks the text with an overlap for better semantic recall.
 */
export async function ingestKnowledge(
    text: string,
    chatId: number,
    sourceParams: Record<string, any> = {}
): Promise<number> {
    const chunks = chunkText(text);
    let successCount = 0;

    for (let i = 0; i < chunks.length; i++) {
        const content = chunks[i];
        const id = `know-${chatId}-${Date.now()}-${i}`;

        try {
            await upsertMemory(
                id,
                content,
                {
                    chat_id: chatId,
                    category: "knowledge",
                    timestamp: new Date().toISOString(),
                    chunk_index: i,
                    ...sourceParams
                },
                PINECONE_NAMESPACE_KNOW
            );
            successCount++;
        } catch (err) {
            logger.error("Failed to ingest knowledge chunk", {
                chatId,
                chunkIndex: i,
                error: err instanceof Error ? err.message : String(err)
            });
        }
    }

    logger.info("Knowledge ingestion complete", {
        chatId,
        totalChunks: chunks.length,
        successfulChunks: successCount
    });

    return successCount;
}
