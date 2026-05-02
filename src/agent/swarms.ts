import { logger } from "../utils/logger.js";
import { chat, reasoningChat } from "../llm/claude.js";
import { getSystemPrompt } from "./system-prompt.js";
import type { ToolRegistry, ToolDefinition } from "../tools/registry.js";
import type { MessageParam, ToolUseBlock, ContentBlock } from "../llm/claude.js";

// ─── Configuration ──────────────────────────────────────────────────

const ROLE_PROMPTS: Record<string, string> = {
    researcher: "You are a professional researcher. Your goal is to gather detailed, accurate information on the given topic. Be thorough and cite sources if possible.",
    coder: "You are an expert software engineer. Your goal is to write clean, efficient, and well-documented code. Focus on correctness and best practices.",
    reviewer: "You are a detail-oriented code reviewer. Your goal is to find bugs, security issues, and style improvements in the provided code.",
    analyst: "You are a data analyst. Your goal is to interpret data, find patterns, and provide actionable insights.",
};

// ─── State ──────────────────────────────────────────────────────────

interface SubAgentStatus {
    id: string;
    role: string;
    task: string;
    status: "idle" | "running" | "completed" | "failed";
    result?: string;
    startedAt: Date;
    completedAt?: Date;
}

const swarm = new Map<string, SubAgentStatus>();
let subAgentCounter = 0;

// ─── Mini Agent Loop for Sub-Agents ──────────────────────────────────

async function runSubAgent(
    role: string,
    task: string,
    toolRegistry: ToolRegistry
): Promise<string> {
    const rolePrompt = ROLE_PROMPTS[role.toLowerCase()] || `You are an AI assistant specialized in: ${role}`;
    const baseSystemPrompt = getSystemPrompt();
    const systemPrompt = `${baseSystemPrompt}\n\n${rolePrompt}`;

    const messages: MessageParam[] = [
        { role: "user", content: `Task: ${task}` }
    ];

    const tools = toolRegistry.getAll();
    let iterations = 0;
    const maxIterations = 5; // Sub-agents have a lower limit

    while (iterations < maxIterations) {
        iterations++;
        logger.debug(`Sub-agent loop ${role} iteration ${iterations}`);

        const response = await chat({
            systemPrompt,
            messages,
            tools,
            chatId: 888000 + subAgentCounter,
        });

        const textContent = typeof response.content === "string"
            ? response.content
            : response.content
                .filter(b => b.type === "text")
                .map(b => (b as any).text)
                .join("\n");

        const toolUses = (Array.isArray(response.content)
            ? response.content.filter(b => b.type === "tool_use")
            : []) as ToolUseBlock[];

        if (toolUses.length === 0) {
            return textContent.trim();
        }

        // Execute tools and feedback
        const toolResults: string[] = [];
        for (const toolUse of toolUses) {
            const result = await toolRegistry.execute(toolUse.name, toolUse.input as Record<string, unknown>);
            toolResults.push(`Tool "${toolUse.name}" returned: ${result}`);
        }

        messages.push({ role: "assistant", content: response.content as any });
        messages.push({
            role: "user",
            content: `Tool results:\n${toolResults.join("\n\n")}\n\nContinue with the task based on these results.`
        });
    }

    return "Sub-agent reached max iterations without a final answer.";
}

// ─── Tools ──────────────────────────────────────────────────────────

export function createSwarmTools(toolRegistry: ToolRegistry): ToolDefinition[] {
    const spawnAgentTool: ToolDefinition = {
        name: "spawn_agent",
        description: "Spawn a specialized sub-agent to handle a sub-task. Available roles: researcher, coder, reviewer, analyst.",
        inputSchema: {
            type: "object",
            properties: {
                role: { type: "string", description: "The role of the sub-agent" },
                task: { type: "string", description: "The specific task for the sub-agent" },
            },
            required: ["role", "task"],
        },
        async execute(input) {
            const role = input.role as string;
            const task = input.task as string;

            subAgentCounter++;
            const id = `agent_${subAgentCounter}`;

            const agentStatus: SubAgentStatus = {
                id,
                role,
                task,
                status: "running",
                startedAt: new Date(),
            };

            swarm.set(id, agentStatus);
            logger.info(`Swarm: spawned ${role} agent for task: ${task.slice(0, 50)}...`);

            try {
                const result = await runSubAgent(role, task, toolRegistry);
                agentStatus.status = "completed";
                agentStatus.result = result;
                agentStatus.completedAt = new Date();
                return result;
            } catch (err) {
                agentStatus.status = "failed";
                const errorMsg = err instanceof Error ? err.message : String(err);
                agentStatus.result = `Error: ${errorMsg}`;
                return `Agent execution failed: ${errorMsg}`;
            }
        },
    };

    const swarmStatusTool: ToolDefinition = {
        name: "swarm_status",
        description: "Check the status of all sub-agents in the swarm.",
        inputSchema: {
            type: "object",
            properties: {},
        },
        async execute() {
            const agents = Array.from(swarm.values()).map(a => ({
                id: a.id,
                role: a.role,
                task: a.task.slice(0, 50) + (a.task.length > 50 ? "..." : ""),
                status: a.status,
                runtime_ms: (a.completedAt || new Date()).getTime() - a.startedAt.getTime(),
            }));

            return JSON.stringify({
                active_agents: agents.filter(a => a.status === "running").length,
                total_agents: agents.length,
                agents,
            });
        },
    };

    return [spawnAgentTool, swarmStatusTool];
}
