import { ToolDefinition } from "./registry.js";
import { saveData, queryData } from "../memory/supabase.js";
import { logger } from "../utils/logger.js";

export const databaseTools: ToolDefinition[] = [
    {
        name: "save_data",
        description: "Save arbitrary JSON data to a designated Supabase table. Use this to persist structured data like leads, YouTube scripts, analytics, or user configurations.",
        inputSchema: {
            type: "object",
            properties: {
                tableName: {
                    type: "string",
                    description: "The name of the Supabase table.",
                },
                data: {
                    type: "object",
                    description: "The JSON data object to insert into the table.",
                    additionalProperties: true,
                },
            },
            required: ["tableName", "data"],
        },
        async execute(input: Record<string, any>) {
            const { tableName, data } = input;
            try {
                const result = await saveData(tableName as string, data as Record<string, unknown>);
                return `Successfully saved data to ${tableName}. Result: ${JSON.stringify(result)}`;
            } catch (err) {
                logger.error(`Error saving data to ${tableName}`, { error: err instanceof Error ? err.message : String(err) });
                return `Failed to save data. Error: ${err instanceof Error ? err.message : String(err)}`;
            }
        },
    },
    {
        name: "query_data",
        description: "Query structured JSON data from a designated Supabase table. You can use matchCriteria to filter results (equality matching only).",
        inputSchema: {
            type: "object",
            properties: {
                tableName: {
                    type: "string",
                    description: "The name of the Supabase table.",
                },
                matchCriteria: {
                    type: "object",
                    description: "Optional key-value pairs to filter the results by exact match.",
                    additionalProperties: true,
                },
                limit: {
                    type: "number",
                    description: "Maximum number of rows to return (default is 10).",
                },
            },
            required: ["tableName"],
        },
        async execute(input: Record<string, any>) {
            const { tableName, matchCriteria = {}, limit = 10 } = input;
            try {
                const results = await queryData(tableName as string, matchCriteria as Record<string, unknown>, limit as number);
                return `Query results for ${tableName} (${results.length} rows):\n${JSON.stringify(results, null, 2)}`;
            } catch (err) {
                logger.error(`Error querying data from ${tableName}`, { error: err instanceof Error ? err.message : String(err) });
                return `Failed to query data. Error: ${err instanceof Error ? err.message : String(err)}`;
            }
        },
    },
];
