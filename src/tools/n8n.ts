import { logger } from "../utils/logger.js";
import type { ToolDefinition } from "./registry.js";

// ─── Config ─────────────────────────────────────────────────────────

const N8N_BASE_URL = (process.env.N8N_BASE_URL ?? "").replace(/\/+$/, "");
const N8N_API_KEY = process.env.N8N_API_KEY ?? "";

function getHeaders(): Record<string, string> {
    return {
        "Content-Type": "application/json",
        "X-N8N-API-KEY": N8N_API_KEY,
    };
}

function enabled(): boolean {
    return !!N8N_BASE_URL && !!N8N_API_KEY;
}

// ─── Helpers ────────────────────────────────────────────────────────

async function n8nFetch(path: string, opts: RequestInit = {}): Promise<any> {
    if (!enabled()) {
        return { error: "n8n integration not configured. Set N8N_BASE_URL and N8N_API_KEY env vars." };
    }

    const url = `${N8N_BASE_URL}/api/v1${path}`;
    logger.debug("n8n API request", { method: opts.method ?? "GET", url });

    const res = await fetch(url, {
        ...opts,
        headers: { ...getHeaders(), ...(opts.headers as Record<string, string> ?? {}) },
    });

    const text = await res.text();
    let data: any;
    try { data = JSON.parse(text); } catch { data = text; }

    if (!res.ok) {
        logger.error("n8n API error", { status: res.status, body: typeof data === "string" ? data.slice(0, 300) : data });
        return { error: `n8n API ${res.status}: ${typeof data === "object" ? JSON.stringify(data) : data}` };
    }

    return data;
}

/** LLMs sometimes pass JSON objects/arrays as strings — auto-parse them */
function parseJSON(value: unknown): any {
    if (typeof value === "string") {
        try { return JSON.parse(value); } catch { return value; }
    }
    return value;
}

/**
 * Normalize connections from whatever the LLM sends into the n8n format:
 * { "NodeName": { "main": [[{ node: "X", type: "main", index: 0 }]] } }
 *
 * LLMs commonly produce:
 * - { "NodeName": [{ node: "X", ... }] }          (flat array)
 * - { "NodeName": { destinations: [...] } }        (custom key)
 * - [{ source: "A", destinations: [...] }]         (array of edges)
 */
function normalizeConnections(raw: any): Record<string, any> {
    if (!raw || typeof raw !== "object") return {};

    // Handle array-of-edges format: [{ source: "A", destinations: [...] }]
    if (Array.isArray(raw)) {
        const result: Record<string, any> = {};
        for (const edge of raw) {
            if (edge.source && (edge.destinations || edge.target)) {
                const targets = edge.destinations ?? [{ node: edge.target, type: "main", index: 0 }];
                const conns = Array.isArray(targets) ? targets : [targets];
                result[edge.source] = {
                    main: [conns.map((c: any) => ({
                        node: c.node ?? c.name ?? c.target,
                        type: c.type ?? "main",
                        index: c.index ?? 0,
                    }))]
                };
            }
        }
        return result;
    }

    // Handle object format
    const result: Record<string, any> = {};
    for (const [nodeName, value] of Object.entries(raw)) {
        if (Array.isArray(value)) {
            // Flat array: { "Node": [{ node: "X", ... }] } → wrap in { main: [[...]] }
            result[nodeName] = {
                main: [value.map((c: any) => ({
                    node: c.node ?? c.name ?? c.target,
                    type: c.type ?? "main",
                    index: c.index ?? 0,
                }))]
            };
        } else if (typeof value === "object" && value !== null) {
            const v = value as any;
            // Check if it already has "main" key with proper structure
            if (v.main && Array.isArray(v.main)) {
                result[nodeName] = value;
            } else if (v.destinations) {
                // { "Node": { destinations: [...] } }
                const dests = Array.isArray(v.destinations) ? v.destinations : [v.destinations];
                result[nodeName] = {
                    main: [dests.map((c: any) => ({
                        node: c.node ?? c.name ?? c.target,
                        type: c.type ?? "main",
                        index: c.index ?? 0,
                    }))]
                };
            } else {
                result[nodeName] = value;
            }
        }
    }
    return result;
}

