import { readFileSync, writeFileSync, readdirSync, statSync, existsSync, mkdirSync } from "fs";
import { join, resolve, dirname, relative } from "path";
import { execSync } from "child_process";
import { logger } from "../utils/logger.js";
import type { ToolDefinition } from "./registry.js";

// ─── Configuration ──────────────────────────────────────────────────

const ALLOWED_DIRS = (process.env.FILE_ALLOWED_DIRS ?? process.cwd())
    .split(",")
    .map((s) => resolve(s.trim()));

const MAX_FILE_SIZE = 1024 * 1024; // 1MB read limit
const MAX_WRITE_SIZE = 512 * 1024; // 512KB write limit

function isPathAllowed(targetPath: string): boolean {
    const resolved = resolve(targetPath);
    return ALLOWED_DIRS.some((dir) => resolved.startsWith(dir));
}

function formatSize(bytes: number): string {
    if (bytes < 1024) return `${bytes}B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

// ─── Tools ──────────────────────────────────────────────────────────

const readFileTool: ToolDefinition = {
    name: "read_file",
    description: "Read the contents of a file. Returns text content for text files. Max 1MB.",
    inputSchema: {
        type: "object",
        properties: {
            path: { type: "string", description: "Absolute or relative file path" },
            encoding: { type: "string", description: "File encoding (default: utf-8)" },
        },
        required: ["path"],
    },
    async execute(input) {
        const filePath = resolve(input.path as string);

        if (!isPathAllowed(filePath)) {
            return JSON.stringify({ error: `Path not allowed. Allowed dirs: ${ALLOWED_DIRS.join(", ")}` });
        }
        if (!existsSync(filePath)) {
            return JSON.stringify({ error: `File not found: ${filePath}` });
        }

        const stats = statSync(filePath);
        if (stats.isDirectory()) {
            return JSON.stringify({ error: "Path is a directory, use list_directory instead" });
        }
        if (stats.size > MAX_FILE_SIZE) {
            return JSON.stringify({ error: `File too large: ${formatSize(stats.size)} (max ${formatSize(MAX_FILE_SIZE)})` });
        }

        const encoding = (input.encoding as BufferEncoding) || "utf-8";
        const content = readFileSync(filePath, encoding);

        return JSON.stringify({
            path: filePath,
            size: formatSize(stats.size),
            content,
        });
    },
};

const writeFileTool: ToolDefinition = {
    name: "write_file",
    description: "Create or overwrite a file with the given content. Creates parent directories if needed. Max 512KB.",
    inputSchema: {
        type: "object",
        properties: {
            path: { type: "string", description: "Absolute or relative file path" },
            content: { type: "string", description: "File content to write" },
        },
        required: ["path", "content"],
    },
    async execute(input) {
        const filePath = resolve(input.path as string);
        const content = input.content as string;

        if (!isPathAllowed(filePath)) {
            return JSON.stringify({ error: `Path not allowed. Allowed dirs: ${ALLOWED_DIRS.join(", ")}` });
        }
        if (content.length > MAX_WRITE_SIZE) {
            return JSON.stringify({ error: `Content too large: ${formatSize(content.length)} (max ${formatSize(MAX_WRITE_SIZE)})` });
        }

        // Create parent dirs
        const dir = dirname(filePath);
        if (!existsSync(dir)) {
            mkdirSync(dir, { recursive: true });
        }

        const existed = existsSync(filePath);
        writeFileSync(filePath, content, "utf-8");

        logger.info("File written", { path: filePath, size: content.length, existed });

        return JSON.stringify({
            path: filePath,
            size: formatSize(content.length),
            action: existed ? "updated" : "created",
        });
    },
};

const listDirectoryTool: ToolDefinition = {
    name: "list_directory",
    description: "List files and directories in a given path. Returns name, type, and size for each entry.",
    inputSchema: {
        type: "object",
        properties: {
            path: { type: "string", description: "Directory path to list" },
            recursive: { type: "boolean", description: "List recursively (default: false, max depth 3)" },
        },
        required: ["path"],
    },
    async execute(input) {
        const dirPath = resolve(input.path as string);
        const recursive = input.recursive as boolean ?? false;

        if (!isPathAllowed(dirPath)) {
            return JSON.stringify({ error: `Path not allowed. Allowed dirs: ${ALLOWED_DIRS.join(", ")}` });
        }
        if (!existsSync(dirPath)) {
            return JSON.stringify({ error: `Directory not found: ${dirPath}` });
        }

        function listDir(dir: string, depth: number): Array<{ name: string; type: string; size?: string }> {
            const entries: Array<{ name: string; type: string; size?: string }> = [];
            try {
                const items = readdirSync(dir, { withFileTypes: true });
                for (const item of items) {
                    if (item.name.startsWith(".") || item.name === "node_modules") continue;
                    const fullPath = join(dir, item.name);
                    const relPath = relative(dirPath, fullPath);

                    if (item.isDirectory()) {
                        entries.push({ name: relPath + "/", type: "dir" });
                        if (recursive && depth < 3) {
                            entries.push(...listDir(fullPath, depth + 1));
                        }
                    } else {
                        const stats = statSync(fullPath);
                        entries.push({ name: relPath, type: "file", size: formatSize(stats.size) });
                    }
                }
            } catch { /* skip unreadable dirs */ }
            return entries;
        }

        const entries = listDir(dirPath, 0);

        return JSON.stringify({
            path: dirPath,
            count: entries.length,
            entries: entries.slice(0, 200), // cap at 200 entries
        });
    },
};

const searchFilesTool: ToolDefinition = {
    name: "search_files",
    description: "Search for text patterns in files using grep, or find files by name pattern.",
    inputSchema: {
        type: "object",
        properties: {
            pattern: { type: "string", description: "Text pattern to search for (grep) or filename glob" },
            path: { type: "string", description: "Directory to search in" },
            mode: { type: "string", description: "'content' to search file contents (default), or 'name' to search filenames" },
        },
        required: ["pattern", "path"],
    },
    async execute(input) {
        const pattern = input.pattern as string;
        const searchPath = resolve(input.path as string);
        const mode = (input.mode as string) || "content";

        if (!isPathAllowed(searchPath)) {
            return JSON.stringify({ error: `Path not allowed` });
        }

        try {
            let cmd: string;
            if (mode === "name") {
                cmd = `find "${searchPath}" -name "${pattern}" -not -path "*/node_modules/*" -not -path "*/.git/*" 2>/dev/null | head -50`;
            } else {
                cmd = `grep -rn --include="*.ts" --include="*.js" --include="*.json" --include="*.md" --include="*.txt" --include="*.yaml" --include="*.yml" "${pattern}" "${searchPath}" 2>/dev/null | head -50`;
            }

            const output = execSync(cmd, { timeout: 10000, maxBuffer: 512 * 1024 }).toString();
            const lines = output.trim().split("\n").filter(Boolean);

            return JSON.stringify({
                pattern,
                mode,
                results: lines.slice(0, 50),
                count: lines.length,
            });
        } catch {
            return JSON.stringify({ pattern, mode, results: [], count: 0 });
        }
    },
};

export const fileTools: ToolDefinition[] = [readFileTool, writeFileTool, listDirectoryTool, searchFilesTool];
