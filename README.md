# 🪐 Skala Claw

**A lean, battle-tested personal AI agent — Telegram-native, LLM-agnostic, tool-first.**

Skala Claw is an open-source AI agent framework that runs entirely through Telegram. It gives you a thinking partner with long-term memory, a rich tool ecosystem (web search, Google Sheets, GitHub, email, browser automation, and more), and a pluggable LLM backend that works with any OpenAI-compatible API — including NVIDIA NIM, OpenRouter, OpenAI, and local Ollama models.

Unlike bloated agent platforms, Skala Claw has no web UI to maintain, no accounts to create, and no vendor lock-in. Your Telegram chat *is* the interface.

---

## What Is Skala Claw?

Skala Claw is a **personal AI agent** you self-host. It connects to Telegram, listens to your messages, and executes tasks using a configurable suite of tools — from browsing the web and querying databases to sending emails and deploying code.

At its core, Skala Claw runs an **agentic loop**: the LLM receives your request, decides which tools to call, calls them, receives results, and iterates until the task is complete or a safety limit is reached (default: 10 iterations).

Everything is stateful. Skala Claw remembers who you are, what you've told it, and what it's done before — across restarts, across days.

### Key capabilities

- **Telegram-native interface** — send text, voice notes, images, or documents directly
- **Any LLM backend** — NVIDIA NIM, OpenRouter, OpenAI, Anthropic, or local Ollama
- **Multi-tier memory** — episodic (Supabase SQL), semantic (Pinecone / pgvector), knowledge graph, and local markdown files
- **20+ built-in tools** — web browser, shell, file I/O, Google Sheets, Gmail, GitHub, Vercel, n8n, Firecrawl, and more
- **MCP server support** — connect any Model Context Protocol server (Pinecone, Supabase, Apify, Netlify, Upstash, n8n, custom)
- **Skills library** — 44 pre-built prompt templates for SEO, copywriting, cold email, content strategy, and more
- **Multi-step mesh workflows** — plan and execute complex multi-tool pipelines with `/mesh`
- **Voice input** — send voice notes; Skala Claw transcribes and processes them
- **Controllable reasoning** — toggle extended thinking depth on/off with `/think`
- **Social monitoring** — daily brand mention scans across Twitter/X, Reddit, and YouTube
- **Scheduled tasks** — set recurring reminders or pipeline runs from within the chat
- **Docker-ready** — single `Dockerfile` for self-hosting anywhere

---

## How It Works

```
You (Telegram) → Bot Handler → Agentic Loop → LLM → Tool Calls → Results → Reply
                                    ↓
                              Memory Systems
                    (Episodic / Semantic / Graph / Local)
```

1. You send a message to your private Telegram bot.
2. The bot authenticates your user ID against a whitelist (only you can talk to it).
3. Your message is added to the conversation history and injected into the system prompt alongside your personal memory facts.
4. The LLM reasons about the request, decides which tools (if any) to call, and calls them.
5. Tool results are fed back to the LLM, which continues reasoning until the task is done.
6. The final response is sent back to you in Telegram.
7. Key facts, context, and memories are extracted and stored for future conversations.

---

## Getting Started

### Prerequisites

