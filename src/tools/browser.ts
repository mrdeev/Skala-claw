import { logger } from "../utils/logger.js";
import type { ToolDefinition } from "./registry.js";

// ─── Helpers ────────────────────────────────────────────────────────

/** Strip HTML tags and normalize whitespace */
function stripHtml(html: string): string {
    return html
        .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
        .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, " ")
        .trim();
}

/** Extract title from HTML */
function extractTitle(html: string): string {
    const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    return match ? stripHtml(match[1]) : "";
}

/** Extract meta description */
function extractMetaDescription(html: string): string {
    const match = html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([\s\S]*?)["']/i);
    return match ? match[1].trim() : "";
}

/** Extract links from HTML */
function extractLinks(html: string, baseUrl: string): Array<{ text: string; href: string }> {
    const links: Array<{ text: string; href: string }> = [];
    const regex = /<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let match;

    while ((match = regex.exec(html)) !== null && links.length < 50) {
        const href = match[1];
        const text = stripHtml(match[2]).slice(0, 100);
        if (text && href && !href.startsWith("#") && !href.startsWith("javascript:")) {
            try {
                const fullUrl = new URL(href, baseUrl).toString();
                links.push({ text, href: fullUrl });
            } catch { /* skip invalid URLs */ }
        }
    }
    return links;
}

// ─── Tools ──────────────────────────────────────────────────────────

const browserNavigateTool: ToolDefinition = {
    name: "browser_navigate",
    description: "Fetch a web page and return its title, description, text content, and links. Does not execute JavaScript.",
    inputSchema: {
        type: "object",
        properties: {
            url: { type: "string", description: "URL to navigate to" },
            extract_links: { type: "boolean", description: "Include page links in response (default: false)" },
        },
        required: ["url"],
    },
    async execute(input) {
        const url = input.url as string;
        const extractLinksFlag = input.extract_links as boolean ?? false;

        try {
            logger.info("Browser: navigating", { url });

            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 15000);

            const response = await fetch(url, {
                signal: controller.signal,
                headers: {
                    "User-Agent": "Mozilla/5.0 (compatible; SkalaClaw/1.0)",
                    "Accept": "text/html,application/xhtml+xml",
                },
            });

            clearTimeout(timer);

            if (!response.ok) {
                return JSON.stringify({ error: `HTTP ${response.status}: ${response.statusText}` });
            }

            const html = await response.text();
            const title = extractTitle(html);
            const description = extractMetaDescription(html);
            const textContent = stripHtml(html).slice(0, 10000); // Cap at 10K chars

            const result: Record<string, unknown> = {
                url,
                status: response.status,
                title,
                description,
                content: textContent,
            };

            if (extractLinksFlag) {
                result.links = extractLinks(html, url);
            }

            return JSON.stringify(result);
        } catch (err) {
            return JSON.stringify({
                error: `Failed to fetch ${url}: ${err instanceof Error ? err.message : String(err)}`,
            });
        }
    },
};

const browserExtractTool: ToolDefinition = {
    name: "browser_extract",
    description: "Extract specific structured data from a web page using CSS-like selectors described in natural language.",
    inputSchema: {
        type: "object",
        properties: {
            url: { type: "string", description: "URL to extract from" },
            selector: { type: "string", description: "What to extract: 'headings', 'paragraphs', 'images', 'tables', or 'all'" },
        },
        required: ["url", "selector"],
    },
    async execute(input) {
        const url = input.url as string;
        const selector = (input.selector as string).toLowerCase();

        try {
            const response = await fetch(url, {
                headers: { "User-Agent": "Mozilla/5.0 (compatible; SkalaClaw/1.0)" },
            });
            if (!response.ok) {
                return JSON.stringify({ error: `HTTP ${response.status}` });
            }

            const html = await response.text();
            const results: Record<string, unknown> = { url };

            if (selector === "headings" || selector === "all") {
                const headings: string[] = [];
                const hRegex = /<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/gi;
                let m;
                while ((m = hRegex.exec(html)) !== null && headings.length < 30) {
                    headings.push(stripHtml(m[1]));
                }
                results.headings = headings;
            }

            if (selector === "paragraphs" || selector === "all") {
                const paragraphs: string[] = [];
                const pRegex = /<p[^>]*>([\s\S]*?)<\/p>/gi;
                let m;
                while ((m = pRegex.exec(html)) !== null && paragraphs.length < 20) {
                    const text = stripHtml(m[1]);
                    if (text.length > 20) paragraphs.push(text.slice(0, 500));
                }
                results.paragraphs = paragraphs;
            }

            if (selector === "images" || selector === "all") {
                const images: Array<{ src: string; alt: string }> = [];
                const imgRegex = /<img[^>]*src=["']([^"']+)["'][^>]*(?:alt=["']([^"']*)["'])?[^>]*>/gi;
                let m;
                while ((m = imgRegex.exec(html)) !== null && images.length < 20) {
                    try {
                        images.push({ src: new URL(m[1], url).toString(), alt: m[2] ?? "" });
                    } catch { /* skip */ }
                }
                results.images = images;
            }

            return JSON.stringify(results);
        } catch (err) {
            return JSON.stringify({
                error: err instanceof Error ? err.message : String(err),
            });
        }
    },
};

export const browserTools: ToolDefinition[] = [browserNavigateTool, browserExtractTool];
