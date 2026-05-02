import { config } from "./config.js";
import { logger } from "./utils/logger.js";
import { createBot } from "./bot.js";
import { ToolRegistry } from "./tools/registry.js";
import { getCurrentTimeTool } from "./tools/get-current-time.js";
import { githubTools } from "./tools/github.js";
import { vercelTools } from "./tools/vercel.js";
import { shellTools } from "./tools/shell.js";
import { fileTools } from "./tools/files.js";
import { browserTools } from "./tools/browser.js";
import { webSearchTools } from "./tools/web-search.js";
import { schedulerTools, loadPersistedTasks } from "./tools/scheduler.js";
import { webhookTools } from "./tools/webhooks.js";
import { mcpBridgeTools, initMCPBridge } from "./tools/mcp-bridge.js";
import { skillsTools, loadSkills } from "./tools/skills.js";
import { databaseTools } from "./tools/database.js";
import { memoryTools } from "./tools/memory.js";
import { n8nTools } from "./tools/n8n.js";
import { leadsTools } from "./tools/leads.js";
import { auditorTools } from "./tools/auditor.js";
import { sheetsTools } from "./tools/sheets.js";
import { outreachTools } from "./tools/outreach.js";
import { opsManagerTools } from "./tools/ops-manager.js";
import { agentStatusTool } from "./agent/loop.js";
import { createSwarmTools } from "./agent/swarms.js";
import { sessionTools } from "./agent/sessions.js";
import { meshTools } from "./agent/mesh.js";
import { pluginTools } from "./agent/plugins.js";
import { initMarkdownStore } from "./memory/markdown-store.js";
import { initOllama } from "./llm/ollama.js";
import { socialMonitorTools, startMorningScanScheduler } from "./tools/social-monitor.js";

// ─── Banner ─────────────────────────────────────────────────────────
console.log(`
  ╔═══════════════════════════════════╗
  ║     🪐  G R A V I T Y  C L A W   ║
  ║       Personal AI Agent v0.1      ║
  ╚═══════════════════════════════════╝
`);

// ─── Initialize stores, providers, skills ───────────────────────────
initMarkdownStore();
initOllama().catch(() => { });
loadSkills();
initMCPBridge().catch(() => { });
// NOTE: loadPersistedTasks() is called AFTER createBot() so that the
// onTaskTrigger callback is already registered before any overdue task fires.

// ─── Register tools ─────────────────────────────────────────────────
const toolRegistry = new ToolRegistry();
toolRegistry.register(getCurrentTimeTool);
for (const tool of githubTools) toolRegistry.register(tool);
for (const tool of vercelTools) toolRegistry.register(tool);
for (const tool of shellTools) toolRegistry.register(tool);
for (const tool of fileTools) toolRegistry.register(tool);
for (const tool of browserTools) toolRegistry.register(tool);
for (const tool of webSearchTools) toolRegistry.register(tool);
for (const tool of schedulerTools) toolRegistry.register(tool);
for (const tool of webhookTools) toolRegistry.register(tool);
for (const tool of mcpBridgeTools) toolRegistry.register(tool);
for (const tool of skillsTools) toolRegistry.register(tool);
for (const tool of databaseTools) toolRegistry.register(tool);
for (const tool of memoryTools) toolRegistry.register(tool);
for (const tool of n8nTools) toolRegistry.register(tool);
// ─── 🇩🇰 Operations Manager ──────────────────────────────────────────
for (const tool of leadsTools) toolRegistry.register(tool);
for (const tool of auditorTools) toolRegistry.register(tool);
for (const tool of sheetsTools) toolRegistry.register(tool);
for (const tool of outreachTools) toolRegistry.register(tool);
for (const tool of opsManagerTools) toolRegistry.register(tool);

// ─── Agent Architecture Tools ────────────────────────────────────────
toolRegistry.register(agentStatusTool);
for (const tool of createSwarmTools(toolRegistry)) toolRegistry.register(tool);
for (const tool of sessionTools) toolRegistry.register(tool);
for (const tool of meshTools) toolRegistry.register(tool);
for (const tool of pluginTools) toolRegistry.register(tool);

// ─── Social Monitor (Agent-Reach) ────────────────────────────────────
for (const tool of socialMonitorTools) toolRegistry.register(tool);

// ─── Start bot ──────────────────────────────────────────────────────
const bot = createBot(toolRegistry);

// Load persisted tasks NOW — after createBot() has registered the
// onTaskTrigger handler, so overdue reminders don't fire into a null callback.
loadPersistedTasks().catch((err) => {
    logger.error("Failed to load persisted tasks", {
        error: err instanceof Error ? err.message : String(err),
    });
});

// ─── Social Monitor — daily 8 am scan ───────────────────────────────
// Fires at SOCIAL_MONITOR_HOUR UTC (default 07:00 = 08:00 CET) every day.
// Sends the sentiment report to SOCIAL_MONITOR_CHAT_ID via Telegram.
startMorningScanScheduler(async (chatId: number, message: string) => {
    try {
        // Split long reports into Telegram-safe chunks
        const MAX = 4000;
        if (message.length <= MAX) {
            await bot.api.sendMessage(chatId, message, { parse_mode: "Markdown" })
                .catch(() => bot.api.sendMessage(chatId, message));
        } else {
            let remaining = message;
            while (remaining.length > 0) {
                let cut = remaining.lastIndexOf("\n", MAX);
                if (cut < MAX * 0.5) cut = MAX;
                const chunk = remaining.slice(0, cut);
                remaining = remaining.slice(cut).trimStart();
                await bot.api.sendMessage(chatId, chunk, { parse_mode: "Markdown" })
                    .catch(() => bot.api.sendMessage(chatId, chunk));
            }
        }
    } catch (err) {
        logger.error("Social monitor: failed to deliver report", {
            chatId,
            error: err instanceof Error ? err.message : String(err),
        });
    }
});

logger.info("Starting Skala Claw", {
    model: config.LLM_MODEL,
    maxIterations: config.MAX_AGENT_ITERATIONS,
    allowedUsers: config.ALLOWED_USER_IDS.size,
});

bot.start({
    onStart: () => {
        logger.info("✅ Bot connected to Telegram — listening for messages");
    },
});

// ─── Graceful shutdown ──────────────────────────────────────────────
function shutdown(signal: string): void {
    logger.info(`Received ${signal} — shutting down gracefully`);
    bot.stop();
    process.exit(0);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

process.on("unhandledRejection", (err) => {
    logger.error("Unhandled promise rejection", {
        error: err instanceof Error ? err.message : String(err),
    });
});
