import { config } from "../config.js";
import type { ToolDefinition } from "./registry.js";

const GITHUB_API = "https://api.github.com";

function headers(): Record<string, string> {
    return {
        Authorization: `Bearer ${config.GITHUB_TOKEN}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json",
    };
}

async function ghFetch(path: string, init?: RequestInit): Promise<unknown> {
    const res = await fetch(`${GITHUB_API}${path}`, {
        ...init,
        headers: { ...headers(), ...init?.headers },
    });
    const body = await res.text();
    if (!res.ok) {
        throw new Error(`GitHub API ${res.status}: ${body}`);
    }
    return body ? JSON.parse(body) : {};
}

// ─── Tool 1: List repos ─────────────────────────────────────────────

export const githubListRepos: ToolDefinition = {
    name: "github_list_repos",
    description:
        "List the authenticated user's GitHub repositories. Use this to discover which repos are available.",
    inputSchema: {
        type: "object",
        properties: {
            per_page: {
                type: "number",
                description: "Results per page (max 100, default 30)",
            },
        },
        required: [],
    },
    async execute(input) {
        const perPage = (input.per_page as number) || 30;
        const repos = (await ghFetch(
            `/user/repos?sort=updated&per_page=${perPage}`
        )) as Array<{ full_name: string; description: string; html_url: string; default_branch: string; private: boolean }>;

        const summary = repos.map((r) => ({
            name: r.full_name,
            description: r.description || "(no description)",
            url: r.html_url,
            default_branch: r.default_branch,
            private: r.private,
        }));

        return JSON.stringify(summary, null, 2);
    },
};

// ─── Tool 2: Get file contents ──────────────────────────────────────

export const githubGetFile: ToolDefinition = {
    name: "github_get_file",
    description:
        "Read a file from a GitHub repository. Returns the file content decoded from base64.",
    inputSchema: {
        type: "object",
        properties: {
            owner: { type: "string", description: "Repository owner (username or org)" },
            repo: { type: "string", description: "Repository name" },
            path: { type: "string", description: "Path to the file in the repo" },
            ref: { type: "string", description: "Branch or commit SHA (defaults to main)" },
        },
        required: ["owner", "repo", "path"],
    },
    async execute(input) {
        const { owner, repo, path, ref } = input as Record<string, string>;
        const query = ref ? `?ref=${ref}` : "";
        const data = (await ghFetch(
            `/repos/${owner}/${repo}/contents/${path}${query}`
        )) as { content: string; sha: string; name: string; size: number };

        const content = Buffer.from(data.content, "base64").toString("utf-8");
        return JSON.stringify({
            path,
            sha: data.sha,
            size: data.size,
            content,
        });
    },
};

// ─── Tool 3: Create or update file ──────────────────────────────────

export const githubCreateOrUpdateFile: ToolDefinition = {
    name: "github_create_or_update_file",
    description:
        "Create a new file or update an existing file in a GitHub repository. This auto-commits the change. If updating, provide the file's current SHA.",
    inputSchema: {
        type: "object",
        properties: {
            owner: { type: "string", description: "Repository owner" },
            repo: { type: "string", description: "Repository name" },
            path: { type: "string", description: "File path in the repo" },
            content: { type: "string", description: "File content (plain text, will be base64-encoded)" },
            message: { type: "string", description: "Commit message" },
            branch: { type: "string", description: "Branch to commit to (defaults to main)" },
            sha: { type: "string", description: "Current file SHA (required for updates, omit for new files)" },
        },
        required: ["owner", "repo", "path", "content", "message"],
    },
    async execute(input) {
        const { owner, repo, path, content, message, branch, sha } =
            input as Record<string, string>;

        const body: Record<string, string> = {
            message,
            content: Buffer.from(content).toString("base64"),
        };
        if (branch) body.branch = branch;
        if (sha) body.sha = sha;

        const result = await ghFetch(`/repos/${owner}/${repo}/contents/${path}`, {
            method: "PUT",
            body: JSON.stringify(body),
        });

        const data = result as { content: { sha: string; html_url: string }; commit: { sha: string; html_url: string } };
        return JSON.stringify({
            file_sha: data.content.sha,
            file_url: data.content.html_url,
            commit_sha: data.commit.sha,
            commit_url: data.commit.html_url,
        });
    },
};

// ─── Tool 4: Create branch ──────────────────────────────────────────

export const githubCreateBranch: ToolDefinition = {
    name: "github_create_branch",
    description:
        "Create a new branch in a GitHub repository from an existing branch or the default branch.",
    inputSchema: {
        type: "object",
        properties: {
            owner: { type: "string", description: "Repository owner" },
            repo: { type: "string", description: "Repository name" },
            branch: { type: "string", description: "Name for the new branch" },
            from_branch: { type: "string", description: "Source branch (defaults to default branch)" },
        },
        required: ["owner", "repo", "branch"],
    },
    async execute(input) {
        const { owner, repo, branch, from_branch } = input as Record<string, string>;

        // Get the SHA of the source branch
        const source = from_branch || "main";
        const ref = (await ghFetch(
            `/repos/${owner}/${repo}/git/ref/heads/${source}`
        )) as { object: { sha: string } };

        // Create a new ref
        const result = await ghFetch(`/repos/${owner}/${repo}/git/refs`, {
            method: "POST",
            body: JSON.stringify({
                ref: `refs/heads/${branch}`,
                sha: ref.object.sha,
            }),
        });

        return JSON.stringify({
            branch,
            created_from: source,
            sha: (result as { object: { sha: string } }).object.sha,
        });
    },
};

// ─── Tool 5: List branches ──────────────────────────────────────────

export const githubListBranches: ToolDefinition = {
    name: "github_list_branches",
    description: "List branches in a GitHub repository.",
    inputSchema: {
        type: "object",
        properties: {
            owner: { type: "string", description: "Repository owner" },
            repo: { type: "string", description: "Repository name" },
        },
        required: ["owner", "repo"],
    },
    async execute(input) {
        const { owner, repo } = input as Record<string, string>;
        const branches = (await ghFetch(
            `/repos/${owner}/${repo}/branches`
        )) as Array<{ name: string; protected: boolean }>;

        return JSON.stringify(
            branches.map((b) => ({ name: b.name, protected: b.protected }))
        );
    },
};

// ─── Tool 6: Push multiple files ────────────────────────────────────

export const githubPushFiles: ToolDefinition = {
    name: "github_push_files",
    description:
        "Push multiple files to a GitHub repository in a single commit. Use this for batch updates like deploying an entire page or article.",
    inputSchema: {
        type: "object",
        properties: {
            owner: { type: "string", description: "Repository owner" },
            repo: { type: "string", description: "Repository name" },
            branch: { type: "string", description: "Branch to push to" },
            message: { type: "string", description: "Commit message" },
            files: {
                type: "array",
                description: "Array of {path, content} objects to push",
                items: {
                    type: "object",
                    properties: {
                        path: { type: "string", description: "File path in repo" },
                        content: { type: "string", description: "File content" },
                    },
                    required: ["path", "content"],
                },
            },
        },
        required: ["owner", "repo", "branch", "message", "files"],
    },
    async execute(input) {
        const { owner, repo, branch, message } = input as Record<string, string>;
        const files = input.files as Array<{ path: string; content: string }>;

        // 1. Get the latest commit SHA on the branch
        const branchRef = (await ghFetch(
            `/repos/${owner}/${repo}/git/ref/heads/${branch}`
        )) as { object: { sha: string } };
        const latestCommitSha = branchRef.object.sha;

        // 2. Get the tree SHA of the latest commit
        const commit = (await ghFetch(
            `/repos/${owner}/${repo}/git/commits/${latestCommitSha}`
        )) as { tree: { sha: string } };
        const baseTreeSha = commit.tree.sha;

        // 3. Create blobs for each file
        const tree = await Promise.all(
            files.map(async (f) => {
                const blob = (await ghFetch(`/repos/${owner}/${repo}/git/blobs`, {
                    method: "POST",
                    body: JSON.stringify({
                        content: f.content,
                        encoding: "utf-8",
                    }),
                })) as { sha: string };

                return {
                    path: f.path,
                    mode: "100644" as const,
                    type: "blob" as const,
                    sha: blob.sha,
                };
            })
        );

        // 4. Create a new tree
        const newTree = (await ghFetch(`/repos/${owner}/${repo}/git/trees`, {
            method: "POST",
            body: JSON.stringify({
                base_tree: baseTreeSha,
                tree,
            }),
        })) as { sha: string };

        // 5. Create a new commit
        const newCommit = (await ghFetch(`/repos/${owner}/${repo}/git/commits`, {
            method: "POST",
            body: JSON.stringify({
                message,
                tree: newTree.sha,
                parents: [latestCommitSha],
            }),
        })) as { sha: string; html_url: string };

        // 6. Update the branch reference
        await ghFetch(`/repos/${owner}/${repo}/git/refs/heads/${branch}`, {
            method: "PATCH",
            body: JSON.stringify({ sha: newCommit.sha }),
        });

        return JSON.stringify({
            commit_sha: newCommit.sha,
            commit_url: newCommit.html_url,
            files_pushed: files.length,
            branch,
        });
    },
};

/** All GitHub tools for bulk registration */
export const githubTools: ToolDefinition[] = [
    githubListRepos,
    githubGetFile,
    githubCreateOrUpdateFile,
    githubCreateBranch,
    githubListBranches,
    githubPushFiles,
];
