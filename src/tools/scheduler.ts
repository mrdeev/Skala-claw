import { logger } from "../utils/logger.js";
import { getDb } from "../memory/sqlite.js";
import type { ToolDefinition } from "./registry.js";

// ─── Types ──────────────────────────────────────────────────────────

interface ScheduledTask {
    id: string;
    chatId: number;
    description: string;
    message: string;
    type: "once" | "recurring";
    schedule: string | null;        // cron/interval expression for recurring
    remindAt: Date | null;          // for one-time tasks
    intervalMs: number | null;      // for recurring tasks
    timerId: ReturnType<typeof setTimeout> | null;
    createdAt: Date;
    runs: number;
    paused: boolean;
}

// ─── State ──────────────────────────────────────────────────────────

const tasks = new Map<string, ScheduledTask>();
let taskCounter = 0;
let onTaskTrigger: ((chatId: number, message: string) => void) | null = null;

/** Register a callback for when a scheduled task fires */
export function setTaskTriggerHandler(handler: (chatId: number, message: string) => void): void {
    onTaskTrigger = handler;
}

// ─── SQLite persistence ─────────────────────────────────────────────
// Uses the existing better-sqlite3 database (skala-claw.db).
// Sync operations — no network, never fails on startup.

function initSchedulerTable(): void {
    try {
        getDb().exec(`
            CREATE TABLE IF NOT EXISTS scheduled_tasks (
                id TEXT PRIMARY KEY,
                chat_id INTEGER NOT NULL,
                description TEXT NOT NULL,
                message TEXT NOT NULL,
                type TEXT NOT NULL,
                schedule TEXT,
                remind_at TEXT,
                interval_ms INTEGER,
                created_at TEXT NOT NULL,
                fired INTEGER NOT NULL DEFAULT 0
            );
        `);
    } catch (err) {
        logger.error("Scheduler: failed to init SQLite table", { error: err instanceof Error ? err.message : String(err) });
    }
}

function persistTask(task: ScheduledTask): void {
    try {
        getDb().prepare(`
            INSERT OR REPLACE INTO scheduled_tasks
                (id, chat_id, description, message, type, schedule, remind_at, interval_ms, created_at, fired)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
        `).run(
            task.id,
            task.chatId,
            task.description,
            task.message,
            task.type,
            task.schedule ?? null,
            task.remindAt?.toISOString() ?? null,
            task.intervalMs ?? null,
            task.createdAt.toISOString(),
        );
    } catch (err) {
        logger.error("Scheduler: persist error", { id: task.id, error: err instanceof Error ? err.message : String(err) });
    }
}

function markTaskFired(id: string): void {
    try {
        getDb().prepare(`UPDATE scheduled_tasks SET fired = 1 WHERE id = ?`).run(id);
    } catch (err) {
        logger.error("Scheduler: mark fired error", { error: err instanceof Error ? err.message : String(err) });
    }
}

function deletePersistedTask(id: string): void {
    try {
        getDb().prepare(`DELETE FROM scheduled_tasks WHERE id = ?`).run(id);
    } catch (err) {
        logger.error("Scheduler: delete error", { error: err instanceof Error ? err.message : String(err) });
    }
}

/** Load pending tasks from SQLite on startup */
export async function loadPersistedTasks(): Promise<void> {
    try {
        initSchedulerTable();

        const rows = getDb()
            .prepare(`SELECT * FROM scheduled_tasks WHERE fired = 0`)
            .all() as Array<Record<string, unknown>>;

        if (!rows || rows.length === 0) {
            logger.info("Scheduler: no persisted tasks to restore");
            return;
        }

        for (const row of rows) {
            const task: ScheduledTask = {
                id: row.id as string,
                chatId: row.chat_id as number,
                description: row.description as string,
                message: row.message as string,
                type: row.type as "once" | "recurring",
                schedule: (row.schedule as string | null) ?? null,
                remindAt: row.remind_at ? new Date(row.remind_at as string) : null,
                intervalMs: row.interval_ms ? Number(row.interval_ms) : null,
                timerId: null,
                createdAt: new Date(row.created_at as string),
                runs: 0,
                paused: false,
            };

            // Update task counter to avoid ID collisions
            const num = parseInt(task.id.replace("task_", ""), 10);
            if (!isNaN(num) && num >= taskCounter) taskCounter = num + 1;

            tasks.set(task.id, task);

            if (task.type === "once" && task.remindAt) {
                armOnceTask(task);
            } else if (task.type === "recurring" && task.intervalMs) {
                armRecurringTask(task);
            }
        }

        logger.info("Scheduler: restored persisted tasks", { count: rows.length });
    } catch (err) {
        logger.error("Scheduler: load error", { error: err instanceof Error ? err.message : String(err) });
    }
}

// ─── Timer arming ───────────────────────────────────────────────────

