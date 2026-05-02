import { createServer, type Server, type IncomingMessage, type ServerResponse } from "http";
import { logger } from "../utils/logger.js";
import type { ToolDefinition } from "./registry.js";

// ─── Types ──────────────────────────────────────────────────────────

interface WebhookEndpoint {
    id: string;
    name: string;
    path: string;
    chatId: number;
    createdAt: Date;
    hitCount: number;
}

interface WebhookEvent {
    webhookId: string;
    name: string;
    payload: unknown;
    headers: Record<string, string>;
    method: string;
    timestamp: Date;
}

// ─── State ──────────────────────────────────────────────────────────

const webhooks = new Map<string, WebhookEndpoint>();
const eventQueue: WebhookEvent[] = [];
let webhookCounter = 0;
let server: Server | null = null;
let onWebhookEvent: ((chatId: number, message: string) => void) | null = null;

const WEBHOOK_PORT = parseInt(process.env.WEBHOOK_PORT ?? "3100", 10);

/** Register a callback for incoming webhook events */
export function setWebhookHandler(handler: (chatId: number, message: string) => void): void {
    onWebhookEvent = handler;
}

// ─── HTTP Server ────────────────────────────────────────────────────

function handleRequest(req: IncomingMessage, res: ServerResponse): void {
    const url = req.url ?? "/";
    const path = url.split("?")[0];

    // Find matching webhook
    const webhook = Array.from(webhooks.values()).find((w) => w.path === path);

    if (!webhook) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "No webhook registered for this path" }));
        return;
    }

    // Read body
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
        let payload: unknown;
        try {
            payload = body ? JSON.parse(body) : {};
        } catch {
            payload = { raw: body };
        }

        webhook.hitCount++;

        const event: WebhookEvent = {
            webhookId: webhook.id,
            name: webhook.name,
            payload,
            headers: Object.fromEntries(
                Object.entries(req.headers)
                    .filter(([, v]) => typeof v === "string")
                    .map(([k, v]) => [k, v as string])
            ),
            method: req.method ?? "POST",
            timestamp: new Date(),
        };

        eventQueue.push(event);
        if (eventQueue.length > 100) eventQueue.shift(); // cap queue

        logger.info("Webhook received", { id: webhook.id, name: webhook.name, method: event.method });

        // Notify agent
        if (onWebhookEvent) {
            const summary = `[Webhook "${webhook.name}"] ${req.method} ${path}\nPayload: ${JSON.stringify(payload).slice(0, 500)}`;
            onWebhookEvent(webhook.chatId, summary);
        }

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, webhook_id: webhook.id }));
    });
}

/** Start the webhook HTTP server */
export function startWebhookServer(): void {
    if (server) return;

    server = createServer(handleRequest);
    server.listen(WEBHOOK_PORT, () => {
        logger.info(`✅ Webhook server listening on port ${WEBHOOK_PORT}`);
    });

    server.on("error", (err) => {
        if ((err as NodeJS.ErrnoException).code === "EADDRINUSE") {
            logger.warn(`Webhook port ${WEBHOOK_PORT} in use, skipping server`);
            server = null;
        } else {
            logger.error("Webhook server error", { error: err.message });
        }
    });
}

// ─── Tools ──────────────────────────────────────────────────────────

const createWebhookTool: ToolDefinition = {
    name: "create_webhook",
    description: `Create a webhook endpoint that listens for incoming HTTP requests on port ${WEBHOOK_PORT}. When triggered, the payload is forwarded to the agent.`,
    inputSchema: {
        type: "object",
        properties: {
            name: { type: "string", description: "Human-readable name for this webhook" },
            path: { type: "string", description: 'URL path (e.g. "/deploy", "/alert")' },
            chat_id: { type: "number", description: "Chat ID to notify on trigger" },
        },
        required: ["name", "path", "chat_id"],
    },
    async execute(input) {
        const name = input.name as string;
        let path = input.path as string;
        const chatId = input.chat_id as number;

        if (!path.startsWith("/")) path = "/" + path;

        // Check for duplicate path
        const existing = Array.from(webhooks.values()).find((w) => w.path === path);
        if (existing) {
            return JSON.stringify({ error: `Path "${path}" already registered as webhook "${existing.name}"` });
        }

        webhookCounter++;
        const id = `wh_${webhookCounter}`;

        const webhook: WebhookEndpoint = {
            id,
            name,
            path,
            chatId,
            createdAt: new Date(),
            hitCount: 0,
        };

        webhooks.set(id, webhook);

        // Ensure server is running
        startWebhookServer();

        logger.info("Webhook created", { id, name, path });

        return JSON.stringify({
            id,
            name,
            url: `http://localhost:${WEBHOOK_PORT}${path}`,
            path,
        });
    },
};

const listWebhooksTool: ToolDefinition = {
    name: "list_webhooks",
    description: "List all registered webhook endpoints and their stats.",
    inputSchema: {
        type: "object",
        properties: {},
        required: [],
    },
    async execute() {
        const list = Array.from(webhooks.values()).map((w) => ({
            id: w.id,
            name: w.name,
            url: `http://localhost:${WEBHOOK_PORT}${w.path}`,
            hits: w.hitCount,
            created_at: w.createdAt.toISOString(),
        }));

        return JSON.stringify({ webhooks: list, count: list.length, port: WEBHOOK_PORT });
    },
};

export const webhookTools: ToolDefinition[] = [createWebhookTool, listWebhooksTool];
