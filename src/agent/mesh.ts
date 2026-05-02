import { logger } from "../utils/logger.js";
import { chat, reasoningChat } from "../llm/claude.js";
import { runAgentLoop } from "./loop.js";
import type { ToolRegistry, ToolDefinition } from "../tools/registry.js";

// ─── Types ──────────────────────────────────────────────────────────

interface MeshStep {
    id: string;
    description: string;
    status: "pending" | "running" | "completed" | "failed";
    dependencies: string[];
    result?: string;
}

interface MeshWorkflow {
    id: string;
    goal: string;
    steps: MeshStep[];
    status: "planning" | "running" | "completed" | "failed";
    createdAt: Date;
    completedAt?: Date;
}

// ─── State ──────────────────────────────────────────────────────────

const workflows = new Map<string, MeshWorkflow>();
let workflowCounter = 0;

// ─── Workflow Planner ───────────────────────────────────────────────

async function planWorkflow(goal: string, chatId: number): Promise<MeshStep[]> {
    const prompt = `Decompose the following goal into a sequence of actionable subtasks for an AI agent. 
For each subtask, provide a clear description and any dependencies (IDs of previous subtasks).

Goal: ${goal}

Return a JSON array of objects with the following schema:
[
  { "id": "step_1", "description": "...", "dependencies": [] },
  { "id": "step_2", "description": "...", "dependencies": ["step_1"] }
]
ONLY return the JSON array.`;

    const response = await chat({
        systemPrompt: "You are a workflow planner. Your goal is to break down complex tasks into logical, ordered steps.",
        messages: [{ role: "user", content: prompt }],
        tools: [],
        chatId,
    });

    const text = typeof response.content === "string" ? response.content : "";
    try {
        const jsonMatch = text.match(/\[[\s\S]*\]/);
        if (!jsonMatch) throw new Error("No JSON found in planner response.");

        const rawSteps = JSON.parse(jsonMatch[0]) as any[];
        return rawSteps.map(s => ({
            id: s.id,
            description: s.description,
            status: "pending",
            dependencies: s.dependencies || [],
        }));
    } catch (err) {
        logger.error("Mesh: Failed to parse workflow plan", { error: err instanceof Error ? err.message : String(err) });
        return [{ id: "step_1", description: goal, status: "pending", dependencies: [] }];
    }
}

// ─── Executor ───────────────────────────────────────────────────────

export async function runMeshWorkflow(
    ctx: { reply: (m: string) => Promise<any> },
    goal: string,
    chatId: number,
    toolRegistry: ToolRegistry
): Promise<void> {
    workflowCounter++;
    const workflowId = `mesh_${workflowCounter}`;

    await ctx.reply(`🏗️ *Planning Mesh Workflow:* \`${goal}\` (ID: ${workflowId})`);

    const workflow: MeshWorkflow = {
        id: workflowId,
        goal,
        steps: [],
        status: "planning",
        createdAt: new Date(),
    };
    workflows.set(workflowId, workflow);

    try {
        workflow.steps = await planWorkflow(goal, chatId);
        workflow.status = "running";

        await ctx.reply(`✅ *Plan generated:* ${workflow.steps.length} steps. Starting execution...`);

        for (const step of workflow.steps) {
            step.status = "running";
            await ctx.reply(`🔹 *Step ${step.id}:* ${step.description}`);

            try {
                const result = await runAgentLoop(chatId, `TASK: ${step.description}\nCONTEXT: This is a step in a larger workflow to achieve: ${goal}`, toolRegistry);
                step.status = "completed";
                step.result = result;
                await ctx.reply(`✅ *Step ${step.id} Complete.*\n${result.slice(0, 300)}${result.length > 300 ? "..." : ""}`);
            } catch (err) {
                step.status = "failed";
                workflow.status = "failed";
                await ctx.reply(`❌ *Step ${step.id} Failed:* ${err instanceof Error ? err.message : String(err)}`);
                return;
            }
        }

        workflow.status = "completed";
        workflow.completedAt = new Date();
        await ctx.reply(`🏁 *Workflow Finished:* ${workflowId}\nGoal: ${goal}`);
    } catch (err) {
        workflow.status = "failed";
        await ctx.reply(`❌ *Workflow execution failed:* ${err instanceof Error ? err.message : String(err)}`);
    }
}

// ─── Tools ──────────────────────────────────────────────────────────

const meshStatusTool: ToolDefinition = {
    name: "mesh_status",
    description: "Check the status of a specific mesh workflow or list all active workflows.",
    inputSchema: {
        type: "object",
        properties: {
            workflow_id: { type: "string", description: "The ID of the workflow to check (optional)" },
        },
    },
    async execute(input) {
        const id = input.workflow_id as string;

        if (id) {
            const workflow = workflows.get(id);
            if (!workflow) return JSON.stringify({ error: `Workflow "${id}" not found.` });
            return JSON.stringify(workflow);
        }

        const list = Array.from(workflows.values()).map(w => ({
            id: w.id,
            goal: w.goal,
            status: w.status,
            steps_complete: w.steps.filter(s => s.status === "completed").length,
            total_steps: w.steps.length,
        }));

        return JSON.stringify({ workflows: list, count: list.length });
    },
};

export const meshTools: ToolDefinition[] = [meshStatusTool];
