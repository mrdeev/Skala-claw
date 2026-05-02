---
name: skala-nordic-blog
description: Research, write, and publish SEO blog posts to skalanordic.dk via GitHub → Netlify auto-deploy
tags: blog, skala-nordic, seo, content, github, netlify, publishing
---

# Skala Nordic Blog Publisher

Publish SEO-optimized blog posts to skalanordic.dk. Posts are committed as MDX files to the GitHub repo — Netlify auto-deploys within 60 seconds.

## Config (already set in .env)

```
GITHUB_TOKEN=<your token — needs write access to the skala-nordic repo>
```

## Repo details

- Owner:        your GitHub username (check with `github_list_repos` if unsure)
- Repo:         `skala-nordic`
- Branch:       `main`
- Posts folder: `content/blog/`
- File format:  `{slug}.mdx`

## Trigger phrases

- "write a blog post about X"
- "publish a post on X for Skala Nordic"
- "blog: X"
- "write something about X for the site"

---

## Workflow

### Step 1 — Research the topic

```
TOOL_PLAN:
- tool: web_search
  args: {"query": "{topic} {current year} insights statistics trends"}
- tool: web_search
  args: {"query": "{topic} best practices examples"}
```

Gather:
- Current data, statistics, and real examples
- Related keywords to include naturally
- A specific angle that fits the Skala Nordic brand (practical, no-fluff, B2B)

### Step 2 — Generate the MDX file

Create the file at `content/blog/{slug}.mdx`.

**Slug rules:**
- All lowercase, hyphens between words
- 4–6 words max
- Include the primary keyword
- No stop words (a, the, is)
- Example: `ai-automation-workflow-mistakes.mdx`

**Required frontmatter:**
```mdx
---
title: "Your SEO Title Here — 50-60 chars, primary keyword near start"
slug: "your-post-slug"
date: "YYYY-MM-DD"
category: "AI Automation"
excerpt: "Compelling 150-160 char description with keywords. Accurately summarizes. Ends with a hook."
author: "Skala Nordic"
readingTime: "X min read"
---
```

**Category must be one of:**
- AI Automation
- Data Marketing
- Sales Funnels
- Web Design
- Brand Analytics
- Business Strategy

**Content rules:**
- Length: 1000–1500 words
- Tone: Direct, practical, no corporate fluff. Like the best operator in the room explaining to a peer.
- Structure: One punchy intro, then H2 sections (3–5), then Key Takeaways section
- Use `**bold**` for emphasis on key terms
- Use `*italic*` sparingly for nuance
- Include real-world examples and specific numbers where possible
- End with a CTA linking to `/contact`: `[book a free strategy call](/contact)`
- Internal links: link to service pages where relevant:
  - AI automation → `/ai-automation`
  - Data/analytics → `/data-marketing`
  - Sales funnels → `/sales-funnels`
  - Web design → `/web-design`
  - Brand analytics → `/brand-analytics`

**Full MDX template:**
```mdx
---
title: "{SEO Title}"
slug: "{slug}"
date: "{YYYY-MM-DD}"
category: "{Category}"
excerpt: "{150-160 char excerpt}"
author: "Skala Nordic"
readingTime: "{X} min read"
---

{Opening paragraph — hook the reader, state the problem, include primary keyword.}

## {H2 Section 1}

{Content — 150-200 words. Practical, specific. Include data or examples.}

## {H2 Section 2}

{Content.}

### {Optional H3 subhead}

{Content.}

## {H2 Section 3}

{Content.}

## {H2 Section 4 — optional}

{Content.}

## Key Takeaways

- {Takeaway 1 — specific and actionable}
- {Takeaway 2}
- {Takeaway 3}
- {Takeaway 4}
- {Takeaway 5}

{Closing paragraph with CTA — [book a free strategy call](/contact) or link to relevant service page.}
```

### Step 3 — Push to GitHub

```
TOOL_PLAN:
- tool: github_push_files
  args:
    owner: "{github_username}"
    repo: "skala-nordic"
    branch: "main"
    message: "blog: {post title}"
    files:
      - path: "content/blog/{slug}.mdx"
        content: "{full MDX content}"
```

### Step 4 — Confirm to user

Tell the user:
- Post title
- Live URL: `https://skalanordic.dk/blog/{slug}` (live in ~60s after Netlify build)
- Category and estimated reading time
- Word count

---

## SEO principles to follow

- Title: 50-60 chars, primary keyword in first 3 words
- Excerpt: 150-160 chars, keyword included, ends with implied benefit
- Heading structure: one H1 (the title), multiple H2s, optional H3s
- Primary keyword: 3-5 times in body, naturally placed
- Secondary/related keywords: 5-8 mentions
- First paragraph: includes the primary keyword
- Every H2 should address a real question a prospect would Google

---

## Example commands

```
You:  "write a blog post about why GA4 is better than Universal Analytics for B2B"
Sho:  [researches] → writes 1200-word MDX → pushes to skala-nordic repo → confirms URL
```

```
You:  "blog: how n8n compares to Zapier for complex workflows"
Sho:  [researches] → writes post under Data Marketing category → pushes → confirms
```

```
You:  "write something for the blog about lead scoring with AI"
Sho:  [researches] → Sales Funnels category → writes post → pushes → confirms URL
```

---

## Troubleshooting

- **"Repository not found"** — check GITHUB_TOKEN has write access to the skala-nordic repo
- **"SHA conflict"** — the file already exists; use `github_create_or_update_file` with the current SHA instead
- **Post not live after 2 minutes** — check Netlify dashboard; build may have failed due to MDX syntax error
- **Broken MDX** — make sure frontmatter uses straight quotes, not curly quotes; no unescaped `{` or `}` in content
