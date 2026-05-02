import Database from "better-sqlite3";
import { join } from "path";
import { logger } from "../utils/logger.js";

const dbPath = join(process.cwd(), "skala-claw.db");
let db: Database.Database | null = null;

export function getDb(): Database.Database {
    if (!db) {
        db = new Database(dbPath);
        db.pragma("journal_mode = WAL");
        initDb(db);
    }
    return db;
}

function initDb(database: Database.Database) {
    try {
        database.exec(`
            CREATE TABLE IF NOT EXISTS messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                chat_id INTEGER NOT NULL,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                metadata TEXT,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );
            
            CREATE INDEX IF NOT EXISTS idx_messages_chat_id ON messages(chat_id);

            CREATE TABLE IF NOT EXISTS core_memories (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                chat_id INTEGER NOT NULL,
                category TEXT NOT NULL,
                fact TEXT NOT NULL,
                source_message_id INTEGER,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(chat_id, fact)
            );
            
            CREATE INDEX IF NOT EXISTS idx_core_memories_chat_id ON core_memories(chat_id);

            CREATE TABLE IF NOT EXISTS summaries (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                chat_id INTEGER NOT NULL,
                summary TEXT NOT NULL,
                first_message_id INTEGER,
                last_message_id INTEGER,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );
            
            CREATE INDEX IF NOT EXISTS idx_summaries_chat_id ON summaries(chat_id);
        `);
        logger.info("SQLite database initialized successfully");
    } catch (err) {
        logger.error("Failed to initialize SQLite database", {
            error: err instanceof Error ? err.message : String(err),
        });
        throw err;
    }
}

// ─── Episodic Memory (messages) ────────────────────────────────────────

export interface SavedMessage {
    id?: number;
    chat_id: number;
    role: "user" | "assistant" | "tool";
    content: string;
    metadata?: Record<string, unknown>;
    created_at?: string;
}

export function saveMessage(msg: SavedMessage): number | null {
    try {
        const database = getDb();
        const stmt = database.prepare(
            `INSERT INTO messages (chat_id, role, content, metadata) VALUES (?, ?, ?, ?)`
        );
        const info = stmt.run(
            msg.chat_id,
            msg.role,
            msg.content,
            msg.metadata ? JSON.stringify(msg.metadata) : null
        );
        return info.lastInsertRowid as number;
    } catch (err) {
        logger.error("Failed to save message to SQLite", {
            error: err instanceof Error ? err.message : String(err),
        });
        return null;
    }
}

export function getRecentMessages(
    chatId: number,
    limit: number = 40
): SavedMessage[] {
    try {
        const database = getDb();
        const stmt = database.prepare(
            `SELECT * FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT ?`
        );
        const rows = stmt.all(chatId, limit) as any[];

        // Reverse to return in chronological order
        return rows.reverse().map((row) => ({
            id: row.id,
            chat_id: row.chat_id,
            role: row.role,
            content: row.content,
            metadata: row.metadata ? JSON.parse(row.metadata) : {},
            created_at: row.created_at,
        }));
    } catch (err) {
        logger.error("Failed to get recent messages from SQLite", {
            error: err instanceof Error ? err.message : String(err),
        });
        return [];
    }
}

export function getMessageCount(chatId: number): number {
    try {
        const database = getDb();
        const stmt = database.prepare(`SELECT COUNT(*) as count FROM messages WHERE chat_id = ?`);
        const result = stmt.get(chatId) as { count: number };
        return result.count;
    } catch (err) {
        logger.error("Failed to get message count from SQLite", {
            error: err instanceof Error ? err.message : String(err),
        });
        return 0;
    }
}

export function getMessagesBefore(chatId: number, beforeId: number, limit: number = 100): SavedMessage[] {
    try {
        const database = getDb();
        const stmt = database.prepare(
            `SELECT * FROM messages WHERE chat_id = ? AND id <= ? ORDER BY id ASC LIMIT ?`
        );
        const rows = stmt.all(chatId, beforeId, limit) as any[];
        return rows.map((row) => ({
            id: row.id,
            chat_id: row.chat_id,
            role: row.role,
            content: row.content,
            metadata: row.metadata ? JSON.parse(row.metadata) : {},
            created_at: row.created_at,
        }));
    } catch (err) {
        logger.error("Failed to get old messages from SQLite", {
            error: err instanceof Error ? err.message : String(err),
        });
        return [];
    }
}

export function deleteMessagesBefore(chatId: number, beforeId: number): void {
    try {
        const database = getDb();
        const stmt = database.prepare(`DELETE FROM messages WHERE chat_id = ? AND id <= ?`);
        stmt.run(chatId, beforeId);
    } catch (err) {
        logger.error("Failed to delete old messages from SQLite", {
            error: err instanceof Error ? err.message : String(err),
        });
    }
}

// ─── Core Memory (core_memories) ──────────────────────────────────────────

export interface CoreMemory {
    id?: number;
    chat_id: number;
    category: string;
    fact: string;
    source_message_id?: number | null;
}

export function upsertCoreFact(entry: CoreMemory): void {
    try {
        const database = getDb();
        const stmt = database.prepare(`
            INSERT INTO core_memories (chat_id, category, fact, source_message_id, created_at, updated_at)
            VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
            ON CONFLICT(chat_id, fact) DO UPDATE SET
                category=excluded.category,
                source_message_id=excluded.source_message_id,
                updated_at=CURRENT_TIMESTAMP
        `);
        stmt.run(entry.chat_id, entry.category, entry.fact, entry.source_message_id ?? null);
    } catch (err) {
        logger.error("Failed to upsert core fact to SQLite", {
            error: err instanceof Error ? err.message : String(err),
        });
    }
}

export function getCoreMemories(chatId: number): CoreMemory[] {
    try {
        const database = getDb();
        const stmt = database.prepare(
            `SELECT * FROM core_memories WHERE chat_id = ? ORDER BY category ASC, created_at ASC`
        );
        return stmt.all(chatId) as CoreMemory[];
    } catch (err) {
        logger.error("Failed to get core memories from SQLite", {
            error: err instanceof Error ? err.message : String(err),
        });
        return [];
    }
}

// ─── Rolling Summaries ──────────────────────────────────────────────────

export interface RollingSummary {
    id?: number;
    chat_id: number;
    summary: string;
    first_message_id?: number;
    last_message_id?: number;
    created_at?: string;
}

export function saveSummary(entry: RollingSummary): void {
    try {
        const database = getDb();
        const stmt = database.prepare(`
            INSERT INTO summaries (chat_id, summary, first_message_id, last_message_id)
            VALUES (?, ?, ?, ?)
        `);
        stmt.run(entry.chat_id, entry.summary, entry.first_message_id ?? null, entry.last_message_id ?? null);
    } catch (err) {
        logger.error("Failed to save summary to SQLite", {
            error: err instanceof Error ? err.message : String(err),
        });
    }
}

export function getLatestSummary(chatId: number): RollingSummary | null {
    try {
        const database = getDb();
        const stmt = database.prepare(`
            SELECT * FROM summaries WHERE chat_id = ? ORDER BY id DESC LIMIT 1
        `);
        const row = stmt.get(chatId) as any;
        if (!row) return null;
        return {
            id: row.id,
            chat_id: row.chat_id,
            summary: row.summary,
            first_message_id: row.first_message_id,
            last_message_id: row.last_message_id,
            created_at: row.created_at,
        };
    } catch (err) {
        logger.error("Failed to get latest summary from SQLite", {
            error: err instanceof Error ? err.message : String(err),
        });
        return null;
    }
}
