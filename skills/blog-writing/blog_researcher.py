# skills/blog_researcher.py
# ─────────────────────────────────────────────────
# GravityClaw skill: research a blog topic using
# Perplexity API → returns a structured brief dict
# that blog_writer.py consumes.
#
# Required env vars:
#   PERPLEXITY_API_KEY
#   ANTHROPIC_API_KEY   (for brief extraction only)
# ─────────────────────────────────────────────────

import os
import json
import requests
import anthropic
from dataclasses import dataclass, field
from typing import Optional


@dataclass
class ResearchBrief:
    topic:            str
    angle:            str
    key_points:       list[str]
    statistics:       list[str]
    sources:          list[str]
    suggested_title:  str
    suggested_slug:   str
    category:         str
    raw_research:     str   # full Perplexity text — passed to writer


class BlogResearcher:
    """
    Researches a topic with Perplexity (live web access),
    then uses Claude to extract a clean structured brief.
    """

    PERPLEXITY_URL = "https://api.perplexity.ai/chat/completions"
    PERPLEXITY_MODEL = "llama-3.1-sonar-large-128k-online"

    def __init__(self):
        self.perplexity_key = os.environ["PERPLEXITY_API_KEY"]
        self.claude         = anthropic.Anthropic(
            api_key=os.environ["ANTHROPIC_API_KEY"]
        )

    # ── Public entry point ────────────────────────
    def research(
        self,
        topic:    str,
        angle:    Optional[str] = None,
        category: Optional[str] = None,
    ) -> ResearchBrief:
        print(f"[researcher] 🔍 Researching: {topic}")
        raw   = self._perplexity_search(topic, angle)
        brief = self._extract_brief(topic, angle, category, raw)
        print(f"[researcher] ✓ Brief ready: {brief.suggested_title}")
        return brief

    # ── Step 1: Perplexity deep search ────────────
    def _perplexity_search(self, topic: str, angle: Optional[str]) -> str:
        angle_line = f"Focus specifically on: {angle}" if angle else ""

        prompt = f"""Research this blog topic for a professional AI automation 
agency blog (Skala Nordic, Copenhagen).

Topic: {topic}
{angle_line}

Provide:
1. Current state / what's happening in 2025
2. Key statistics and data points with sources
3. Core concepts and frameworks
4. Real-world business examples
5. Common challenges businesses face
6. Practical, actionable insights

Be specific. Cite sources. Prioritise insights valuable to 
founders, operators, and marketing leaders."""

        resp = requests.post(
            self.PERPLEXITY_URL,
            headers={
                "Authorization": f"Bearer {self.perplexity_key}",
                "Content-Type": "application/json",
            },
            json={
                "model":           self.PERPLEXITY_MODEL,
                "messages": [
                    {
                        "role": "system",
                        "content": (
                            "You are a research assistant for Skala Nordic, "
                            "an AI automation agency. Research will be used "
                            "to write authoritative blog posts for business owners."
                        ),
                    },
                    {"role": "user", "content": prompt},
                ],
                "max_tokens":        4000,
                "temperature":       0.2,
                "return_citations":  True,
            },
            timeout=60,
        )
        resp.raise_for_status()
        return resp.json()["choices"][0]["message"]["content"]

    # ── Step 2: Extract structured brief via Claude ─
    def _extract_brief(
        self,
        topic:        str,
        angle:        Optional[str],
        category:     Optional[str],
        raw_research: str,
    ) -> ResearchBrief:

        prompt = f"""Extract a structured blog brief from this research.

TOPIC: {topic}
ANGLE: {angle or "General overview"}
PREFERRED CATEGORY: {category or "auto-detect"}

RESEARCH:
{raw_research}

Return ONLY a valid JSON object — no markdown, no extra text:
{{
  "angle":            "the compelling specific angle for this post",
  "key_points":       ["point 1", "point 2", "point 3", "point 4", "point 5"],
  "statistics":       ["stat + source 1", "stat + source 2", "stat + source 3"],
  "sources":          ["https://...", "https://..."],
  "suggested_title":  "SEO-optimised title (max 65 chars)",
  "suggested_slug":   "url-friendly-slug",
  "category":         "AI Automation | Data Marketing | Sales Funnels | Web Design | Brand Analytics | Business Strategy"
}}"""

        msg = self.claude.messages.create(
            model="claude-haiku-4-5-20251001",   # fast + cheap for extraction
            max_tokens=800,
            messages=[{"role": "user", "content": prompt}],
        )

        raw_json = msg.content[0].text.strip()
        # Strip markdown fences if model added them
        if raw_json.startswith("```"):
            raw_json = raw_json.split("```")[1]
            if raw_json.startswith("json"):
                raw_json = raw_json[4:]

        data = json.loads(raw_json)

        return ResearchBrief(
            topic           = topic,
            angle           = data.get("angle", ""),
            key_points      = data.get("key_points", []),
            statistics      = data.get("statistics", []),
            sources         = data.get("sources", []),
            suggested_title = data.get("suggested_title", topic),
            suggested_slug  = data.get("suggested_slug", topic.lower().replace(" ", "-")),
            category        = data.get("category", category or "Business Strategy"),
            raw_research    = raw_research,
        )
