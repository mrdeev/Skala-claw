import { logger } from "../utils/logger.js";
import type { ToolDefinition } from "../tools/registry.js";

// ─── Interfaces ─────────────────────────────────────────────────────

export interface Plugin {
    name: string;
    version: string;
    description: string;
}

export interface ProviderPlugin extends Plugin {
    type: "provider";
    chat: (options: any) => Promise<any>;
}

export interface ToolPlugin extends Plugin {
    type: "tool";
    getTools: () => ToolDefinition[];
}

export interface MemoryPlugin extends Plugin {
    type: "memory";
    save: (id: number, messages: any[]) => Promise<void>;
    load: (id: number) => Promise<any[]>;
}

// ─── Registry ───────────────────────────────────────────────────────

const plugins = new Map<string, Plugin>();

export function registerPlugin<T extends Plugin>(plugin: T): void {
    plugins.set(plugin.name, plugin);
    logger.info(`Plugin registered: ${plugin.name} (v${plugin.version})`, { type: (plugin as any).type });
}

export function getPlugin<T extends Plugin>(name: string): T | undefined {
    return plugins.get(name) as T | undefined;
}

export function listPlugins(): Plugin[] {
    return Array.from(plugins.values());
}

// ─── Tools ──────────────────────────────────────────────────────────

const listPluginsTool: ToolDefinition = {
    name: "list_plugins",
    description: "List all loaded plugins and their types (provider, tool, memory).",
    inputSchema: {
        type: "object",
        properties: {},
    },
    async execute() {
        const list = Array.from(plugins.values()).map(p => ({
            name: p.name,
            type: (p as any).type,
            version: p.version,
            description: p.description,
        }));

        return JSON.stringify({ plugins: list, count: list.length });
    },
};

export const pluginTools: ToolDefinition[] = [listPluginsTool];
