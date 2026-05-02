import { WebSocketServer, WebSocket } from "ws";
import { logger } from "../utils/logger.js";
import type { ToolDefinition } from "../tools/registry.js";

// ─── Configuration ──────────────────────────────────────────────────
const CANVAS_PORT = parseInt(process.env.CANVAS_PORT || "3200", 10);

// ─── State ──────────────────────────────────────────────────────────
let wss: WebSocketServer | null = null;
const clients = new Set<WebSocket>();

// ─── Server logic ───────────────────────────────────────────────────
export function initCanvasServer() {
    if (wss) return;

    wss = new WebSocketServer({ port: CANVAS_PORT });
    logger.info(`Live Canvas WebSocket server started on port ${CANVAS_PORT}`);

    wss.on("connection", (ws) => {
        clients.add(ws);
        logger.debug("Canvas client connected", { totalClients: clients.size });

        ws.on("close", () => {
            clients.delete(ws);
            logger.debug("Canvas client disconnected", { totalClients: clients.size });
        });

        // Send a welcome message
        ws.send(JSON.stringify({
            type: "init",
            message: "Connected to Skala Claw Live Canvas",
            timestamp: new Date().toISOString()
        }));
    });
}

export function broadcastToCanvas(data: any) {
    const payload = JSON.stringify({
        ...data,
        timestamp: new Date().toISOString()
    });

    for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) {
            client.send(payload);
        }
    }
}

// ─── Tools ──────────────────────────────────────────────────────────
export const canvasTools: ToolDefinition[] = [
    {
        name: "push_canvas",
        description: "Push an interactive HTML/JS widget, chart, or table to the Live Canvas.",
        inputSchema: {
            type: "object",
            properties: {
                title: { type: "string", description: "Title of the widget" },
                html: { type: "string", description: "HTML content for the widget" },
                js: { type: "string", description: "Optional JavaScript to execute on the client" },
                data: { type: "object", description: "Optional JSON data for the widget" },
                type: { type: "string", enum: ["chart", "table", "html", "form"], description: "Type of widget" }
            },
            required: ["title", "html"]
        },
        async execute(input) {
            broadcastToCanvas({
                type: "widget",
                widgetType: input.type || "html",
                title: input.title,
                html: input.html,
                js: input.js,
                data: input.data
            });
            return `Widget "${input.title}" pushed to Live Canvas.`;
        }
    },
    {
        name: "get_canvas_url",
        description: "Get the URL to open the Live Canvas viewer.",
        inputSchema: { type: "object", properties: {} },
        async execute() {
            // Note: In a real deployment, this would be a public URL
            return `Live Canvas is available via WebSocket on port ${CANVAS_PORT}. Use a compatible A2UI viewer.`;
        }
    }
];
