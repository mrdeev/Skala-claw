import { logger } from "../utils/logger.js";
import type { ToolDefinition } from "./registry.js";

// ─── Website Auditor — 0-100 Lead Scoring Model ───────────────────────────────
//
// Scoring rubric (max 100 points — higher = worse website = better prospect):
//   Outdated Design         0-20
//   No Mobile Responsive    0-20
//   Missing Booking/CTA     0-15
//   Slow Load/Heavy Page    0-15
//   No SSL (HTTP only)      0-10  ← deterministic
//   Poor SEO Basics         0-10
//   No Social Links         0-5   ← deterministic
//   Broken Links/Errors     0-5
//
// Priority tiers: 0-30 = low, 31-50 = medium, 51-70 = high, 71-100 = very high

const FIRECRAWL_API_KEY = process.env.FIRECRAWL_API_KEY ?? "";
const FIRECRAWL_URL = "https://api.firecrawl.dev/v1/scrape";

const LLM_API_KEY   = process.env.LLM_API_KEY   ?? "";
const LLM_BASE_URL  = process.env.LLM_BASE_URL  ?? "https://integrate.api.nvidia.com/v1";
const LLM_MODEL     = process.env.LLM_MODEL     ?? "meta/llama-3.3-70b-instruct";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ScoreBreakdown {
    outdated_design:      number;   // 0-20
    no_mobile:            number;   // 0-20
    missing_cta:          number;   // 0-15
    slow_heavy:           number;   // 0-15
    no_ssl:               number;   // 0-10
    poor_seo:             number;   // 0-10
    no_social:            number;   // 0-5
    broken_links:         number;   // 0-5
    total:                number;   // 0-100
}

export interface AuditResult {
    url:                  string;
    status:               "ok" | "dead" | "error";
    score:                number;          // 0-100
    score_breakdown:      ScoreBreakdown;
    top_weaknesses:       string;          // e.g. "No mobile, no booking, HTTP only"
    summary_danish:       string;          // short Danish pitch sentence
    raw_markdown_length?: number;
    error?:               string;
}

// ─── Deterministic pre-checks (no LLM needed) ────────────────────────────────

function checkNoSsl(url: string): number {
    return url.startsWith("http://") ? 10 : 0;
}

function checkNoSocial(markdown: string): number {
    const lower = markdown.toLowerCase();
    const hasSocial = ["facebook", "instagram", "linkedin", "twitter", "tiktok", "youtube"].some(
        (s) => lower.includes(s)
    );
    return hasSocial ? 0 : 5;
}

function checkNoMobile(markdown: string): number {
    // Firecrawl returns HTML hints in markdown; check for viewport meta
    const lower = markdown.toLowerCase();
    return lower.includes("viewport") ? 0 : 15; // can't be certain without full HTML, penalise moderately
}

// ─── Firecrawl scrape ─────────────────────────────────────────────────────────

async function scrapeWithFirecrawl(url: string): Promise<string | null> {
    if (!FIRECRAWL_API_KEY) throw new Error("FIRECRAWL_API_KEY is not set");

    const response = await fetch(FIRECRAWL_URL, {
        method: "POST",
        headers: {
            Authorization: `Bearer ${FIRECRAWL_API_KEY}`,
            "Content-Type": "application/json",
        },
        body: JSON.stringify({ url, formats: ["markdown"], onlyMainContent: true }),
    });

    if (!response.ok) throw new Error(`Firecrawl ${response.status}: ${await response.text()}`);

    const data = await response.json() as { success: boolean; data?: { markdown?: string }; error?: string };
    if (!data.success || !data.data?.markdown) throw new Error(data.error ?? "Empty content");
    return data.data.markdown;
}

// ─── LLM scoring (subjective factors only) ────────────────────────────────────

interface LlmScoreResult {
    outdated_design: number;    // 0-20
    missing_cta:     number;    // 0-15
    slow_heavy:      number;    // 0-15
    poor_seo:        number;    // 0-10
    broken_links:    number;    // 0-5
    summary_danish:  string;
}