- Node.js ≥ 20
- A Telegram bot token (create one via [@BotFather](https://t.me/BotFather))
- An OpenAI-compatible LLM API key (NVIDIA NIM, OpenRouter, OpenAI, etc.)
- (Optional) Supabase project for persistent memory
- (Optional) Pinecone index for semantic search

### 1. Clone the repo

```bash
git clone https://github.com/YOUR_USERNAME/skala-claw.git
cd skala-claw
npm install
```

### 2. Configure environment variables

```bash
cp .env.example .env
```

Edit `.env` with your values:

```env
# Required
TELEGRAM_BOT_TOKEN=your_telegram_bot_token
LLM_API_KEY=your_llm_api_key
ALLOWED_USER_IDS=your_telegram_user_id   # Find via @userinfobot

# Optional — LLM endpoint (defaults to NVIDIA NIM)
LLM_BASE_URL=https://integrate.api.nvidia.com/v1
LLM_MODEL=minimaxai/minimax-m2.5

# Optional — persistent memory
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_ANON_KEY=your_supabase_anon_key
PINECONE_API_KEY=your_pinecone_api_key

# Optional — tools
FIRECRAWL_API_KEY=your_firecrawl_key       # Website scraping
GITHUB_TOKEN=your_github_pat               # GitHub integration
VERCEL_TOKEN=your_vercel_token             # Vercel deployment
GMAIL_EMAIL=you@gmail.com                  # Email outreach
GMAIL_APP_PASSWORD=your_app_password       # Gmail app password
APIFY_API_TOKEN=your_apify_token           # Social monitoring
```

### 3. (Optional) Configure MCP servers

```bash
cp mcp-servers.example.json mcp-servers.json
```

Edit `mcp-servers.json` and fill in your API keys for any MCP servers you want to use (Pinecone, Supabase, Apify, Netlify, n8n, etc.). This file is gitignored — it never gets committed.

### 4. Run the agent

```bash
# Development (hot reload)
npm run dev

# Production
npm run build && npm start
```

### 5. Run with Docker

```bash
docker build -t skala-claw .
docker run -d --env-file .env skala-claw
```

---

## Telegram Commands

| Command | Description |
|---|---|
| `/start` | Show the welcome message |
| `/onboard` | Walk through onboarding to teach the agent about you |
| `/think [off\|low\|medium\|high]` | Control reasoning depth |
| `/mesh <goal>` | Plan and execute a multi-step workflow |
| `/compact` | Compress conversation history into a summary |
| `/clear` | Reset conversation history |
| `/ping` | Check if the bot is alive |

Beyond commands, just chat naturally. The agent understands context and routes to tools automatically.

---

## Tool Ecosystem

Skala Claw ships with 20+ tools out of the box:

### Information & Web
| Tool | What it does |
|---|---|
| `web_search` | Search the web via Firecrawl |
| `browser_navigate` | Fetch and parse any URL |
| `browser_extract` | Extract structured data (headings, links, tables) from pages |
| `audit_website` | Deep website audit with LLM-powered scoring |

### Productivity & Files
| Tool | What it does |
|---|---|
| `shell_exec` | Run shell commands on the host |
| `file_read / file_write` | Read and write local files |
| `get_current_time` | Get current date/time in any timezone |
| `schedule_task` | Schedule a one-time or recurring reminder |

### Data & Memory
| Tool | What it does |
|---|---|
| `memory_search` | Semantic search across your memory |
| `memory_upsert` | Store a new memory fact |
| `db_query` | Query connected databases |

### Integrations
| Tool | What it does |
|---|---|
| `sheets_append_leads` | Append rows to Google Sheets |
| `sheets_update_row_status` | Update a cell in Google Sheets |
| `sheets_poll_demo_urls` | Poll sheet for rows matching a filter |
| `send_outreach_email` | Send email via Gmail (dry_run safe) |
| `find_linkedin_and_connect` | LinkedIn outreach via Apify |
| `github_*` | Create repos, push files, open PRs |
| `vercel_deploy` | Trigger Vercel deployments |
| `n8n_trigger_workflow` | Trigger n8n automation workflows |

### MCP (extensible)
| Tool | What it does |
|---|---|
| `mcp_list_tools` | List all tools from connected MCP servers |
| `mcp_call` | Call any tool on any connected MCP server |
| `mcp_reconnect` | Re-initialize MCP connections |

### Lead Generation (built-in for web agencies)
| Tool | What it does |
|---|---|
| `cvr_search_leads` | Search Danish business registry (CVR) by keyword |
| `ops_run_lead_pipeline` | CVR → website audit → Google Sheets in one call |
| `ops_monitor_and_outreach` | Poll sheet + trigger email/LinkedIn outreach |

---

## Use Cases

### Personal productivity
- Ask it to search the web, summarize articles, or draft emails
- Set reminders and recurring tasks from Telegram
- Query your Supabase database or Google Sheets in natural language

### Developer workflows
- "Deploy my latest branch to Vercel"
- "Open a GitHub PR for these changes"
- "Run the test suite and tell me what failed"

### Content & marketing
- Use the 44 built-in skills for SEO audits, blog posts, cold emails, ad copy, and more
- "Write a cold email sequence for [product]"
- "Audit my website and give me a prioritized list of improvements"

### Business operations
- Search business registries for leads
- Run automated website audits with scoring
- Manage outreach pipelines from a Google Sheet
- Monitor social media for brand mentions daily

### Research & intelligence
- "What are competitors saying about X?"
- "Scrape this page and extract all product prices"
- "Find 20 Danish plumbing companies in Copenhagen and audit their sites"

### Multi-step pipelines (mesh mode)
Use `/mesh` for complex, multi-tool workflows:
- `/mesh find 10 leads in the fitness industry, audit their sites, add them to my sheet, and email me a summary`
- `/mesh research the top 5 AI tools for customer support and write a comparison blog post`

---

## Memory System

Skala Claw maintains four memory tiers that work together:

| Tier | Storage | Use |
|---|---|---|
| **Episodic** | Supabase SQL | Full message history, timestamped |
| **Semantic** | Pinecone / pgvector | Vector embeddings for similarity recall |
| **Knowledge graph** | Supabase JSON | Entity relationships (people, projects, companies) |
| **Markdown** | Local files | Human-readable facts per user |

Memory is extracted automatically from every conversation. You can also tell it facts explicitly ("remember that my agency's primary market is Copenhagen") and it will store them immediately.

The memory is self-evolving: older, less-accessed facts decay in priority, and contradictory facts are merged automatically.

---

## LLM Backend Options

Skala Claw uses the OpenAI SDK with a configurable base URL, making it compatible with any OpenAI-compatible API:

| Provider | `LLM_BASE_URL` | Notes |
|---|---|---|
| NVIDIA NIM | `https://integrate.api.nvidia.com/v1` | Default; fast, cheap, tool-friendly |
| OpenRouter | `https://openrouter.ai/api/v1` | Access 200+ models |
| OpenAI | `https://api.openai.com/v1` | GPT-4o, o3, etc. |
| Anthropic (via OpenRouter) | `https://openrouter.ai/api/v1` | Claude models via OpenRouter |
| Local Ollama | `http://localhost:11434/v1` | Fully offline, no API costs |
| Any OpenAI-compatible | Your URL | Custom deployments, vLLM, etc. |

To switch providers, update `LLM_BASE_URL` and `LLM_MODEL` in your `.env`. No code changes needed.

---

## Skala Claw vs. Alternatives

### vs. AutoGPT / AgentGPT
AutoGPT and AgentGPT are web-based autonomous agents. They're impressive demos but hard to self-host reliably and lack persistent, personal memory. Skala Claw runs on infrastructure you control, is accessible from your phone via Telegram, and remembers everything across sessions.

### vs. OpenHands (OpenDevin)
OpenHands is an excellent tool for autonomous software engineering tasks with a visual workspace. Skala Claw is complementary — it's optimized for *personal operations* (lead gen, outreach, research, scheduling) rather than raw code editing. Skala Claw works through Telegram and is always with you; OpenHands requires a browser.

### vs. CrewAI / LangGraph
CrewAI and LangGraph are frameworks for building multi-agent pipelines in code. Skala Claw is an *end-user product* — no coding required after setup. The `/mesh` command gives you multi-step orchestration through natural language, without writing a single workflow file.

### vs. n8n / Zapier AI agents
n8n and Zapier are automation tools that can call AI. Skala Claw is the inverse — an AI agent that can call automations (including n8n via MCP). Skala Claw has deeper reasoning, richer context, and persistent memory; n8n/Zapier have better event triggers and GUI builders. They work best *together*, and Skala Claw ships with native n8n integration.

### vs. Custom GPTs / Claude Projects
Custom GPTs and Claude Projects are cloud products. Skala Claw is self-hosted. You own your data, your memory, your keys, and your conversation history. There's no subscription, no rate-limit tier, and no vendor reading your conversations.

### Key advantages of Skala Claw

| Feature | Skala Claw | Most alternatives |
|---|---|---|
| Self-hosted | ✅ | ❌ (cloud-only) |
| Mobile-first (Telegram) | ✅ | ❌ (web UI) |
| LLM-agnostic | ✅ | Partial |
| Persistent personal memory | ✅ | Limited |
| MCP server support | ✅ | Rare |
| Voice input | ✅ | Rare |
| No web UI to maintain | ✅ | ❌ |
| Single-person focus | ✅ | Team/enterprise |

---

## Customizing Your Agent's Personality

Edit `soul.md` to change how your agent thinks and communicates. The default personality is direct, curious, and challenge-oriented — it pushes back on weak ideas and thinks ahead. You can make it more formal, more casual, or domain-specific.

---

## Skills Library

The `skills/` directory contains 44 pre-built prompt templates. Tell the agent "use the cold-email skill to write an outreach sequence for my SaaS" and it will load and apply the relevant template.

You can add your own skills by creating a new folder under `skills/` with a prompt file.

---

## Architecture

```
src/
├── index.ts              # Entry point — tool registration, bot startup
├── bot.ts                # Telegram bot & command handlers
├── config.ts             # Environment config
├── agent/
│   ├── loop.ts           # Agentic tool loop (core reasoning engine)
│   ├── system-prompt.ts  # System prompt construction
│   ├── mesh.ts           # Multi-step workflow planner
│   ├── sessions.ts       # Conversation state
│   ├── onboarding.ts     # User onboarding flow
│   ├── swarms.ts         # Multi-agent coordination
│   └── canvas.ts         # Live visual output (WebSocket)
├── llm/
│   ├── claude.ts         # LLM client (OpenAI SDK)
│   ├── failover.ts       # Provider fallback logic
│   ├── ollama.ts         # Local Ollama integration
│   ├── thinking.ts       # Reasoning depth control
│   └── voice.ts          # Voice transcription
├── memory/
│   ├── manager.ts        # Memory orchestration
│   ├── pinecone.ts       # Vector search
│   ├── supabase-vector.ts# pgvector store
│   ├── knowledge-graph.ts# Entity-relation graph
│   ├── self-evolving.ts  # Memory decay & merge
│   ├── sqlite.ts         # Local SQLite store
│   ├── context-pruner.ts # Conversation compaction
│   └── markdown-store.ts # Local markdown memory
└── tools/                # 20+ tool implementations
    ├── leads.ts
    ├── ops-manager.ts
    ├── auditor.ts
    ├── sheets.ts
    ├── outreach.ts
    ├── scheduler.ts
    ├── github.ts
    ├── vercel.ts
    ├── browser.ts
    ├── shell.ts
    ├── files.ts
    ├── mcp-bridge.ts
    └── ...
```

---

## Security

- **User whitelist** — only Telegram user IDs listed in `ALLOWED_USER_IDS` can interact with the bot. All others are silently ignored.
- **Secrets in `.env`** — never committed. The `.gitignore` excludes `.env`, `mcp-servers.json`, databases, and the memory store.
- **MCP config** — use `mcp-servers.example.json` as your template and keep your real `mcp-servers.json` local only.
- **Self-hosted** — your conversations and memories never leave your infrastructure.

---

## License

Skala Claw is released under the **Creative Commons Attribution-NoDerivatives 4.0 International (CC BY-ND 4.0)** license.

**You are free to:**
- Clone and run Skala Claw for personal or commercial use
- Share the original, unmodified source code

**You are not permitted to:**
- Distribute modified versions
- Sublicense the code
- Use the name "Skala Claw" or its branding for derivative products

See [LICENSE](LICENSE) for the full license text.

---

## Contributing

This project is source-available but not open for pull requests or modifications by third parties. If you find a bug or want to suggest a feature, open an issue — suggestions are welcome even if the code is read-only.

---

## Author

Built by [@aunoor2023](https://github.com/aunoor2023).