// ─── Tools ──────────────────────────────────────────────────────────

const n8nCreateWorkflow: ToolDefinition = {
    name: "n8n_create_workflow",
    description:
        "Create a new n8n workflow. Provide the full workflow JSON including name, nodes, connections, and settings. " +
        "Nodes must use valid n8n node types (e.g. n8n-nodes-base.scheduleTrigger, n8n-nodes-base.httpRequest, etc). " +
        "Each node needs: type, name, parameters, position ([x,y]). " +
        "Connections map source node names to arrays of destination connections.",
    inputSchema: {
        type: "object",
        properties: {
            name: { type: "string", description: "Workflow name" },
            nodes: {
                type: "array",
                description: "Array of n8n node objects. Each needs: type, name, typeVersion, position, parameters",
                items: { type: "object" },
            },
            connections: {
                type: "object",
                description: "Connections between nodes. Format: { 'SourceNode': { main: [[{ node: 'DestNode', type: 'main', index: 0 }]] } }",
            },
            settings: {
                type: "object",
                description: "Optional workflow settings (e.g. timezone, saveManualExecutions)",
            },
            active: {
                type: "boolean",
                description: "Whether to activate the workflow immediately (default: false)",
            },
        },
        required: ["name", "nodes", "connections"],
    },
    async execute(input) {
        const nodes = parseJSON(input.nodes);
        const connections = normalizeConnections(parseJSON(input.connections));
        const settings = parseJSON(input.settings);

        if (!Array.isArray(nodes)) {
            return JSON.stringify({ error: "nodes must be a JSON array of node objects" });
        }

        const body: any = {
            name: input.name,
            nodes,
            connections: connections ?? {},
            settings: settings ?? { timezone: "Europe/Copenhagen" },
        };

        const result = await n8nFetch("/workflows", {
            method: "POST",
            body: JSON.stringify(body),
        });

        if (result.error) return JSON.stringify(result);

        // Activate if requested
        if (input.active === true && result.id) {
            await n8nFetch(`/workflows/${result.id}/activate`, { method: "POST" });
        }

        logger.info("n8n: workflow created", { id: result.id, name: result.name });
        return JSON.stringify({
            id: result.id,
            name: result.name,
            active: result.active ?? false,
            createdAt: result.createdAt,
            url: `${N8N_BASE_URL}/workflow/${result.id}`,
        });
    },
};

const n8nListWorkflows: ToolDefinition = {
    name: "n8n_list_workflows",
    description: "List all workflows in the n8n instance with their names, IDs, and active status.",
    inputSchema: {
        type: "object",
        properties: {
            active: { type: "boolean", description: "Filter by active status (optional)" },
        },
    },
    async execute(input) {
        let path = "/workflows";
        if (input.active !== undefined) {
            path += `?active=${input.active}`;
        }
        const result = await n8nFetch(path);
        if (result.error) return JSON.stringify(result);

        const workflows = (result.data ?? result).map?.((w: any) => ({
            id: w.id,
            name: w.name,
            active: w.active,
            createdAt: w.createdAt,
            updatedAt: w.updatedAt,
        })) ?? result;

        return JSON.stringify({ workflows, count: Array.isArray(workflows) ? workflows.length : 0 });
    },
};

const n8nGetWorkflow: ToolDefinition = {
    name: "n8n_get_workflow",
    description: "Get the full details of a specific n8n workflow by ID, including nodes and connections.",
    inputSchema: {
        type: "object",
        properties: {
            id: { type: "string", description: "Workflow ID" },
        },
        required: ["id"],
    },
    async execute(input) {
        const result = await n8nFetch(`/workflows/${input.id}`);
        return JSON.stringify(result);
    },
};

