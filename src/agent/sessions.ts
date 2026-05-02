import { logger } from "../utils/logger.js";
import { getConversation, setConversation, clearConversation } from "./loop.js";
import { clearChatSession } from "../memory/supabase-vector.js";
import type { ToolDefinition } from "../tools/registry.js";
import type { MessageParam } from "../llm/claude.js";

// ─── Types ──────────────────────────────────────────────────────────

interface SessionMetadata {
    id: string;
    name: string;
    topic: string;
    created: Date;
    lastActive: Date;
    chatId: number;
}

// ─── State ──────────────────────────────────────────────────────────

const sessions = new Map<string, SessionMetadata>();
let sessionCounter = 0;

// ─── Tools ──────────────────────────────────────────────────────────

const sessionsListTool: ToolDefinition = {
    name: "sessions_list",
    description: "List all active conversation sessions and their metadata.",
    inputSchema: {
        type: "object",
        properties: {},
    },
    async execute() {
        const list = Array.from(sessions.values()).map(s => ({
            id: s.id,
            name: s.name,
            topic: s.topic,
            last_active: s.lastActive.toISOString(),
            chat_id: s.chatId,
        }));

        return JSON.stringify({ sessions: list, count: list.length });
    },
};

const sessionsHistoryTool: ToolDefinition = {
    name: "sessions_history",
    description: "Get the message history for a specific session by its ID.",
    inputSchema: {
        type: "object",
        properties: {
            session_id: { type: "string", description: "The ID of the session" },
            limit: { type: "number", description: "Max messages to return (default 10)" },
        },
        required: ["session_id"],
    },
    async execute(input) {
        const sessionId = input.session_id as string;
        const limit = (input.limit as number) || 10;

        const session = sessions.get(sessionId);
        if (!session) {
            return JSON.stringify({ error: `Session "${sessionId}" not found.` });
        }

        const messages = getConversation(session.chatId);
        const history = messages.slice(-limit).map(m => ({
            role: m.role,
            content: typeof m.content === "string" ? m.content : "[Complex Content]",
        }));

        return JSON.stringify({
            session_id: sessionId,
            name: session.name,
            history,
            total_messages: messages.length,
        });
    },
};

const sessionsSendTool: ToolDefinition = {
    name: "sessions_send",
    description: "Send a message to another session's history or trigger a task in it.",
    inputSchema: {
        type: "object",
        properties: {
            target_session_id: { type: "string", description: "The ID of the target session" },
            message: { type: "string", description: "The message to send" },
            as_role: { type: "string", description: "Role to send as: 'user' (default) or 'assistant'" },
        },
        required: ["target_session_id", "message"],
    },
    async execute(input) {
        const targetId = input.target_session_id as string;
        const message = input.message as string;
        const role = (input.as_role as "user" | "assistant") || "user";

        const session = sessions.get(targetId);
        if (!session) {
            return JSON.stringify({ error: `Target session "${targetId}" not found.` });
        }

        const history = getConversation(session.chatId);
        history.push({ role, content: `[Inter-Session Message] ${message}` });
        setConversation(session.chatId, history);

        session.lastActive = new Date();
        logger.info(`Sessions: message sent from current context to ${targetId}`);

        return JSON.stringify({
            success: true,
            target_session_id: targetId,
            status: "Message added to target session history.",
        });
    },
};

const sessionsClearTool: ToolDefinition = {
    name: "sessions_clear",
    description: "Clear the conversation history for a specific chat ID. Use this when the bot is stuck or repeating old errors.",
    inputSchema: {
        type: "object",
        properties: {
            chat_id: { type: "number", description: "The chat ID to clear" },
        },
        required: ["chat_id"],
    },
    async execute(input) {
        const chatId = input.chat_id as number;
        clearConversation(chatId);
        await clearChatSession(chatId);
        return JSON.stringify({ success: true, chat_id: chatId, status: "Conversation cleared." });
    },
};

const sessionsCreateTool: ToolDefinition = {
    name: "sessions_create",
    description: "Create a new named session for a specific topic.",
    inputSchema: {
        type: "object",
        properties: {
            name: { type: "string", description: "Name of the session" },
            topic: { type: "string", description: "Topic of the session" },
            chat_id: { type: "number", description: "The chat ID to associate with (defaults to a virtual ID)" },
        },
        required: ["name", "topic"],
    },
    async execute(input) {
        const name = input.name as string;
        const topic = input.topic as string;

        sessionCounter++;
        const id = `session_${sessionCounter}`;
        const chatId = (input.chat_id as number) || (900000000 + sessionCounter); // Virtual chat IDs start at 900M

        const session: SessionMetadata = {
            id,
            name,
            topic,
            chatId,
            created: new Date(),
            lastActive: new Date(),
        };

        sessions.set(id, session);
        logger.info(`Sessions: created new session "${name}" for topic: ${topic}`);

        return JSON.stringify({
            id,
            name,
            chat_id: chatId,
            status: "New session created successfully.",
        });
    },
};

export const sessionTools: ToolDefinition[] = [
    sessionsListTool,
    sessionsHistoryTool,
    sessionsSendTool,
    sessionsCreateTool,
    sessionsClearTool
];
