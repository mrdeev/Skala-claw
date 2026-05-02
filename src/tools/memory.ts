import { ToolDefinition } from "./registry.js";
import { upsertCoreFact } from "../memory/sqlite.js";
import { ingestKnowledge, searchMemories } from "../memory/pinecone.js";
import { logger } from "../utils/logger.js";

export const memoryTools: ToolDefinition[] = [
    {
        name: "remember_fact",
        description: "Save a discrete, important fact about the user or their preferences to core episodic memory (Tier 1). This should be used for explicit facts that must never be forgotten.",
        inputSchema: {
            type: "object",
            properties: {
                chat_id: { type: "number", description: "The ID of the current chat." },
                category: { type: "string", description: "A short category name (e.g., 'preference', 'project', 'personal')." },
                fact: { type: "string", description: "The core fact to remember." }
            },
            required: ["chat_id", "category", "fact"]
        },
        async execute(input: Record<string, any>) {
            const { chat_id, category, fact } = input;
            try {
                upsertCoreFact({
                    chat_id: chat_id as number,
                    category: category as string,
                    fact: fact as string,
                });
                return `Fact successfully remembered in category "${category}".`;
            } catch (err) {
                logger.error("Error in remember_fact tool", { error: err instanceof Error ? err.message : String(err) });
                return `Failed to remember fact. Error: ${err instanceof Error ? err.message : String(err)}`;
            }
        },
    },
    {
        name: "add_to_memory",
        description: "Ingest a large block of text or document into deep semantic memory (Tier 2). Use this for articles, code snippets, or background context that might be useful later.",
        inputSchema: {
            type: "object",
            properties: {
                chat_id: { type: "number", description: "The ID of the current chat." },
                text: { type: "string", description: "The multi-paragraph text or document content to ingest." },
                source: { type: "string", description: "Optional source identifier (e.g., URL or filename)." }
            },
            required: ["chat_id", "text"]
        },
        async execute(input: Record<string, any>) {
            const { chat_id, text, source } = input;
            try {
                const chunks = await ingestKnowledge(
                    text as string,
                    chat_id as number,
                    source ? { source } : {}
                );
                return `Successfully ingested text into deep memory as ${chunks} chunks.`;
            } catch (err) {
                logger.error("Error in add_to_memory tool", { error: err instanceof Error ? err.message : String(err) });
                return `Failed to add to deep memory. Error: ${err instanceof Error ? err.message : String(err)}`;
            }
        },
    },
    {
        name: "recall_memory",
        description: "Search deep semantic memory (Tier 2) for information relevant to a specific query.",
        inputSchema: {
            type: "object",
            properties: {
                chat_id: { type: "number", description: "The ID of the current chat." },
                query: { type: "string", description: "The search query." }
            },
            required: ["chat_id", "query"]
        },
        async execute(input: Record<string, any>) {
            const { chat_id, query } = input;
            try {
                const results = await searchMemories(query as string, chat_id as number, 10, 3);
                if (results.length === 0) {
                    return "No relevant memories found.";
                }
                const formatted = results.map((r, i) => `[Result ${i + 1} | Score: ${r.score.toFixed(2)}] ${r.content}`).join("\n\n");
                return `Found ${results.length} relevant memories:\n\n${formatted}`;
            } catch (err) {
                logger.error("Error in recall_memory tool", { error: err instanceof Error ? err.message : String(err) });
                return `Failed to recall memories. Error: ${err instanceof Error ? err.message : String(err)}`;
            }
        },
    }
];