// Node.js setTimeout uses a 32-bit integer for the delay, so any delay
// larger than 2^31 - 1 ms (~24.8 days) wraps to 1 ms and fires immediately.
// We cap each arm at 20 days and re-arm recursively until the real time arrives.
const MAX_SETTIMEOUT_MS = 20 * 24 * 60 * 60 * 1000; // 20 days

function armOnceTask(task: ScheduledTask): void {
    if (task.timerId) clearTimeout(task.timerId);

    const delayMs = task.remindAt!.getTime() - Date.now();

    if (delayMs <= 0) {
        // Already past — fire immediately
        logger.info("Scheduler: task overdue, firing immediately", { id: task.id });
        fireTask(task);
        return;
    }

    // If the delay exceeds Node's safe setTimeout maximum, schedule an
    // intermediate wake-up and re-arm from there instead of overflowing.
    const armMs = Math.min(delayMs, MAX_SETTIMEOUT_MS);

    task.timerId = setTimeout(() => {
        const remaining = task.remindAt!.getTime() - Date.now();
        if (remaining <= 0) {
            fireTask(task);
        } else {
            // Still in the future — re-arm for the remaining duration
            armOnceTask(task);
        }
    }, armMs);

    logger.debug("Scheduler: armed one-time task", {
        id: task.id,
        firesIn: `${Math.round(delayMs / 1000)}s`,
        at: task.remindAt!.toISOString(),
    });
}

function armRecurringTask(task: ScheduledTask): void {
    if (task.timerId) clearInterval(task.timerId as ReturnType<typeof setInterval>);

    task.timerId = setInterval(() => {
        if (task.paused) return;
        task.runs++;
        logger.info("Scheduler: recurring task triggered", { id: task.id, runs: task.runs });
        if (onTaskTrigger) {
            onTaskTrigger(task.chatId, `[Scheduled: "${task.description}"] ${task.message}`);
        }
    }, task.intervalMs!) as unknown as ReturnType<typeof setTimeout>;
}

function fireTask(task: ScheduledTask): void {
    task.runs++;
    logger.info("Scheduler: reminder fired", { id: task.id, description: task.description });

    if (onTaskTrigger) {
        onTaskTrigger(task.chatId, `⏰ Reminder: ${task.message}`);
    }

    // Clean up one-time tasks
    if (task.type === "once") {
        tasks.delete(task.id);
        markTaskFired(task.id);
    }
}

// ─── Cron parsing (simple subset) ───────────────────────────────────

function parseInterval(expression: string): number | null {
    const expr = expression.trim().toLowerCase();

    // Natural language: "every 5 minutes", "every 1 hour"
    const nlMatch = expr.match(/every\s+(\d+)\s*(second|minute|hour|day)s?/i);
    if (nlMatch) {
        const value = parseInt(nlMatch[1], 10);
        const unit = nlMatch[2];
        switch (unit) {
            case "second": return value * 1000;
            case "minute": return value * 60 * 1000;
            case "hour": return value * 60 * 60 * 1000;
            case "day": return value * 24 * 60 * 60 * 1000;
        }
    }

    // Simple cron-like: "*/5 * * * *"
    const cronParts = expr.split(/\s+/);
    if (cronParts.length === 5) {
        const minutes = cronParts[0];
        if (minutes.startsWith("*/")) {
            const interval = parseInt(minutes.slice(2), 10);
            if (!isNaN(interval)) return interval * 60 * 1000;
        }
        if (minutes === "0") return 60 * 60 * 1000;
    }

    // Direct milliseconds
    const ms = parseInt(expr, 10);
    if (!isNaN(ms) && ms >= 10000) return ms;

    return null;
}

// ─── Tools ──────────────────────────────────────────────────────────

const scheduleReminderTool: ToolDefinition = {
    name: "schedule_reminder",
    description:
        'Schedule a one-time reminder at a specific date/time. The reminder will be sent as a Telegram message. ' +
        'Use get_current_time first to know the current time, then provide remind_at as an ISO 8601 datetime string. ' +
        'Example: to remind at noon tomorrow, use "2026-03-04T12:00:00+01:00". ' +
        'Reminders persist across bot restarts.',
    inputSchema: {
        type: "object",
        properties: {
            chat_id: { type: "number", description: "Chat ID to send the reminder to" },
            remind_at: {
                type: "string",
                description: 'ISO 8601 datetime for when to send the reminder (e.g. "2026-03-04T12:00:00+01:00")',
            },
            message: { type: "string", description: "The reminder message to send" },
            description: { type: "string", description: "Short description of what this reminder is for" },
        },
        required: ["chat_id", "remind_at", "message", "description"],
    },
    async execute(input) {
        const chatId = input.chat_id as number;
        const remindAtStr = input.remind_at as string;
        const message = input.message as string;
        const description = input.description as string;

        const remindAt = new Date(remindAtStr);
        if (isNaN(remindAt.getTime())) {
            return JSON.stringify({ error: `Invalid date: "${remindAtStr}". Use ISO 8601 format.` });
        }

        taskCounter++;
        const id = `task_${taskCounter}`;

        const task: ScheduledTask = {
            id,
            chatId,
            description,
            message,
            type: "once",
            schedule: null,
            remindAt,
            intervalMs: null,
            timerId: null,
            createdAt: new Date(),
            runs: 0,
            paused: false,
        };

        tasks.set(id, task);
        armOnceTask(task);
        await persistTask(task);

        const delayMs = remindAt.getTime() - Date.now();
        const delayMin = Math.max(0, Math.round(delayMs / 60000));

        logger.info("Scheduler: reminder created", { id, description, remindAt: remindAt.toISOString() });

        return JSON.stringify({
            id,
            description,
            remind_at: remindAt.toISOString(),
            fires_in_minutes: delayMin,
            status: delayMs <= 0 ? "fired_immediately" : "scheduled",
        });
    },
};

