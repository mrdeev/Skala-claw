import { spawn, type ChildProcessWithoutNullStreams } from "child_process";
import { readFileSync, existsSync } from "fs";
import { resolve } from "path";
import { logger } from "../utils/logger.js";
import type { ToolDefinition } from "./registry.js";

// ─── Types ──────────────────────────────────────────────────────────

interface MCPServerConfig {
    command: string;
    args?: string[];
    env?: Record<string, string>;
}

interface MCPConnection {
    name: string;
    process: ChildProcessWithoutNullStreams;
    tools: MCPToolInfo[];
    requestId: number;
    pendingRequests: Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>;
    buffer: string;
}

interface MCPToolInfo {
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
}

// ─── State ──────────────────────────────────────────────────────────

const connections = new Map<string, MCPConnection>();

// ─── JSON-RPC helpers ───────────────────────────────────────────────

function sendRequest(conn: MCPConnection, method: string, params: unknown = {}): Promise<unknown> {
    return new Promise((resolvePromise, reject) => {
        conn.requestId++;
        const id = conn.requestId;

        const message = JSON.stringify({
            jsonrpc: "2.0",
            id,
            method,
            params,
        });

        conn.pendingRequests.set(id, { resolve: resolvePromise, reject });

        // Timeout after 30s
        setTimeout(() => {
            if (conn.pendingRequests.has(id)) {
                conn.pendingRequests.delete(id);
                reject(new Error(`MCP request timed out: ${method}`));
            }
        }, 30000);

        conn.process.stdin.write(message + "\n");
    });
}

function handleData(conn: MCPConnection, chunk: string): void {
    conn.buffer += chunk;

    // Try to parse complete JSON messages (newline-delimited)
    const lines = conn.buffer.split("\n");
    conn.buffer = lines.pop() ?? "";

    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;

        try {
            const msg = JSON.parse(trimmed);
            if (msg.id && conn.pendingRequests.has(msg.id)) {
                const pending = conn.pendingRequests.get(msg.id)!;
                conn.pendingRequests.delete(msg.id);

                if (msg.error) {
                    pending.reject(new Error(msg.error.message ?? JSON.stringify(msg.error)));
                } else {
                    pending.resolve(msg.result);
                }
            }
        } catch {
            // Not valid JSON, skip
        }
    }
}

// ─── Connection management ──────────────────────────────────────────

async function connectServer(name: string, config: MCPServerConfig): Promise<MCPConnection> {
    if (connections.has(name)) {
        return connections.get(name)!;
    }

    logger.info("MCP: connecting to server", { name, command: config.command });

    const mergedEnv = { ...process.env, ...config.env };

    // Expand ${VAR} placeholders in args using the merged env
    const expandedArgs = (config.args ?? []).map((arg) =>
        arg.replace(/\$\{([^}]+)\}/g, (_, key) => mergedEnv[key] ?? "")
    );

    const proc = spawn(config.command, expandedArgs, {
        env: mergedEnv,

        stdio: ["pipe", "pipe", "pipe"],
    });

    const conn: MCPConnection = {
        name,
        process: proc,
        tools: [],
        requestId: 0,
        pendingRequests: new Map(),
        buffer: "",
    };

    proc.stdout.on("data", (data: Buffer) => handleData(conn, data.toString()));
    proc.stderr.on("data", (data: Buffer) => {
        logger.debug(`MCP ${name} stderr: ${data.toString().trim()}`);
    });
    proc.on("error", (err) => {
        logger.error(`MCP ${name}: spawn error`, { error: err.message });
        connections.delete(name);
    });
    proc.on("exit", (code) => {
        logger.warn(`MCP ${name} exited`, { code });
        connections.delete(name);
    });

    connections.set(name, conn);

    // Initialize the MCP protocol
    try {
        await sendRequest(conn, "initialize", {
            protocolVersion: "2024-11-05",
            capabilities: {},
            clientInfo: { name: "skala-claw", version: "0.1.0" },
        });

        // List available tools
        const toolsResult = await sendRequest(conn, "tools/list") as { tools?: MCPToolInfo[] };
        conn.tools = toolsResult.tools ?? [];

        logger.info(`MCP ${name}: connected, ${conn.tools.length} tools available`);
    } catch (err) {
        logger.error(`MCP ${name}: initialization failed`, {
            error: err instanceof Error ? err.message : String(err),
        });
    }

    return conn;
}

