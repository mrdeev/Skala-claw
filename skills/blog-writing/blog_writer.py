# skills/blog_writer.py
# ─────────────────────────────────────────────────
# GravityClaw skill: write a full blog post using
# NVIDIA NGC API → nvidia/llama-3.3-nemotron-super-49b-v1
#
# Takes a ResearchBrief → returns a complete .md file
# string ready to commit to GitHub.
#
# Required env vars:
#   NVIDIA_NGC_API_KEY
# ─────────────────────────────────────────────────

import os
import re
from datetime import date
from openai import OpenAI   # NVIDIA NGC is OpenAI-compatible
from .blog_researcher import ResearchBrief


class BlogWriter:
    """
    Writes a complete, publication-ready blog post in Markdown
    using NVIDIA NGC's Nemotron 49B model.

    The output includes full frontmatter so Next.js can
    parse it directly with gray-matter.
    """

    NGC_BASE_URL = "https://integrate.api.nvidia.com/v1"
    MODEL        = "nvidia/llama-3.3-nemotron-super-49b-v1"

    # Skala Nordic voice guidelines fed to Nemotron
    SYSTEM_PROMPT = """You are a senior content strategist and writer for 
Skala Nordic, an AI automation agency based in Copenhagen, Denmark.

BRAND VOICE:
- Direct and authoritative — no fluff, no filler sentences
- Technically precise but accessible to non-developers
- Uses concrete examples and specific numbers over vague claims
- Slightly contrarian — challenges assumptions business owners hold
- Confident without being arrogant
- First person perspective from Noor (founder)

WRITING RULES:
- Never start a section with "In today's..."
- Never use "game-changer", "revolutionary", "cutting-edge", "leverage" as a verb
- Always lead with the problem before the solution
- Use short paragraphs (2-4 sentences max)
- Real examples beat hypotheticals every time
- End with a specific, actionable takeaway

AUDIENCE: Founders, operators, and marketing leads at SMEs in Scandinavia 
and Europe who are evaluating AI automation for their business."""

    def __init__(self):
        self.client = OpenAI(
            base_url=self.NGC_BASE_URL,
            api_key=os.environ["NVIDIA_NGC_API_KEY"],
        )

    # ── Public entry point ────────────────────────
    def write(self, brief: ResearchBrief, author: str = "Noor") -> str:
        """
        Write a full blog post from a ResearchBrief.
        Returns the complete .md file string including frontmatter.
        """
        print(f"[writer] ✍️  Writing: {brief.suggested_title}")

        post_body = self._write_post(brief)
        markdown   = self._wrap_frontmatter(brief, post_body, author)

        word_count = len(post_body.split())
        print(f"[writer] ✓ Written: {word_count} words")

        return markdown

    # ── Step 1: Write the post body ───────────────
    def _write_post(self, brief: ResearchBrief) -> str:

        stats_block = "\n".join(f"- {s}" for s in brief.statistics)
        points_block = "\n".join(f"- {p}" for p in brief.key_points)

        prompt = f"""Write a complete, publication-ready blog post.

TITLE: {brief.suggested_title}
ANGLE: {brief.angle}
CATEGORY: {brief.category}

KEY POINTS TO COVER:
{points_block}

STATISTICS AND DATA TO USE (integrate naturally, don't list them):
{stats_block}

RESEARCH CONTEXT (use as background, don't copy verbatim):
{brief.raw_research[:3000]}

STRUCTURE REQUIREMENTS:
1. Opening hook (1-2 paragraphs) — lead with the problem or a surprising insight
2. 3-5 H2 sections covering the key points in depth
3. At least one H3 subsection inside a major section
4. A "What this means for your business" or practical application section
5. Closing paragraph with a clear, specific call to action

LENGTH: 900-1200 words

FORMAT: Pure markdown. Use ## for H2, ### for H3.
Do NOT include the title (H1) — that comes from frontmatter.
Do NOT include a "conclusion" heading — just end naturally.

Write the post now:"""

        response = self.client.chat.completions.create(
            model=self.MODEL,
            messages=[
                {"role": "system", "content": self.SYSTEM_PROMPT},
                {"role": "user",   "content": prompt},
            ],
            temperature=0.7,    # slightly creative for writing
            top_p=0.9,
            max_tokens=2000,
        )

        return response.choices[0].message.content.strip()

    # ── Step 2: Wrap with Next.js frontmatter ─────
    def _wrap_frontmatter(
        self,
        brief:  ResearchBrief,
        body:   str,
        author: str,
    ) -> str:
        today = date.today().isoformat()

        # Generate excerpt from first paragraph of body
        first_para = ""
        for line in body.split("\n"):
            line = line.strip()
            if line and not line.startswith("#"):
                # Strip markdown formatting for excerpt
                first_para = re.sub(r"\*\*(.+?)\*\*", r"\1", line)
                first_para = re.sub(r"\*(.+?)\*", r"\1", first_para)
                first_para = first_para[:160] + "..." if len(first_para) > 160 else first_para
                break

        frontmatter = f"""---
title: "{brief.suggested_title}"
slug: "{brief.suggested_slug}"
date: "{today}"
excerpt: "{first_para}"
category: "{brief.category}"
author: "{author}"
status: "published"
coverImage: ""
tags: [{', '.join(f'"{p.split()[0]}"' for p in brief.key_points[:3])}]
---"""

        return f"{frontmatter}\n\n{body}"
