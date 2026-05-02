import { logger } from "../utils/logger.js";
import type { ToolDefinition } from "./registry.js";

// ─── Brave Search API ───────────────────────────────────────────────

const BRAVE_API_KEY = process.env.BRAVE_SEARCH_API_KEY ?? "BSAhGrE7T8nNE-h3BBl4WA49yWLt8tc";
const BRAVE_URL = "https://api.search.brave.com/res/v1/web/search";

interface BraveResult {
    title: string;
    url: string;
    description: string;
}

interface BraveAPIResponse {
    web?: {
        results?: Array<{
            title: string;
            url: string;
            description: string;
        }>;
    };
}

// ─── Tool ───────────────────────────────────────────────────────────

const webSearchTool: ToolDefinition = {
    name: "web_search",
    description: "Search the web using Brave Search. Returns top results with titles, snippets, and URLs.",
    inputSchema: {
        type: "object",
        properties: {
            query: { type: "string", description: "Search query" },
            num_results: { type: "number", description: "Max results to return (default 5, max 20)" },
        },
        required: ["query"],
    },
    async execute(input) {
        const query = input.query as string;
        const numResults = Math.min((input.num_results as number) || 5, 20);

        try {
            logger.info("Web search (Brave)", { query });

            const params = new URLSearchParams({
                q: query,
                count: String(numResults),
            });

            const response = await fetch(`${BRAVE_URL}?${params}`, {
                headers: {
                    "Accept": "application/json",
                    "Accept-Encoding": "gzip",
                    "X-Subscription-Token": BRAVE_API_KEY,
                },
            });

            if (!response.ok) {
                const errorText = await response.text();
                return JSON.stringify({ error: `Brave Search failed: HTTP ${response.status} — ${errorText}` });
            }

            const data = (await response.json()) as BraveAPIResponse;
            const results: BraveResult[] = (data.web?.results ?? []).map((r) => ({
                title: r.title,
                url: r.url,
                description: r.description,
            }));

            logger.debug("Web search results", { query, count: results.length });

            return JSON.stringify({
                query,
                results,
                count: results.length,
            });
        } catch (err) {
            return JSON.stringify({
                error: `Search failed: ${err instanceof Error ? err.message : String(err)}`,
            });
        }
    },
};

export const webSearchTools: ToolDefinition[] = [webSearchTool];
