import { logger } from "../utils/logger.js";

export interface ToolDefinition {
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
    execute: (input: Record<string, unknown>) => Promise<string>;
}

export class ToolRegistry {
    private tools = new Map<string, ToolDefinition>();

    register(tool: ToolDefinition): void {
        if (this.tools.has(tool.name)) {
            throw new Error(`Tool "${tool.name}" is already registered`);
        }
        this.tools.set(tool.name, tool);
        logger.info(`Registered tool: ${tool.name}`);
    }

    getAll(): ToolDefinition[] {
        return Array.from(this.tools.values());
    }

    async execute(name: string, input: Record<string, unknown>): Promise<string> {
        const tool = this.tools.get(name);
        if (!tool) {
            return JSON.stringify({ error: `Unknown tool: ${name}` });
        }

        logger.info(`Executing tool: ${name}`, { input });

        try {
            const result = await tool.execute(input);
            logger.debug(`Tool result: ${name}`, { result });
            return result;
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            logger.error(`Tool execution failed: ${name}`, { error: message });
            return JSON.stringify({ error: `Tool "${name}" failed: ${message}` });
        }
    }
}