async function scoreWithLLM(url: string, markdown: string, deterministicFlags: string): Promise<LlmScoreResult> {
    const snippet = markdown.slice(0, 5500);

    const systemPrompt = `You are a web design auditor for a Danish web agency. 
Score websites based ONLY on what you can see in the scraped content.
You MUST respond with ONLY valid JSON — no markdown, no explanation.`;

    const userPrompt = `Audit this website: ${url}

Pre-checked factors (already scored):
${deterministicFlags}

Score these REMAINING factors based on the scraped content below:

FACTOR SCORING RULES:
- outdated_design (0-20): Old templates, no modern CSS, dated visuals, no hero section, looks pre-2015. Full 20 = extremely outdated.
- missing_cta (0-15): No clear booking button, contact form, or call-to-action above the fold. Full 15 = zero CTAs found.
- slow_heavy (0-15): Many large unoptimized images mentioned, bloated scripts, no lazy loading signals. Full 15 = very heavy page.
- poor_seo (0-10): Missing meta descriptions in content, no structured headings (h1/h2), bad title tags. Full 10 = zero SEO basics.
- broken_links (0-5): 404 errors, dead links in content, error pages. Full 5 = multiple broken links found.

SCRAPED CONTENT:
\`\`\`
${snippet}
\`\`\`

Respond with ONLY this JSON (no other text):
{
  "outdated_design": <0-20>,
  "missing_cta": <0-15>,
  "slow_heavy": <0-15>,
  "poor_seo": <0-10>,
  "broken_links": <0-5>,
  "summary_danish": "<one sentence in Danish naming the top 2-3 problems, e.g: Siden mangler mobiloptimering, booking-knap og er visuelt forældet.>"
}`;

    const response = await fetch(`${LLM_BASE_URL}/chat/completions`, {
        method: "POST",
        headers: {
            Authorization: `Bearer ${LLM_API_KEY}`,
            "Content-Type": "application/json",
        },
        body: JSON.stringify({
            model: LLM_MODEL,
            messages: [
                { role: "system", content: systemPrompt },
                { role: "user", content: userPrompt },
            ],
            temperature: 0.2,
            max_tokens: 400,
        }),
    });

    if (!response.ok) throw new Error(`LLM ${response.status}`);

    const completion = await response.json() as { choices: Array<{ message: { content: string } }> };
    const raw = completion.choices[0]?.message?.content ?? "{}";
    const cleaned = raw.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();

    try {
        const parsed = JSON.parse(cleaned) as Partial<LlmScoreResult>;
        return {
            outdated_design: clamp(parsed.outdated_design ?? 10, 0, 20),
            missing_cta:     clamp(parsed.missing_cta     ?? 8,  0, 15),
            slow_heavy:      clamp(parsed.slow_heavy      ?? 5,  0, 15),
            poor_seo:        clamp(parsed.poor_seo        ?? 5,  0, 10),
            broken_links:    clamp(parsed.broken_links    ?? 0,  0, 5),
            summary_danish:  parsed.summary_danish ?? "Hjemmesiden har flere forbedringsområder.",
        };
    } catch {
        return {
            outdated_design: 10, missing_cta: 8, slow_heavy: 5,
            poor_seo: 5, broken_links: 0,
            summary_danish: "Analysen stødte på en teknisk fejl.",
        };
    }
}

function clamp(n: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, Math.round(n)));
}

// ─── Build human-readable weakness list ───────────────────────────────────────

function buildTopWeaknesses(breakdown: ScoreBreakdown): string {
    const factors: [number, string][] = [
        [breakdown.outdated_design, "Outdated design"],
        [breakdown.no_mobile,       "No mobile responsiveness"],
        [breakdown.missing_cta,     "Missing booking/CTA"],
        [breakdown.slow_heavy,      "Slow/heavy page"],
        [breakdown.no_ssl,          "HTTP only (no SSL)"],
        [breakdown.poor_seo,        "Poor SEO basics"],
        [breakdown.no_social,       "No social links"],
        [breakdown.broken_links,    "Broken links/errors"],
    ];
    // Return top 3 worst factors (non-zero only)
    return factors
        .filter(([pts]) => pts > 0)
        .sort(([a], [b]) => b - a)
        .slice(0, 3)
        .map(([, label]) => label)
        .join(", ") || "No major issues detected";
}

// ─── Tool: audit_website ──────────────────────────────────────────────────────

