/**
 * Social Monitor — Agent-Reach integration
 *
 * Scans Twitter/X, Reddit, and YouTube for brand mentions, competitor posts,
 * and industry shifts, then delivers a sentiment summary via Telegram.
 *
 * Backed by the Agent-Reach CLI tools (https://github.com/Panniantong/Agent-Reach):
 *   • bird       — Twitter/X  (pipx install twitter-cli)
 *   • rdt        — Reddit     (pip install rdt-cli && rdt login)
 *   • yt-dlp     — YouTube    (pip install yt-dlp)
 *
 * Configure via .env:
 *   SOCIAL_MONITOR_BRANDS       Comma-separated brand names to track
 *   SOCIAL_MONITOR_COMPETITORS  Comma-separated competitor names
 *   SOCIAL_MONITOR_TOPICS       Comma-separated industry topics
 *   SOCIAL_MONITOR_CHAT_ID      Telegram chat ID to deliver the daily report
 *   SOCIAL_MONITOR_HOUR         UTC hour to run the daily scan (default: 7, ~8am CET)
 */

import { exec } from "child_process";
import { promisify } from "util";
import { logger } from "../utils/logger.js";
import { chat } from "../llm/claude.js";
import type { ToolDefinition } from "./registry.js";

const execAsync = promisify(exec);

// ─── Configuration ───────────────────────────────────────────────────────────

export const socialMonitorConfig = {
    brands: (process.env.SOCIAL_MONITOR_BRANDS ?? "")
        .split(",").map(s => s.trim()).filter(Boolean),
    competitors: (process.env.SOCIAL_MONITOR_COMPETITORS ?? "")
        .split(",").map(s => s.trim()).filter(Boolean),
    topics: (process.env.SOCIAL_MONITOR_TOPICS ?? "")
        .split(",").map(s => s.trim()).filter(Boolean),
    chatId: parseInt(process.env.SOCIAL_MONITOR_CHAT_ID ?? "0", 10) || null,
    hour: parseInt(process.env.SOCIAL_MONITOR_HOUR ?? "7", 10) || 7, // 7 UTC = 8am CET
};

const CMD_TIMEOUT_MS = 30_000;
const MAX_RESULTS_PER_QUERY = 8;

// ─── Raw platform fetchers ────────────────────────────────────────────────────

async function runCmd(cmd: string): Promise<string> {
    try {
        const { stdout, stderr } = await execAsync(cmd, {
            timeout: CMD_TIMEOUT_MS,
            encoding: "utf8",
        });
        return (stdout || stderr || "").trim().slice(0, 8_000);
    } catch (err: any) {
        return `[Error: ${err.message?.split("\n")[0] ?? "unknown"}]`;
    }
}

