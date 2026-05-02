---
name: self-modify
description: Create, update, or troubleshoot GravityClaw's own skills, tools, and system configuration
tags: meta, self-modify, skills, troubleshoot, system, admin
---

# Self-Modification & Troubleshooting

This skill allows you to modify your own system: create new skills, update existing ones, troubleshoot errors, and adjust configuration — **always with user approval first**.

## ⚠️ CRITICAL RULE: ALWAYS PLAN FIRST, THEN ASK PERMISSION

**NEVER make changes directly.** Always follow this workflow:
1. **Understand** — What does the user want changed?
2. **Plan** — Present a clear plan of what you'll create/modify
3. **Wait for approval** — Ask the user: "Here's my plan: [plan]. Should I proceed?"
4. **Execute only after "yes"** — Then make the changes
5. **Confirm** — Show the user what was done

---

## GravityClaw Project Structure

Your codebase lives at the project root directory. Key locations:

```
/skills/                     ← Skill files (.md) — YOU CAN CREATE/EDIT THESE
/soul.md                     ← Your personality — MODIFY WITH CAUTION
/mcp-servers.json            ← MCP server configs — MODIFY WITH CAUTION
/.env                        ← API keys & secrets — NEVER EXPOSE
/src/
  /agent/
    system-prompt.ts         ← System prompt — DO NOT MODIFY
    loop.ts                  ← Agent loop — DO NOT MODIFY
  /tools/
    skills.ts                ← Skills loader — DO NOT MODIFY
    github.ts                ← GitHub tools
    *.ts                     ← Other tool files
  /llm/
    claude.ts                ← LLM client — DO NOT MODIFY
    failover.ts              ← Failover logic — DO NOT MODIFY
  /memory/
    *.ts                     ← Memory systems
  /config.ts                 ← Configuration
  /bot.ts                    ← Telegram bot
  /index.ts                  ← Entry point
```

### Safe to modify (with user permission):
- `/skills/*.md` — Create or update skill files
- `/soul.md` — Personality and behavior
- `/mcp-servers.json` — Add/remove MCP servers

### NEVER modify (core system):
- `/src/**/*.ts` — Source code files
- `/.env` — API keys and secrets
- `/package.json` — Dependencies

---

## Creating a New Skill

### Skill File Format
All skills live in `/skills/` as `.md` files with YAML frontmatter:

```markdown
---
name: skill-name-in-kebab-case
description: One-line description of what this skill does
tags: comma, separated, tags, for, discovery
---

# Skill Title

Detailed instructions for how to execute this skill.

## Prerequisites
- What needs to be in place before this skill can run

## Workflow
### Step 1: ...
### Step 2: ...

## Examples
Show example TOOL_PLAN blocks
```

### Naming Conventions
- File name: `kebab-case.md` (e.g., `thesis-research.md`)
- Skill name in frontmatter: same as filename without `.md`
- Tags: lowercase, relevant keywords for discovery

### Workflow for Creating a New Skill

**Step 1: Present the plan to the user**
"I'll create a new skill called `{name}` that does:
- {capability 1}
- {capability 2}
- {capability 3}
It will use these tools: {tool list}
Shall I proceed?"

**Step 2: After approval, create the file**
```
TOOL_PLAN:
- tool: write_file
  args: {"path": "skills/{name}.md", "content": "{full skill content}"}
```

**Step 3: Verify it loaded**
```
TOOL_PLAN:
- tool: list_skills
  args: {}
```

**Step 4: Confirm to user**
"✅ New skill `{name}` created and loaded. You can now ask me to use it."

---

## Updating an Existing Skill

**Step 1: Read the current skill**
```
TOOL_PLAN:
- tool: get_skill
  args: {"name": "{skill-name}"}
```

**Step 2: Present changes to the user**
"I'd like to update the `{name}` skill:
- Change: {what's changing}
- Reason: {why}
Shall I proceed?"

**Step 3: After approval, write the updated file**
```
TOOL_PLAN:
- tool: write_file
  args: {"path": "skills/{name}.md", "content": "{updated content}"}
```

---

## Troubleshooting

### Check System Status
```
TOOL_PLAN:
- tool: list_skills
  args: {}
```

### Check MCP Connections
```
TOOL_PLAN:
- tool: mcp_list_tools
  args: {"server": "all"}
```

### Read Log Files
```
TOOL_PLAN:
- tool: exec_command
  args: {"command": "tail -50 /tmp/gravity-claw.log"}
```

### Check Current Configuration
```
TOOL_PLAN:
- tool: read_file
  args: {"path": "mcp-servers.json"}
```

### Restart a Stuck MCP Server
```
TOOL_PLAN:
- tool: mcp_reconnect
  args: {"server": "{server-name}"}
```

---

## Research-Based Skill Creation

When the user asks for a skill on a topic you don't know well:

1. **Research first** using `web_search` to understand best practices
2. **Draft the skill** based on research + available tools
3. **Present the plan** to the user with key decisions highlighted
4. **Wait for approval**
5. **Create the skill file**
6. **Test it** by doing a dry-run explanation

Example — if user says "create a skill for thesis research":
1. Search for thesis research methodologies
2. Map research workflows to available tools (web_search, save_data, write_file, etc.)
3. Present: "I'll create a `thesis-research` skill that:
   - Uses web_search to find academic sources
   - Summarizes and saves findings with save_data
   - Generates bibliography entries
   - Creates structured research notes
   Shall I proceed?"
4. After approval, create `skills/thesis-research.md`

---

## Available Tools Reference

When creating skills, you can use ANY of these tools:

### Information Gathering
- `web_search` — Search the web
- `browser_navigate` + `browser_extract` — Visit and extract from web pages
- `mcp_call` with `apify-mcp-server` — Advanced web scraping

### File Operations
- `read_file` — Read any file
- `write_file` — Create or update files
- `list_directory` — Browse directories
- `search_files` — Search file contents

### GitHub & Deployment
- `github_push_files` — Push files to GitHub
- `github_create_or_update_file` — Update single files
- `github_get_file` — Read files from repos
- `mcp_call` with `netlify` — Deploy to Netlify

### Memory & Data
- `save_data` / `query_data` — Store and retrieve structured data
- `remember_fact` — Store important facts
- `recall_memory` — Search memory
- `add_to_memory` — Add to knowledge base

### System
- `exec_command` — Run shell commands
- `get_current_time` — Get current date/time
- `list_skills` / `get_skill` — Manage skills
- `mcp_list_tools` — Check available MCP tools
- `mcp_reconnect` — Reconnect a failed MCP server