const auditWebsiteTool: ToolDefinition = {
    name: "audit_website",
    description:
        "Scrape a business website and score it 0-100 using a structured lead scoring model. " +
        "Higher score = worse website = better sales prospect. " +
        "Factors: Outdated Design (0-20), No Mobile (0-20), Missing CTA (0-15), Slow Page (0-15), " +
        "No SSL (0-10), Poor SEO (0-10), No Social Links (0-5), Broken Links (0-5). " +
        "Returns score, per-factor breakdown, top weaknesses summary, and a Danish pitch sentence. " +
        "Thresholds: 0-30=low, 31-50=medium, 51-70=high, 71-100=very high priority.",
    inputSchema: {
        type: "object",
        properties: {
            url: {
                type: "string",
                description: "Full URL of the website to audit (e.g. https://www.example.dk)",
            },
        },
        required: ["url"],
    },
    async execute(input) {
        const url = input.url as string;
        const normalizedUrl = url.startsWith("http") ? url : `https://${url}`;

        logger.info("Auditing website", { url: normalizedUrl });

        // ── Dead site: no website provided ───────────────────────────
        if (!url || url.trim() === "") {
            return JSON.stringify({
                url: "", status: "dead", score: 0,
                score_breakdown: { outdated_design: 0, no_mobile: 0, missing_cta: 0, slow_heavy: 0, no_ssl: 0, poor_seo: 0, no_social: 0, broken_links: 0, total: 0 },
                top_weaknesses: "No website found in CVR registry",
                summary_danish: "Virksomheden har ingen hjemmeside registreret.",
            } satisfies AuditResult);
        }

        // ── Deterministic SSL check (instant) ────────────────────────
        const sslScore = checkNoSsl(normalizedUrl);

        try {
            const markdown = await scrapeWithFirecrawl(normalizedUrl);

            if (!markdown || markdown.length < 50) {
                // Dead/empty site — max penalty on most factors
                const breakdown: ScoreBreakdown = {
                    outdated_design: 20, no_mobile: 20, missing_cta: 15,
                    slow_heavy: 0, no_ssl: sslScore, poor_seo: 10,
                    no_social: 5, broken_links: 5, total: 0,
                };
                breakdown.total = Object.values(breakdown).reduce((a, b) => a + b, 0) - breakdown.total;
                return JSON.stringify({
                    url: normalizedUrl, status: "dead",
                    score: breakdown.total, score_breakdown: breakdown,
                    top_weaknesses: "Site unreachable or empty",
                    summary_danish: "Hjemmesiden er utilgængelig eller har intet indhold.",
                    raw_markdown_length: markdown?.length ?? 0,
                } satisfies AuditResult);
            }

            // ── Deterministic checks on scraped content ───────────────
            const socialScore  = checkNoSocial(markdown);
            const mobileScore  = checkNoMobile(markdown);

            // Build context string for LLM
            const deterministicFlags = [
                sslScore  > 0 ? `- No SSL detected (URL is HTTP): ${sslScore}/10 points assigned` : "- SSL: OK (HTTPS)",
                socialScore > 0 ? `- No social media links found: ${socialScore}/5 points assigned` : "- Social links: found",
                mobileScore > 0 ? `- No viewport meta / mobile signals: ${mobileScore}/20 points partially assigned` : "- Mobile signals: found",
            ].join("\n");

            // ── LLM scores remaining factors ──────────────────────────
            const llm = await scoreWithLLM(normalizedUrl, markdown, deterministicFlags);

            const breakdown: ScoreBreakdown = {
                outdated_design: llm.outdated_design,
                no_mobile:       mobileScore,
                missing_cta:     llm.missing_cta,
                slow_heavy:      llm.slow_heavy,
                no_ssl:          sslScore,
                poor_seo:        llm.poor_seo,
                no_social:       socialScore,
                broken_links:    llm.broken_links,
                total:           0,
            };
            breakdown.total = clamp(
                breakdown.outdated_design + breakdown.no_mobile + breakdown.missing_cta +
                breakdown.slow_heavy + breakdown.no_ssl + breakdown.poor_seo +
                breakdown.no_social + breakdown.broken_links,
                0, 100
            );

            const result: AuditResult = {
                url:                 normalizedUrl,
                status:              "ok",
                score:               breakdown.total,
                score_breakdown:     breakdown,
                top_weaknesses:      buildTopWeaknesses(breakdown),
                summary_danish:      llm.summary_danish,
                raw_markdown_length: markdown.length,
            };

            logger.info("Audit complete", { url: normalizedUrl, score: breakdown.total, top: result.top_weaknesses });
            return JSON.stringify(result);

        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            logger.warn("Audit failed", { url: normalizedUrl, error: msg });

            const breakdown: ScoreBreakdown = {
                outdated_design: 0, no_mobile: 0, missing_cta: 0,
                slow_heavy: 0, no_ssl: sslScore, poor_seo: 0,
                no_social: 0, broken_links: 5, total: sslScore + 5,
            };

            return JSON.stringify({
                url: normalizedUrl, status: "error",
                score: breakdown.total, score_breakdown: breakdown,
                top_weaknesses: "Site unreachable",
                summary_danish: "Hjemmesiden er utilgængelig eller gav en fejl.",
                error: msg,
            } satisfies AuditResult);
        }
    },
};

export const auditorTools: ToolDefinition[] = [auditWebsiteTool];
