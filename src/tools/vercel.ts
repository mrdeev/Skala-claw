import { config } from "../config.js";
import type { ToolDefinition } from "./registry.js";

const VERCEL_API = "https://api.vercel.com";

function headers(): Record<string, string> {
    return {
        Authorization: `Bearer ${config.VERCEL_TOKEN}`,
        "Content-Type": "application/json",
    };
}

async function vercelFetch(path: string, init?: RequestInit): Promise<unknown> {
    const res = await fetch(`${VERCEL_API}${path}`, {
        ...init,
        headers: { ...headers(), ...init?.headers },
    });
    const body = await res.text();
    if (!res.ok) {
        throw new Error(`Vercel API ${res.status}: ${body}`);
    }
    return body ? JSON.parse(body) : {};
}

// ─── Tool 1: List projects ──────────────────────────────────────────

export const vercelListProjects: ToolDefinition = {
    name: "vercel_list_projects",
    description:
        "List all Vercel projects. Use this to discover which projects are deployed.",
    inputSchema: {
        type: "object",
        properties: {},
        required: [],
    },
    async execute() {
        const data = (await vercelFetch("/v9/projects")) as {
            projects: Array<{
                name: string;
                id: string;
                framework: string;
                link?: { type: string; repo: string };
                targets?: Record<string, { url: string }>;
            }>;
        };

        const summary = data.projects.map((p) => ({
            name: p.name,
            id: p.id,
            framework: p.framework || "unknown",
            repo: p.link?.repo || "not linked",
            url: p.targets?.production
                ? `https://${(p.targets.production as unknown as { alias?: string[] })?.alias?.[0] || p.name + ".vercel.app"}`
                : `https://${p.name}.vercel.app`,
        }));

        return JSON.stringify(summary, null, 2);
    },
};

// ─── Tool 2: Get project details ────────────────────────────────────

export const vercelGetProject: ToolDefinition = {
    name: "vercel_get_project",
    description:
        "Get detailed information about a Vercel project including its deployment status, linked repo, and domain.",
    inputSchema: {
        type: "object",
        properties: {
            name_or_id: {
                type: "string",
                description: "Project name or ID",
            },
        },
        required: ["name_or_id"],
    },
    async execute(input) {
        const nameOrId = input.name_or_id as string;
        const data = (await vercelFetch(`/v9/projects/${nameOrId}`)) as Record<string, unknown>;

        return JSON.stringify(
            {
                name: data.name,
                id: data.id,
                framework: data.framework,
                repo: (data.link as Record<string, unknown>)?.repo || "not linked",
                createdAt: data.createdAt,
                updatedAt: data.updatedAt,
            },
            null,
            2
        );
    },
};

// ─── Tool 3: List deployments ───────────────────────────────────────

export const vercelListDeployments: ToolDefinition = {
    name: "vercel_list_deployments",
    description:
        "List recent deployments for a Vercel project. Shows status, URL, and commit info.",
    inputSchema: {
        type: "object",
        properties: {
            project_id: {
                type: "string",
                description: "Project name or ID",
            },
            limit: {
                type: "number",
                description: "Number of deployments to return (default 5)",
            },
        },
        required: ["project_id"],
    },
    async execute(input) {
        const projectId = input.project_id as string;
        const limit = (input.limit as number) || 5;

        const data = (await vercelFetch(
            `/v6/deployments?projectId=${projectId}&limit=${limit}`
        )) as {
            deployments: Array<{
                uid: string;
                name: string;
                url: string;
                state: string;
                created: number;
                meta?: { githubCommitMessage?: string; githubCommitRef?: string };
            }>;
        };

        const summary = data.deployments.map((d) => ({
            id: d.uid,
            url: `https://${d.url}`,
            state: d.state,
            created: new Date(d.created).toISOString(),
            commit_message: d.meta?.githubCommitMessage || "n/a",
            branch: d.meta?.githubCommitRef || "n/a",
        }));

        return JSON.stringify(summary, null, 2);
    },
};

// ─── Tool 4: Trigger deployment ─────────────────────────────────────

export const vercelTriggerDeploy: ToolDefinition = {
    name: "vercel_trigger_deploy",
    description:
        "Trigger a new Vercel deployment for a project using a deploy hook URL. If no hook URL is provided, creates a deployment from the linked Git repo.",
    inputSchema: {
        type: "object",
        properties: {
            project_name: {
                type: "string",
                description: "Project name (used when deploying from Git)",
            },
            hook_url: {
                type: "string",
                description: "Deploy hook URL (if you have one set up in Vercel). If provided, project_name is ignored.",
            },
            target: {
                type: "string",
                description: "Deployment target: 'production' or 'preview' (default: production)",
            },
        },
        required: ["project_name"],
    },
    async execute(input) {
        const hookUrl = input.hook_url as string | undefined;
        const projectName = input.project_name as string;
        const target = (input.target as string) || "production";

        if (hookUrl) {
            // Use deploy hook
            const res = await fetch(hookUrl, { method: "POST" });
            const body = await res.text();
            if (!res.ok) {
                throw new Error(`Deploy hook failed ${res.status}: ${body}`);
            }
            return JSON.stringify({
                triggered: true,
                method: "deploy_hook",
                response: body ? JSON.parse(body) : {},
            });
        }

        // Create deployment from Git
        const data = await vercelFetch("/v13/deployments", {
            method: "POST",
            body: JSON.stringify({
                name: projectName,
                target,
                gitSource: {
                    type: "github",
                    ref: "main",
                },
            }),
        });

        const result = data as { id: string; url: string; readyState: string };
        return JSON.stringify({
            triggered: true,
            method: "api",
            deployment_id: result.id,
            url: `https://${result.url}`,
            state: result.readyState,
        });
    },
};

/** All Vercel tools for bulk registration */
export const vercelTools: ToolDefinition[] = [
    vercelListProjects,
    vercelGetProject,
    vercelListDeployments,
    vercelTriggerDeploy,
];