/** Search Twitter/X via bird CLI (twitter-cli). Requires `bird` in PATH. */
async function twitterSearch(query: string): Promise<string> {
    const q = query.replace(/"/g, '\\"');
    return runCmd(`bird search "${q}" -n ${MAX_RESULTS_PER_QUERY} 2>/dev/null`);
}

/** Search Reddit via its public JSON API (no auth for basic searches). */
async function redditSearch(query: string): Promise<string> {
    const encoded = encodeURIComponent(query);
    const cmd =
        `curl -s --max-time 15 ` +
        `"https://www.reddit.com/search.json?q=${encoded}&limit=${MAX_RESULTS_PER_QUERY}&sort=new&t=day" ` +
        `-H "User-Agent: gravityclaw-social-monitor/1.0"`;
    const raw = await runCmd(cmd);
    if (raw.startsWith("[Error")) return raw;
    try {
        const parsed = JSON.parse(raw);
        const posts = parsed?.data?.children ?? [];
        if (posts.length === 0) return "(no results)";
        return posts
            .map((p: any) => {
                const d = p?.data ?? {};
                const score = d.score ?? 0;
                const comments = d.num_comments ?? 0;
                const sub = d.subreddit_name_prefixed ?? "";
                const title = d.title ?? "";
                const selftext = (d.selftext ?? "").slice(0, 200);
                return `• [${sub}] ${title} (↑${score} | ${comments} comments)${selftext ? `\n  ${selftext}` : ""}`;
            })
            .join("\n");
    } catch {
        return raw.slice(0, 2_000);
    }
}

/** Search YouTube via yt-dlp (no API key needed). Requires `yt-dlp` in PATH. */
async function youtubeSearch(query: string): Promise<string> {
    const q = query.replace(/"/g, '\\"');
    const raw = await runCmd(
        `yt-dlp --dump-json "ytsearch${MAX_RESULTS_PER_QUERY}:${q}" --no-playlist --quiet 2>/dev/null`
    );
    if (raw.startsWith("[Error") || !raw.trim()) return raw || "(no results)";
    try {
        return raw
            .split("\n")
            .filter(Boolean)
            .map(line => {
                const v = JSON.parse(line);
                const views = v.view_count ? `${(v.view_count / 1000).toFixed(0)}K views` : "";
                const likes = v.like_count ? `${(v.like_count / 1000).toFixed(0)}K likes` : "";
                const channel = v.channel ?? v.uploader ?? "";
                const date = v.upload_date
                    ? `${v.upload_date.slice(0, 4)}-${v.upload_date.slice(4, 6)}-${v.upload_date.slice(6, 8)}`
                    : "";
                const desc = (v.description ?? "").slice(0, 150);
                return `• [${channel}] ${v.title} (${views}${likes ? " | " + likes : ""} | ${date})\n  ${desc}`;
            })
            .join("\n");
    } catch {
        return raw.slice(0, 2_000);
    }
}

// ─── Sentiment summary ────────────────────────────────────────────────────────

async function generateSentimentSummary(
    scanData: Record<string, { twitter: string; reddit: string; youtube: string }>,
    chatId?: number
): Promise<string> {
    const sections = Object.entries(scanData)
        .map(([topic, data]) => {
            return [
                `### ${topic}`,
                `**Twitter:** ${data.twitter || "(no data)"}`,
                `**Reddit:** ${data.reddit || "(no data)"}`,
                `**YouTube:** ${data.youtube || "(no data)"}`,
            ].join("\n");
        })
        .join("\n\n");

    const prompt = `You are an intelligence analyst. Below is raw social media data collected across Twitter/X, Reddit, and YouTube.

Produce a *morning briefing* in this format:

**🌅 Morning Intelligence Brief — ${new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}**

For each tracked item (brand / competitor / topic), write:
- **Overall sentiment**: Positive / Neutral / Negative / Mixed — 1 sentence why
- **Top signal**: The single most notable post, trend, or video title
- **Action flag** (if any): Only if something needs attention (e.g. PR risk, viral opportunity)

Keep each entry to 3 lines max. Be concise, specific, and actionable.
Avoid repeating the raw data — synthesize it.
Format for Telegram (use *bold*, _italics_, no markdown tables).

---

RAW DATA:

${sections}`;

    try {
        const response = await chat({
            systemPrompt: "You are a concise social media intelligence analyst. Output clean, structured Telegram-formatted text.",
            messages: [{ role: "user", content: prompt }],
            tools: [],
            chatId: chatId ?? 0,
        });

        const text = response.content
            .filter((b: any) => b.type === "text")
            .map((b: any) => b.text)
            .join("\n")
            .trim();

        return text || "(No summary generated)";
    } catch (err) {
        logger.error("Social monitor: sentiment summary failed", {
            error: err instanceof Error ? err.message : String(err),
        });
        return "(Sentiment analysis unavailable — see raw data above)";
    }
}

// ─── Core scan ───────────────────────────────────────────────────────────────

export async function runMorningScan(
    chatId?: number
): Promise<{ summary: string; rawData: Record<string, { twitter: string; reddit: string; youtube: string }> }> {
    const { brands, competitors, topics } = socialMonitorConfig;
    const effectiveChatId = chatId ?? socialMonitorConfig.chatId ?? undefined;

    const allTerms = [
        ...brands.map(b => ({ label: `Brand: ${b}`, query: b })),
        ...competitors.map(c => ({ label: `Competitor: ${c}`, query: c })),
        ...topics.map(t => ({ label: `Topic: ${t}`, query: t })),
    ];

    if (allTerms.length === 0) {
        return {
            summary: "⚠️ No brands, competitors, or topics configured. Set SOCIAL_MONITOR_BRANDS, SOCIAL_MONITOR_COMPETITORS, and SOCIAL_MONITOR_TOPICS in your .env file.",
            rawData: {},
        };
    }

    logger.info("Social monitor: starting morning scan", {
        brands: brands.length,
        competitors: competitors.length,
        topics: topics.length,
    });

    const rawData: Record<string, { twitter: string; reddit: string; youtube: string }> = {};

    for (const { label, query } of allTerms) {
        logger.debug(`Social monitor: scanning "${query}"`);
        const [twitter, reddit, youtube] = await Promise.all([
            twitterSearch(query),
            redditSearch(query),
            youtubeSearch(query),
        ]);
        rawData[label] = { twitter, reddit, youtube };
    }

    logger.info("Social monitor: scan complete, generating summary");
    const summary = await generateSentimentSummary(rawData, effectiveChatId);

    return { summary, rawData };
}

// ─── Daily scheduler ─────────────────────────────────────────────────────────

/** Compute ms until the next occurrence of `hour:00` UTC. */
function msUntilNextUtcHour(hour: number): number {
    const now = new Date();
    const next = new Date(Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate(),
        hour, 0, 0, 0
    ));
    if (next.getTime() <= now.getTime()) {
        next.setUTCDate(next.getUTCDate() + 1);
    }
    return next.getTime() - now.getTime();
}

/**
 * Start the daily morning scan background timer.
 * Fires at `SOCIAL_MONITOR_HOUR` UTC (default 07:00 UTC = 08:00 CET).
 * The `onReport` callback receives the formatted summary to deliver.
 */
export function startMorningScanScheduler(
    onReport: (chatId: number, message: string) => void
): void {
    const { chatId, hour } = socialMonitorConfig;

    if (!chatId) {
        logger.warn(
            "Social monitor: SOCIAL_MONITOR_CHAT_ID not set — daily scan will not fire automatically. " +
            "Set it in .env or trigger scans manually via the social_scan tool."
        );
        return;
    }

    if (socialMonitorConfig.brands.length === 0 &&
        socialMonitorConfig.competitors.length === 0 &&
        socialMonitorConfig.topics.length === 0) {
        logger.warn("Social monitor: no terms configured — daily scan disabled. Set SOCIAL_MONITOR_BRANDS/COMPETITORS/TOPICS.");
        return;
    }

    const scheduleNext = () => {
        const delay = msUntilNextUtcHour(hour);
        const firesAt = new Date(Date.now() + delay).toISOString();
        logger.info(`Social monitor: next scan scheduled`, { firesAt });

        setTimeout(async () => {
            logger.info("Social monitor: running scheduled morning scan");
            try {
                const { summary } = await runMorningScan(chatId);
                onReport(chatId, summary);
            } catch (err) {
                logger.error("Social monitor: scheduled scan failed", {
                    error: err instanceof Error ? err.message : String(err),
                });
                onReport(chatId, `⚠️ Morning social scan failed: ${err instanceof Error ? err.message : String(err)}`);
            }
            // Schedule the next day
            scheduleNext();
        }, delay);
    };

    scheduleNext();
    logger.info("Social monitor: daily scan scheduler armed", {
        hour: `${hour}:00 UTC`,
        chatId,
        brands: socialMonitorConfig.brands,
        competitors: socialMonitorConfig.competitors,
        topics: socialMonitorConfig.topics,
    });
}

// ─── Tools ───────────────────────────────────────────────────────────────────

const socialScanTool: ToolDefinition = {
    name: "social_scan",
    description:
        "Run an on-demand social intelligence scan across Twitter/X, Reddit, and YouTube. " +
        "Searches for configured brands, competitors, and industry topics, then returns a " +
        "sentiment summary. Uses Agent-Reach CLI tools (bird, rdt, yt-dlp). " +
        "Call this when the user asks for a social media overview or brand sentiment check.",
    inputSchema: {
        type: "object",
        properties: {
            chat_id: { type: "number", description: "Telegram chat ID (auto-injected)" },
            extra_queries: {
                type: "array",
                items: { type: "string" },
                description: "Additional search terms beyond the configured ones (optional)",
            },
        },
        required: [],
    },
    async execute(input) {
        const chatId = (input.chat_id as number) || undefined;
        const extra = (input.extra_queries as string[]) || [];

        // Temporarily add extra queries
        const origBrands = socialMonitorConfig.brands.slice();
        if (extra.length > 0) {
            socialMonitorConfig.topics.push(...extra);
        }

        try {
            const { summary, rawData } = await runMorningScan(chatId);
            const termCount = Object.keys(rawData).length;
            return JSON.stringify({
                summary,
                terms_scanned: termCount,
                platforms: ["twitter", "reddit", "youtube"],
            });
        } finally {
            // Restore
            if (extra.length > 0) {
                for (const e of extra) {
                    const idx = socialMonitorConfig.topics.indexOf(e);
                    if (idx !== -1) socialMonitorConfig.topics.splice(idx, 1);
                }
            }
        }
    },
};

const socialSearchTwitterTool: ToolDefinition = {
    name: "social_search_twitter",
    description:
        "Search Twitter/X for a specific query using the bird CLI (from Agent-Reach). " +
        "Returns recent tweets matching the query. Requires twitter-cli installed and authenticated.",
    inputSchema: {
        type: "object",
        properties: {
            query: { type: "string", description: "Search query (keywords, hashtags, @handles)" },
            limit: { type: "number", description: "Max results (default 10, max 25)" },
        },
        required: ["query"],
    },
    async execute(input) {
        const query = input.query as string;
        const limit = Math.min((input.limit as number) || 10, 25);
        const q = query.replace(/"/g, '\\"');
        const result = await runCmd(`bird search "${q}" -n ${limit} 2>/dev/null`);
        return JSON.stringify({ query, results: result });
    },
};

const socialSearchRedditTool: ToolDefinition = {
    name: "social_search_reddit",
    description:
        "Search Reddit for posts matching a query. Uses the public Reddit JSON API. " +
        "Returns titles, scores, comment counts, and post previews from the past 24 hours.",
    inputSchema: {
        type: "object",
        properties: {
            query: { type: "string", description: "Search query" },
            subreddit: { type: "string", description: "Limit to a specific subreddit (optional, e.g. 'technology')" },
            time_filter: {
                type: "string",
                enum: ["hour", "day", "week", "month", "year", "all"],
                description: "Time filter (default: day)",
            },
            limit: { type: "number", description: "Max results (default 10, max 25)" },
        },
        required: ["query"],
    },
    async execute(input) {
        const query = input.query as string;
        const sub = input.subreddit as string | undefined;
        const timeFilter = (input.time_filter as string) || "day";
        const limit = Math.min((input.limit as number) || 10, 25);

        const encoded = encodeURIComponent(query);
        const base = sub ? `https://www.reddit.com/r/${sub}/search.json` : `https://www.reddit.com/search.json`;
        const url = `${base}?q=${encoded}&limit=${limit}&sort=new&t=${timeFilter}`;
        const cmd = `curl -s --max-time 15 "${url}" -H "User-Agent: gravityclaw-social-monitor/1.0"`;

        const raw = await runCmd(cmd);
        if (raw.startsWith("[Error")) return JSON.stringify({ error: raw, query });

        try {
            const parsed = JSON.parse(raw);
            const posts = (parsed?.data?.children ?? []).map((p: any) => {
                const d = p?.data ?? {};
                return {
                    title: d.title,
                    subreddit: d.subreddit_name_prefixed,
                    score: d.score,
                    comments: d.num_comments,
                    url: `https://reddit.com${d.permalink}`,
                    preview: (d.selftext ?? "").slice(0, 300),
                    created: new Date(d.created_utc * 1000).toISOString(),
                };
            });
            return JSON.stringify({ query, posts, count: posts.length });
        } catch {
            return JSON.stringify({ query, raw_output: raw.slice(0, 3_000) });
        }
    },
};

const socialSearchYouTubeTool: ToolDefinition = {
    name: "social_search_youtube",
    description:
        "Search YouTube for videos matching a query using yt-dlp (no API key needed). " +
        "Returns video titles, channels, view counts, upload dates, and descriptions.",
    inputSchema: {
        type: "object",
        properties: {
            query: { type: "string", description: "Search query" },
            limit: { type: "number", description: "Max results (default 5, max 15)" },
        },
        required: ["query"],
    },
    async execute(input) {
        const query = input.query as string;
        const limit = Math.min((input.limit as number) || 5, 15);
        const q = query.replace(/"/g, '\\"');
        const raw = await runCmd(
            `yt-dlp --dump-json "ytsearch${limit}:${q}" --no-playlist --quiet 2>/dev/null`
        );

        if (raw.startsWith("[Error") || !raw.trim()) {
            return JSON.stringify({ query, error: raw || "No results" });
        }

        try {
            const videos = raw
                .split("\n")
                .filter(Boolean)
                .map(line => {
                    const v = JSON.parse(line);
                    return {
                        title: v.title,
                        channel: v.channel ?? v.uploader,
                        views: v.view_count,
                        likes: v.like_count,
                        url: v.webpage_url ?? `https://youtube.com/watch?v=${v.id}`,
                        upload_date: v.upload_date
                            ? `${v.upload_date.slice(0, 4)}-${v.upload_date.slice(4, 6)}-${v.upload_date.slice(6, 8)}`
                            : null,
                        description: (v.description ?? "").slice(0, 300),
                        duration_seconds: v.duration,
                    };
                });
            return JSON.stringify({ query, videos, count: videos.length });
        } catch {
            return JSON.stringify({ query, raw_output: raw.slice(0, 3_000) });
        }
    },
};

const socialMonitorStatusTool: ToolDefinition = {
    name: "social_monitor_status",
    description:
        "Show the current social monitor configuration: tracked brands, competitors, topics, " +
        "daily scan schedule, and whether the Agent-Reach CLI tools are installed.",
    inputSchema: { type: "object", properties: {}, required: [] },
    async execute() {
        // Check which CLIs are available
        const [birdCheck, rdtCheck, ytdlpCheck] = await Promise.all([
            runCmd("which bird 2>/dev/null || echo NOT_FOUND"),
            runCmd("which rdt 2>/dev/null || echo NOT_FOUND"),
            runCmd("which yt-dlp 2>/dev/null || echo NOT_FOUND"),
        ]);

        return JSON.stringify({
            config: {
                brands: socialMonitorConfig.brands,
                competitors: socialMonitorConfig.competitors,
                topics: socialMonitorConfig.topics,
                chat_id: socialMonitorConfig.chatId,
                daily_scan_utc_hour: socialMonitorConfig.hour,
            },
            cli_status: {
                bird_twitter: birdCheck.includes("NOT_FOUND") ? "NOT INSTALLED — run: pipx install twitter-cli" : `✓ ${birdCheck.trim()}`,
                rdt_reddit: rdtCheck.includes("NOT_FOUND") ? "NOT INSTALLED — run: pip install rdt-cli && rdt login" : `✓ ${rdtCheck.trim()}`,
                yt_dlp_youtube: ytdlpCheck.includes("NOT_FOUND") ? "NOT INSTALLED — run: pip install yt-dlp" : `✓ ${ytdlpCheck.trim()}`,
            },
            setup_instructions: "To install Agent-Reach CLI tools, run the shell tool with: pip install agent-reach && agent-reach install",
        });
    },
};

export const socialMonitorTools: ToolDefinition[] = [
    socialScanTool,
    socialSearchTwitterTool,
    socialSearchRedditTool,
    socialSearchYouTubeTool,
    socialMonitorStatusTool,
];
