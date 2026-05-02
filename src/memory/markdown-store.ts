import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { logger } from "../utils/logger.js";

// ─── Constants ──────────────────────────────────────────────────────

const __dirname = dirname(fileURLToPath(import.meta.url));
const STORE_ROOT = join(__dirname, "../../memory-store");

const VALID_CATEGORIES = [
    "preferences",
    "facts",
    "projects",
    "instructions",
    "relationships",
    "goals",
] as const;

export type MarkdownCategory = (typeof VALID_CATEGORIES)[number];

// ─── Directory helpers ──────────────────────────────────────────────

/** Get the directory path for a chat's markdown store */
function getChatDir(chatId: number): string {
    return join(STORE_ROOT, String(chatId));
}

/** Get the file path for a specific category */
function getCategoryPath(chatId: number, category: MarkdownCategory): string {
    return join(getChatDir(chatId), `${category}.md`);
}

/** Ensure the store directory exists */
export function ensureStoreDir(chatId: number): void {
    const dir = getChatDir(chatId);
    if (!existsSync(dir)) {
        mkdirSync(dir, { recursive: true });
        logger.debug("Markdown store: created directory", { chatId, dir });
    }
}

/** Initialize the root store directory */
export function initMarkdownStore(): void {
    if (!existsSync(STORE_ROOT)) {
        mkdirSync(STORE_ROOT, { recursive: true });
        logger.info("Markdown store: initialized at", { path: STORE_ROOT });
    }
}

// ─── Read / Write ───────────────────────────────────────────────────

/**
 * Read all facts from a category file.
 * Returns an array of fact strings parsed from the markdown list.
 */
export function readCategory(chatId: number, category: MarkdownCategory): string[] {
    const filePath = getCategoryPath(chatId, category);

    if (!existsSync(filePath)) return [];

    try {
        const content = readFileSync(filePath, "utf-8");
        return parseFacts(content);
    } catch (err) {
        logger.error("Markdown store: read failed", {
            error: err instanceof Error ? err.message : String(err),
            category,
        });
        return [];
    }
}

/**
 * Write facts to a category file (overwrites existing content).
 * Formats as a clean markdown file with a header and bullet list.
 */
export function writeCategory(
    chatId: number,
    category: MarkdownCategory,
    facts: string[]
): void {
    ensureStoreDir(chatId);
    const filePath = getCategoryPath(chatId, category);

    const title = category.charAt(0).toUpperCase() + category.slice(1);
    const timestamp = new Date().toISOString().split("T")[0]; // YYYY-MM-DD

    const content = [
        `# ${title}`,
        ``,
        `> Last updated: ${timestamp}`,
        ``,
        ...facts.map((f) => `- ${f}`),
        ``,
    ].join("\n");

    try {
        writeFileSync(filePath, content, "utf-8");
        logger.debug("Markdown store: wrote category", {
            chatId,
            category,
            factCount: facts.length,
        });
    } catch (err) {
        logger.error("Markdown store: write failed", {
            error: err instanceof Error ? err.message : String(err),
            category,
        });
    }
}

/**
 * Append a single fact to a category.
 * Creates the file if it doesn't exist.
 * Deduplicates against existing facts (case-insensitive).
 */
export function appendFact(
    chatId: number,
    category: MarkdownCategory,
    fact: string
): boolean {
    const existing = readCategory(chatId, category);
    const normalizedFact = fact.trim().toLowerCase();

    // Check for duplicates
    if (existing.some((f) => f.trim().toLowerCase() === normalizedFact)) {
        return false; // Already exists
    }

    existing.push(fact.trim());
    writeCategory(chatId, category, existing);
    return true;
}

/**
 * Read ALL markdown memory for a chat across all categories.
 * Returns a formatted string suitable for injection into the system prompt.
 */
export function getAllMarkdownMemory(chatId: number): string {
    const sections: string[] = [];

    for (const category of VALID_CATEGORIES) {
        const facts = readCategory(chatId, category);
        if (facts.length > 0) {
            const title = category.charAt(0).toUpperCase() + category.slice(1);
            sections.push(
                `**${title}:**\n${facts.map((f) => `- ${f}`).join("\n")}`
            );
        }
    }

    if (sections.length === 0) return "";

    return `## Stored Notes (Markdown)\n${sections.join("\n\n")}`;
}

/**
 * Map a core memory category to a markdown category.
 * Used when syncing core facts to markdown files.
 */
export function mapToMarkdownCategory(coreCategory: string): MarkdownCategory {
    const mapping: Record<string, MarkdownCategory> = {
        user_info: "facts",
        preference: "preferences",
        project: "projects",
        relationship: "relationships",
        goal: "goals",
        instruction: "instructions",
        other: "facts",
    };
    return mapping[coreCategory] ?? "facts";
}

// ─── Parsing helpers ────────────────────────────────────────────────

/** Parse markdown bullet list items into an array of strings */
function parseFacts(markdown: string): string[] {
    return markdown
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.startsWith("- "))
        .map((line) => line.slice(2).trim())
        .filter((f) => f.length > 0);
}