const n8nUpdateWorkflow: ToolDefinition = {
    name: "n8n_update_workflow",
    description: "Update an existing n8n workflow. Provide the workflow ID and the fields to update (name, nodes, connections, settings, active).",
    inputSchema: {
        type: "object",
        properties: {
            id: { type: "string", description: "Workflow ID to update" },
            name: { type: "string", description: "New workflow name (optional)" },
            nodes: { type: "array", description: "Updated nodes array (optional)", items: { type: "object" } },
            connections: { type: "object", description: "Updated connections (optional)" },
            settings: { type: "object", description: "Updated settings (optional)" },
            active: { type: "boolean", description: "Activate or deactivate (optional)" },
        },
        required: ["id"],
    },
    async execute(input) {
        const id = input.id as string;
        const body: any = {};
        if (input.name) body.name = input.name;
        if (input.nodes) body.nodes = parseJSON(input.nodes);
        if (input.connections) body.connections = normalizeConnections(parseJSON(input.connections));
        if (input.settings) body.settings = parseJSON(input.settings);
        if (input.active !== undefined) body.active = input.active;

        const result = await n8nFetch(`/workflows/${id}`, {
            method: "PUT",
            body: JSON.stringify(body),
        });

        if (result.error) return JSON.stringify(result);

        logger.info("n8n: workflow updated", { id, name: result.name });
        return JSON.stringify({
            id: result.id,
            name: result.name,
            active: result.active,
            updatedAt: result.updatedAt,
        });
    },
};

const n8nDeleteWorkflow: ToolDefinition = {
    name: "n8n_delete_workflow",
    description: "Delete an n8n workflow by ID.",
    inputSchema: {
        type: "object",
        properties: {
            id: { type: "string", description: "Workflow ID to delete" },
        },
        required: ["id"],
    },
    async execute(input) {
        const result = await n8nFetch(`/workflows/${input.id}`, { method: "DELETE" });
        if (result.error) return JSON.stringify(result);
        logger.info("n8n: workflow deleted", { id: input.id });
        return JSON.stringify({ deleted: true, id: input.id });
    },
};

const n8nActivateWorkflow: ToolDefinition = {
    name: "n8n_activate_workflow",
    description: "Activate or deactivate an n8n workflow by ID.",
    inputSchema: {
        type: "object",
        properties: {
            id: { type: "string", description: "Workflow ID" },
            active: { type: "boolean", description: "true to activate, false to deactivate" },
        },
        required: ["id", "active"],
    },
    async execute(input) {
        const result = await n8nFetch(`/workflows/${input.id}`, {
            method: "PATCH",
            body: JSON.stringify({ active: input.active }),
        });
        if (result.error) return JSON.stringify(result);
        logger.info("n8n: workflow activation changed", { id: input.id, active: result.active });
        return JSON.stringify({ id: result.id, name: result.name, active: result.active });
    },
};

const n8nExecuteWorkflow: ToolDefinition = {
    name: "n8n_execute_workflow",
    description: "Execute/trigger an n8n workflow by ID. Optionally pass input data.",
    inputSchema: {
        type: "object",
        properties: {
            id: { type: "string", description: "Workflow ID to execute" },
            data: { type: "object", description: "Optional input data to pass to the workflow" },
        },
        required: ["id"],
    },
    async execute(input) {
        const body: any = {};
        if (input.data) body.data = input.data;

        const result = await n8nFetch(`/executions`, {
            method: "POST",
            body: JSON.stringify({ workflowId: input.id, ...body }),
        });

        if (result.error) return JSON.stringify(result);
        logger.info("n8n: workflow executed", { id: input.id, executionId: result.id });
        return JSON.stringify({ executionId: result.id, status: result.status, workflowId: input.id });
    },
};