const scheduleTaskTool: ToolDefinition = {
    name: "schedule_task",
    description:
        'Schedule a recurring task. Supports cron expressions (e.g. "*/5 * * * *") or natural language (e.g. "every 30 minutes"). ' +
        'Minimum interval: 10 seconds. Tasks persist across bot restarts.',
    inputSchema: {
        type: "object",
        properties: {
            chat_id: { type: "number", description: "Chat ID to send to" },
            schedule: { type: "string", description: 'Cron expression or natural language (e.g. "every 5 minutes")' },
            description: { type: "string", description: "Human-readable description of the task" },
            message: { type: "string", description: "Message to send when the task triggers" },
        },
        required: ["chat_id", "schedule", "description", "message"],
    },
    async execute(input) {
        const chatId = input.chat_id as number;
        const schedule = input.schedule as string;
        const description = input.description as string;
        const message = input.message as string;

        const intervalMs = parseInterval(schedule);
        if (!intervalMs || intervalMs < 10000) {
            return JSON.stringify({
                error: `Invalid or too-short schedule: "${schedule}". Minimum interval is 10 seconds.`,
            });
        }

        taskCounter++;
        const id = `task_${taskCounter}`;

        const task: ScheduledTask = {
            id,
            chatId,
            description,
            message,
            type: "recurring",
            schedule,
            remindAt: null,
            intervalMs,
            timerId: null,
            createdAt: new Date(),
            runs: 0,
            paused: false,
        };

        tasks.set(id, task);
        armRecurringTask(task);
        await persistTask(task);

        logger.info("Scheduler: recurring task created", { id, description, intervalMs });

        return JSON.stringify({
            id,
            description,
            schedule,
            interval_ms: intervalMs,
            status: "running",
        });
    },
};

const listScheduledTasksTool: ToolDefinition = {
    name: "list_scheduled_tasks",
    description: "List all scheduled tasks and reminders with their status.",
    inputSchema: {
        type: "object",
        properties: {},
        required: [],
    },
    async execute() {
        const taskList = Array.from(tasks.values()).map((t) => ({
            id: t.id,
            type: t.type,
            description: t.description,
            message: t.message,
            schedule: t.schedule,
            remind_at: t.remindAt?.toISOString() ?? null,
            paused: t.paused,
            runs: t.runs,
            created_at: t.createdAt.toISOString(),
        }));

        return JSON.stringify({ tasks: taskList, count: taskList.length });
    },
};

const cancelScheduledTaskTool: ToolDefinition = {
    name: "cancel_scheduled_task",
    description: "Cancel a scheduled task or reminder by ID. Use 'pause' action to temporarily stop a recurring task.",
    inputSchema: {
        type: "object",
        properties: {
            id: { type: "string", description: "Task ID to cancel" },
            action: {
                type: "string",
                description: "'cancel' (default) to remove, 'pause' to pause, 'resume' to resume",
            },
        },
        required: ["id"],
    },
    async execute(input) {
        const id = input.id as string;
        const action = (input.action as string) || "cancel";
        const task = tasks.get(id);

        if (!task) {
            return JSON.stringify({ error: `Task not found: ${id}` });
        }

        if (action === "pause") {
            task.paused = true;
            return JSON.stringify({ id, status: "paused" });
        }

        if (action === "resume") {
            task.paused = false;
            return JSON.stringify({ id, status: "resumed" });
        }

        // Cancel
        if (task.timerId) {
            if (task.type === "once") {
                clearTimeout(task.timerId);
            } else {
                clearInterval(task.timerId as unknown as ReturnType<typeof setInterval>);
            }
        }
        tasks.delete(id);
        await deletePersistedTask(id);
        logger.info("Scheduler: task cancelled", { id });

        return JSON.stringify({ id, status: "cancelled" });
    },
};

export const schedulerTools: ToolDefinition[] = [
    scheduleReminderTool,
    scheduleTaskTool,
    listScheduledTasksTool,
    cancelScheduledTaskTool,
];