/** Load MCP server configs from JSON file and connect */
export async function initMCPBridge(): Promise<void> {
    const configPath = resolve(process.cwd(), "mcp-servers.json");
    if (!existsSync(configPath)) {
        logger.debug("MCP: no mcp-servers.json found, skipping");
        return;
    }

    try {
        const configData = JSON.parse(readFileSync(configPath, "utf-8")) as Record<string, MCPServerConfig>;
        for (const [name, config] of Object.entries(configData)) {
            await connectServer(name, config).catch((err) => {
                logger.error(`MCP: failed to connect ${name}`, {
                    error: err instanceof Error ? err.message : String(err),
                });
            });
        }
    } catch (err) {
        logger.error("MCP: failed to read config", {
            error: err instanceof Error ? err.message : String(err),
        });
    }
}

// ─── Tools ──────────────────────────────────────────────────────────

const mcpListToolsTool: ToolDefinition = {
    name: "mcp_list_tools",
    description: "List all tools available from connected MCP servers.",
    inputSchema: {
        type: "object",
        properties: {},
        required: [],
    },
    async execute() {
        const allTools: Array<{ server: string; name: string; description: string }> = [];

        for (const [serverName, conn] of connections) {
            for (const tool of conn.tools) {
                allTools.push({
                    server: serverName,
                    name: tool.name,
                    description: tool.description,
                });
            }
        }

        return JSON.stringify({
            servers: connections.size,
            tools: allTools,
            total: allTools.length,
        });
    },
};

const mcpCallTool: ToolDefinition = {
    name: "mcp_call",
    description: "Call a tool on a connected MCP server. Use mcp_list_tools first to see available tools.",
    inputSchema: {
        type: "object",
        properties: {
            server: { type: "string", description: "MCP server name" },
            tool: { type: "string", description: "Tool name to call" },
            arguments: {
                type: "object",
                description: "Arguments to pass to the tool",
            },
        },
        required: ["server", "tool"],
    },
    async execute(input) {
        const serverName = input.server as string;
        const toolName = input.tool as string;
        const args = (input.arguments as Record<string, unknown>) ?? {};

        const conn = connections.get(serverName);
        if (!conn) {
            return JSON.stringify({
                error: `MCP server "${serverName}" not connected. Available: ${Array.from(connections.keys()).join(", ") || "none"}`,
            });
        }

        try {
            const result = await sendRequest(conn, "tools/call", {
                name: toolName,
                arguments: args,
            });

            return JSON.stringify({ server: serverName, tool: toolName, result });
        } catch (err) {
            return JSON.stringify({
                error: `MCP call failed: ${err instanceof Error ? err.message : String(err)}`,
            });
        }
    },
};

const mcpReconnectTool: ToolDefinition = {
    name: "mcp_reconnect",
    description: "Re-initialize and reconnect all MCP servers from configuration. Use this if a server was disconnected or failed to start.",
    inputSchema: {
        type: "object",
        properties: {},
        required: [],
    },
    async execute() {
        // Close existing connections
        for (const [name, conn] of connections) {
            logger.info(`MCP: closing connection for ${name}`);
            conn.process.kill();
        }
        connections.clear();

        // Re-initialize
        await initMCPBridge();

        return JSON.stringify({
            status: "success",
            serversConnected: connections.size,
            servers: Array.from(connections.keys()),
        });
    },
};

export const mcpBridgeTools: ToolDefinition[] = [mcpListToolsTool, mcpCallTool, mcpReconnectTool];