const n8nListCredentials: ToolDefinition = {
    name: "n8n_list_credentials",
    description: "List all credentials in the n8n instance.",
    inputSchema: {
        type: "object",
        properties: {
            name: { type: "string", description: "Filter by credential name (optional)" },
        },
    },
    async execute(input) {
        let path = "/credentials";
        if (input.name) {
            path += `?name=${encodeURIComponent(input.name as string)}`;
        }
        const result = await n8nFetch(path);
        if (result.error) return JSON.stringify(result);

        const credentials = (result.data ?? result).map?.((c: any) => ({
            id: c.id,
            name: c.name,
            type: c.type,
            createdAt: c.createdAt,
            updatedAt: c.updatedAt,
        })) ?? result;

        return JSON.stringify({ credentials, count: Array.isArray(credentials) ? credentials.length : 0 });
    },
};

const n8nGetCredential: ToolDefinition = {
    name: "n8n_get_credential",
    description: "Get full details of a specific n8n credential by ID.",
    inputSchema: {
        type: "object",
        properties: {
            id: { type: "string", description: "Credential ID" },
        },
        required: ["id"],
    },
    async execute(input) {
        const result = await n8nFetch(`/credentials/${input.id}`);
        return JSON.stringify(result);
    },
};

const n8nCreateCredential: ToolDefinition = {
    name: "n8n_create_credential",
    description: "Create a new n8n credential. Pass the 'name', 'type', and 'data' (JSON object).",
    inputSchema: {
        type: "object",
        properties: {
            name: { type: "string", description: "Credential name" },
            type: { type: "string", description: "Credential type (e.g., 'httpBasicAuth', 'githubApi')" },
            data: { type: "object", description: "Credential secrets/data (optional)" },
        },
        required: ["name", "type"],
    },
    async execute(input) {
        const result = await n8nFetch("/credentials", {
            method: "POST",
            body: JSON.stringify({
                name: input.name,
                type: input.type,
                data: parseJSON(input.data) ?? {},
            }),
        });
        if (result.error) return JSON.stringify(result);
        logger.info("n8n: credential created", { id: result.id, name: result.name });
        return JSON.stringify(result);
    },
};

const n8nUpdateCredential: ToolDefinition = {
    name: "n8n_update_credential",
    description: "Update an existing n8n credential by ID. Pass the 'name' and 'data' (JSON object) to update.",
    inputSchema: {
        type: "object",
        properties: {
            id: { type: "string", description: "Credential ID to update" },
            name: { type: "string", description: "New name (optional)" },
            data: { type: "object", description: "Updated secrets/data (optional)" },
        },
        required: ["id"],
    },
    async execute(input) {
        const body: any = {};
        if (input.name) body.name = input.name;
        if (input.data) body.data = parseJSON(input.data);

        const result = await n8nFetch(`/credentials/${input.id}`, {
            method: "PUT",
            body: JSON.stringify(body),
        });
        if (result.error) return JSON.stringify(result);
        logger.info("n8n: credential updated", { id: input.id, name: result.name });
        return JSON.stringify(result);
    },
};

const n8nDeleteCredential: ToolDefinition = {
    name: "n8n_delete_credential",
    description: "Delete an n8n credential by ID.",
    inputSchema: {
        type: "object",
        properties: {
            id: { type: "string", description: "Credential ID to delete" },
        },
        required: ["id"],
    },
    async execute(input) {
        const result = await n8nFetch(`/credentials/${input.id}`, { method: "DELETE" });
        if (result.error) return JSON.stringify(result);
        logger.info("n8n: credential deleted", { id: input.id });
        return JSON.stringify({ deleted: true, id: input.id });
    },
};

export const n8nTools: ToolDefinition[] = enabled()
    ? [
        n8nCreateWorkflow,
        n8nListWorkflows,
        n8nGetWorkflow,
        n8nUpdateWorkflow,
        n8nDeleteWorkflow,
        n8nActivateWorkflow,
        n8nExecuteWorkflow,
        n8nListCredentials,
        n8nGetCredential,
        n8nCreateCredential,
        n8nUpdateCredential,
        n8nDeleteCredential,
    ]
    : [];
