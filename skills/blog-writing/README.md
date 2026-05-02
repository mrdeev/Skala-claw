# GRAVITYCLAW — BLOG PUBLISHING SKILLS
# ─────────────────────────────────────────────────
# Drop these 4 files into your GravityClaw skills/ folder.
# Wire blog_agent.py into your Telegram command handler.
# Set the env vars. That's it.
# ─────────────────────────────────────────────────


## FILES

skills/
├── __init__.py           exports all classes
├── blog_researcher.py    Perplexity research → structured brief
├── blog_writer.py        NVIDIA Nemotron 49B → full markdown post
├── github_publisher.py   GitHub REST API → commit .md → trigger Netlify
└── blog_agent.py         orchestrator: reads Sheet → runs pipeline


## PIPELINE FLOW

Telegram: "publish blogs"
    ↓
blog_agent.py reads Google Sheet → finds rows with status "pending"
    ↓
blog_researcher.py → Perplexity API (live web research)
    ↓  structured ResearchBrief
blog_writer.py → NVIDIA NGC Nemotron 49B (writes full post)
    ↓  complete .md string with frontmatter
github_publisher.py → GitHub REST API (commits to content/blog/)
    ↓  commit triggers Netlify webhook
Netlify rebuilds Next.js → post is live at skalanordic.dk/blog/slug
    ↓
blog_agent.py updates Sheet row: status=published, URL, date


## ENV VARS — add to your GravityClaw .env

# Research
PERPLEXITY_API_KEY=pplx-xxxxxxxxxxxxxxxxxxxxx

# Brief extraction (Claude Haiku — cheap)
ANTHROPIC_API_KEY=sk-ant-xxxxxxxxxxxxxxxxxxxxx

# Blog writing
NVIDIA_NGC_API_KEY=nvapi-xxxxxxxxxxxxxxxxxxxxx

# Publishing
GITHUB_TOKEN=ghp_xxxxxxxxxxxxxxxxxxxxx
GITHUB_REPO_OWNER=your-github-username
GITHUB_REPO_NAME=skala-nordic
NETLIFY_BUILD_HOOK=https://api.netlify.com/build_hooks/XXXXXXXXX

# Site
SITE_URL=https://skalanordic.dk

# Sheets (already set up in GravityClaw)
GOOGLE_SHEET_ID=1BxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxX

# Optional — for deploy status checking
NETLIFY_SITE_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
NETLIFY_API_TOKEN=xxxxxxxxxxxxxxxxxxxxx


## GOOGLE SHEET STRUCTURE

Sheet name: "Blog Topics"

| A: Topic | B: Status | C: Angle | D: Category | E: Published URL | F: Date | G: Notes |
|---|---|---|---|---|---|---|
| How n8n reduces ops costs | pending | Focus on ROI | AI Automation | | | |
| GTM setup for e-commerce | pending | | Data Marketing | | | |
| Lead scoring with AI | pending | B2B SaaS focus | Sales Funnels | | | |

Column rules:
  A (Topic)     REQUIRED. The research topic. Be specific.
  B (Status)    pending → processing → published → error
                Only rows with "pending" are processed.
  C (Angle)     OPTIONAL. Specific angle or hook for the post.
                Example: "Focus on Shopify stores" or "Compare vs Zapier"
  D (Category)  OPTIONAL. One of:
                AI Automation / Data Marketing / Sales Funnels /
                Web Design / Brand Analytics / Business Strategy
  E (URL)       Written by agent after publish
  F (Date)      Written by agent after publish
  G (Notes)     Any extra context for the writer. Also used for error messages.


## WIRE INTO GRAVITYCLAW TELEGRAM BOT

In your main GravityClaw bot file, add:

```python
from skills.blog_agent import BlogAgent

blog_agent = BlogAgent()   # initialise once

# Add to your existing command handler:
@bot.message_handler(func=lambda m: True)
def handle_message(message):
    text = message.text.strip()

    # ── existing GravityClaw commands ──
    # ... your existing handlers ...

    # ── blog commands ──
    blog_keywords = ["publish blogs", "blog queue",
                     "check blog", "publish topic:"]
    if any(kw in text.lower() for kw in blog_keywords):
        response = blog_agent.handle_command(text)
        bot.reply_to(message, response, parse_mode="Markdown")
        return
```


## TELEGRAM COMMANDS

Once wired in, send these to GravityClaw:

  check blog queue         → lists all pending topics with angles
  publish blogs            → processes every pending row
  publish blogs 3          → processes max 3 (useful for testing)
  publish topic: How AI is changing content marketing
                           → researches and publishes one post now,
                             adds it to the sheet as a record


## INSTALL DEPS

Add to your GravityClaw requirements.txt:

  openai>=1.0.0        # NVIDIA NGC uses OpenAI-compatible client
  anthropic>=0.40.0    # brief extraction only
  requests>=2.31.0
  python-dotenv>=1.0.0


## SHEETS CLIENT ADAPTER

blog_agent.py imports your existing sheets client:
  from gravityclaw.integrations.google_sheets import SheetsClient

It expects these methods:
  .get_all_rows(sheet_name)           → list of lists
  .update_cell(sheet_name, row, col, value)
  .append_row(sheet_name, values)

If your SheetsClient has different method names, update the
calls in blog_agent.py _update_status() and _update_cells().


## TESTING — run one post manually

```python
from skills.blog_agent import BlogAgent

agent  = BlogAgent()
result = agent.publish_single_topic(
    "Why most businesses are automating the wrong workflows first"
)
print(result)
```

Expected output:
  ✅ Published: Why Most Businesses Automate the Wrong Workflows First
  🔗 https://skalanordic.dk/blog/why-most-businesses-automate-wrong-workflows
  🔄 Netlify rebuilding (~60s to go live)


## HOW IT CONNECTS TO README 4 + 5

README 4 set up:
  GitHub repo ← this is where .md files are committed
  Netlify build hook ← this is what gets triggered after commit

README 5 set up:
  content/blog/ ← this is where .md files land
  Next.js reads them at build time → static pages generated
  /blog/[slug] → live post URL


## DAILY WORKFLOW

1. Add new rows to Google Sheet (topic + optional angle)
2. Set status to "pending"
3. Send "publish blogs" to GravityClaw on Telegram
4. GravityClaw researches, writes, commits, triggers Netlify
5. ~60 seconds later — post is live at skalanordic.dk/blog/
6. Sheet row updates to "published" with URL and date
