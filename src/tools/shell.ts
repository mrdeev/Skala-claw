import { exec } from "child_process";
import { logger } from "../utils/logger.js";
import type { ToolDefinition } from "./registry.js";

// ─── Configuration ──────────────────────────────────────────────────

const DEFAULT_ALLOWLIST = ["ls", "cat", "grep", "find", "wc", "head", "tail", "echo", "date", "pwd", "whoami", "git", "node", "npm", "npx", "tsc", "which", "env", "df", "du", "curl", "ping"];
const COMMAND_ALLOWLIST = (process.env.SHELL_ALLOWLIST ?? DEFAULT_ALLOWLIST.join(","))
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

const DEFAULT_TIMEOUT = parseInt(process.env.SHELL_TIMEOUT_MS ?? "30000", 10) || 30000;
const MAX_OUTPUT = 50_000; // 50KB max output

// ─── Helpers ────────────────────────────────────────────────────────

function getBaseCommand(command: string): string {
    const trimmed = command.trim();
    // Handle sudo, env prefixes
    const parts = trimmed.split(/\s+/);
    for (const part of parts) {
        // Skip env vars (FOO=bar) and sudo
        if (part.includes("=") || part === "sudo") continue;
        return part.toLowerCase();
    }
    return parts[0]?.toLowerCase() ?? "";
}

function isAllowed(command: string): boolean {
    const base = getBaseCommand(command);
    return COMMAND_ALLOWLIST.includes(base);
}

function truncateOutput(output: string): string {
    if (output.length <= MAX_OUTPUT) return output;
    return output.slice(0, MAX_OUTPUT) + `\n... [truncated, ${output.length - MAX_OUTPUT} chars omitted]`;
}

// ─── Tool ───────────────────────────────────────────────────────────

export const execCommandTool: ToolDefinition = {
    name: "exec_command",
    description:
        `Run a shell command and return its output. Allowed commands: ${COMMAND_ALLOWLIST.slice(0, 15).join(", ")}${COMMAND_ALLOWLIST.length > 15 ? "..." : ""}. Includes timeout protection and output limits.`,
    inputSchema: {
        type: "object",
        properties: {
            command: {
                type: "string",
                description: "The shell command to execute",
            },
            cwd: {
                type: "string",
                description: "Working directory (defaults to project root)",
            },
            timeout_ms: {
                type: "number",
                description: `Timeout in milliseconds (default ${DEFAULT_TIMEOUT}, max 120000)`,
            },
        },
        required: ["command"],
    },
    async execute(input) {
        const command = input.command as string;
        const cwd = (input.cwd as string) || process.cwd();
        const timeout = Math.min((input.timeout_ms as number) || DEFAULT_TIMEOUT, 120_000);

        // Security check
        if (!isAllowed(command)) {
            const base = getBaseCommand(command);
            return JSON.stringify({
                error: `Command "${base}" is not in the allowlist. Allowed: ${COMMAND_ALLOWLIST.join(", ")}`,
            });
        }

        logger.info("Executing shell command", { command, cwd, timeout });

        return new Promise<string>((resolve) => {
            exec(command, { cwd, timeout, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
                const exitCode = error ? (error as NodeJS.ErrnoException & { code?: number }).code ?? 1 : 0;

                const result = {
                    command,
                    exit_code: exitCode,
                    stdout: truncateOutput(stdout?.toString() ?? ""),
                    stderr: truncateOutput(stderr?.toString() ?? ""),
                };

                if (error && !stdout && !stderr) {
                    result.stderr = error.message;
                }

                logger.debug("Shell command result", { command, exitCode });
                resolve(JSON.stringify(result));
            });
        });
    },
};

export const shellTools: ToolDefinition[] = [execCommandTool];
