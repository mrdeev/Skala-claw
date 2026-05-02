import { readFileSync, readdirSync, existsSync } from "fs";
import { join, resolve } from "path";
import { logger } from "../utils/logger.js";
import type { ToolDefinition } from "./registry.js";

// ─── Types ──────────────────────────────────────────────────────────

interface Skill {
    name: string;
    filename: string;
    description: string;
    content: string;
    tags: string[];
    loadedAt: Date;
}

// ─── State ──────────────────────────────────────────────────────────

const skills = new Map<string, Skill>();
const SKILLS_DIR = resolve(process.cwd(), "skills");

// ─── Markdown frontmatter parser ────────────────────────────────────

function parseFrontmatter(content: string): { metadata: Record<string, string>; body: string } {
    const metadata: Record<string, string> = {};

    if (content.startsWith("---")) {
        const endIdx = content.indexOf("---", 3);
        if (endIdx !== -1) {
            const frontmatter = content.slice(3, endIdx).trim();
            for (const line of frontmatter.split("\n")) {
                const colonIdx = line.indexOf(":");
                if (colonIdx !== -1) {
                    const key = line.slice(0, colonIdx).trim().toLowerCase();
                    const value = line.slice(colonIdx + 1).trim();
                    metadata[key] = value;
                }
            }
            return { metadata, body: content.slice(endIdx + 3).trim() };
        }
    }

    return { metadata, body: content };
}

function extractFirstLine(text: string): string {
    const line = text.split("\n").find((l) => l.trim().length > 0);
    return line?.replace(/^#+\s*/, "").trim().slice(0, 200) ?? "";
}

// ─── Loader ─────────────────────────────────────────────────────────

/** Load a single markdown file into the skills map.
 *  If referencesDir is provided and exists, appends all .md files in it to the content.
 */
function loadSkillFile(filepath: string, displayName: string, referencesDir?: string): void {
    try {
        const raw = readFileSync(filepath, "utf-8");
        const { metadata, body } = parseFrontmatter(raw);

        // Prefer the name from frontmatter; fall back to displayName (dir name or file stem)
        const name = metadata.name || displayName;
        const description = metadata.description || extractFirstLine(body);
        const tags = metadata.tags
            ? metadata.tags.split(",").map((t: string) => t.trim())
            : [];

        // Append reference files if available (e.g. references/*.md inside skill folders)
        let fullContent = body;
        if (referencesDir && existsSync(referencesDir)) {
            const refFiles = readdirSync(referencesDir).filter((f) => f.endsWith(".md"));
            for (const refFile of refFiles) {
                try {
                    const refContent = readFileSync(join(referencesDir, refFile), "utf-8");
                    fullContent += `\n\n---\n<!-- reference: ${refFile} -->\n${refContent}`;
                    logger.debug(`  Appended reference: ${refFile}`, { skill: name });
                } catch { /* skip unreadable ref */ }
            }
        }

        skills.set(name, { name, filename: filepath, description, content: fullContent, tags, loadedAt: new Date() });
        logger.info(`Skill loaded: ${name}`, { filepath, hasRefs: !!referencesDir });
    } catch (err) {
        logger.warn(`Failed to load skill: ${filepath}`, {
            error: err instanceof Error ? err.message : String(err),
        });
    }
}

/**
 * Load all skills from the skills/ directory:
 *  - Flat files:            skills/something.md
 *  - Folder-based skills:   skills/<name>/SKILL.md  (marketing skills format)
 */
export function loadSkills(): number {
    skills.clear();

    if (!existsSync(SKILLS_DIR)) {
        logger.debug("Skills: no skills/ directory found, skipping");
        return 0;
    }

    try {
        const entries = readdirSync(SKILLS_DIR, { withFileTypes: true });

        for (const entry of entries) {
            if (entry.isFile() && entry.name.endsWith(".md")) {
                // Flat skill file: skills/something.md
                const stem = entry.name.replace(/\.md$/, "");
                loadSkillFile(join(SKILLS_DIR, entry.name), stem);
            } else if (entry.isDirectory()) {
                // Folder-based skill: skills/<name>/SKILL.md
                const skillMdPath = join(SKILLS_DIR, entry.name, "SKILL.md");
                if (existsSync(skillMdPath)) {
                    const refsDir = join(SKILLS_DIR, entry.name, "references");
                    loadSkillFile(skillMdPath, entry.name, refsDir);
                }
            }
        }

        logger.info(`✅ Skills: ${skills.size} loaded from ${SKILLS_DIR}`);
    } catch (err) {
        logger.error("Skills: failed to read directory", {
            error: err instanceof Error ? err.message : String(err),
        });
    }

    return skills.size;
}

/** Get a short skills list for system prompt injection */
export function getSkillsContext(): string {
    if (skills.size === 0) return "";

    const skillList = Array.from(skills.values())
        .map((s) => `- **${s.name}**: ${s.description.slice(0, 120)}`)
        .join("\n");

    return `\n## Available Skills (${skills.size})\n${skillList}`;
}

// ─── Tools ──────────────────────────────────────────────────────────

const listSkillsTool: ToolDefinition = {
    name: "list_skills",
    description: "List all loaded skills with their names and descriptions. Call this to discover what skills are available.",
    inputSchema: { type: "object", properties: {}, required: [] },
    async execute() {
        const list = Array.from(skills.values()).map((s) => ({
            name: s.name,
            description: s.description.slice(0, 200),
            tags: s.tags,
        }));
        return JSON.stringify({ skills: list, count: list.length });
    },
};

const getSkillTool: ToolDefinition = {
    name: "get_skill",
    description: "Get the full instructions of a specific skill by name. Use this before starting any task that has a matching skill.",
    inputSchema: {
        type: "object",
        properties: {
            name: { type: "string", description: "Exact skill name (e.g. 'copywriting', 'page-cro', 'cold-email')" },
        },
        required: ["name"],
    },
    async execute(input) {
        const name = input.name as string;
        const skill = skills.get(name);

        if (!skill) {
            const names = Array.from(skills.keys());
            const close = names.filter((n) => n.toLowerCase().includes(name.toLowerCase()));
            return JSON.stringify({
                error: `Skill "${name}" not found. ${close.length ? `Did you mean: ${close.join(", ")}?` : `Available: ${names.slice(0, 20).join(", ")}`}`,
            });
        }

        return JSON.stringify({
            name: skill.name,
            description: skill.description,
            tags: skill.tags,
            content: skill.content.slice(0, 30000), // 30K cap (covers SKILL.md + references)
        });
    },
};

export const skillsTools: ToolDefinition[] = [listSkillsTool, getSkillTool];
