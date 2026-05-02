# skills/blog_agent.py
# ─────────────────────────────────────────────────
# GravityClaw skill: full blog publishing pipeline
#
# Reads Google Sheet → researches → writes → publishes
# Responds to these Telegram commands:
#
#   "publish blogs"          → process all pending rows
#   "publish blogs 3"        → process max 3 posts
#   "check blog queue"       → show pending topics
#   "publish topic: <text>"  → publish one specific topic now
#
# Google Sheet structure (exact column order):
#   A: Topic           (e.g. "How n8n reduces operational costs")
#   B: Status          (pending / processing / published / error)
#   C: Angle           (optional — specific focus or hook)
#   D: Category        (optional — overrides auto-detection)
#   E: Published URL   (written back by this agent)
#   F: Published Date  (written back by this agent)
#   G: Notes           (optional — any extra context)
#
# Required env vars (add to your .env):
#   GOOGLE_SHEET_ID
#   PERPLEXITY_API_KEY
#   ANTHROPIC_API_KEY
#   NVIDIA_NGC_API_KEY
#   GITHUB_TOKEN
#   GITHUB_REPO_OWNER
#   GITHUB_REPO_NAME
#   NETLIFY_BUILD_HOOK
#   SITE_URL              (e.g. https://skalanordic.dk)
# ─────────────────────────────────────────────────

import os
import time
from datetime import date
from typing import Optional

# GravityClaw skill imports
from .blog_researcher  import BlogResearcher
from .blog_writer      import BlogWriter
from .github_publisher import GitHubPublisher

# Your existing GravityClaw Google Sheets client
# Adjust this import to match your actual sheets module
from gravityclaw.integrations.google_sheets import SheetsClient


# ── Sheet column indices (0-based) ────────────────
COL_TOPIC    = 0   # A
COL_STATUS   = 1   # B
COL_ANGLE    = 2   # C
COL_CATEGORY = 3   # D
COL_URL      = 4   # E
COL_DATE     = 5   # F
COL_NOTES    = 6   # G


class BlogAgent:
    """
    Orchestrates the full research → write → publish pipeline.
    Designed to be called directly from GravityClaw's
    Telegram command handler.
    """

    def __init__(self):
        self.sheets     = SheetsClient(spreadsheet_id=os.environ["GOOGLE_SHEET_ID"])
        self.researcher = BlogResearcher()
        self.writer     = BlogWriter()
        self.publisher  = GitHubPublisher()

    # ── Main command handler ──────────────────────
    # Wire this into your existing GravityClaw command dispatcher
    def handle_command(self, command: str) -> str:
        """
        Parse a Telegram command string and route to the
        correct action. Returns a response string to send back.

        Usage in your GravityClaw bot:
            from skills.blog_agent import BlogAgent
            agent = BlogAgent()

            @bot.message_handler(func=lambda m: True)
            def handle(message):
                text = message.text.lower().strip()
                if "blog" in text or "publish" in text:
                    response = agent.handle_command(message.text)
                    bot.reply_to(message, response)
        """
        cmd = command.lower().strip()

        if "check blog queue" in cmd or "blog queue" in cmd:
            return self.check_queue()

        if "publish topic:" in cmd:
            topic = command.split(":", 1)[1].strip()
            return self.publish_single_topic(topic)

        if "publish blogs" in cmd:
            # Extract optional number limit: "publish blogs 3"
            parts = cmd.split()
            limit = None
            for part in parts:
                if part.isdigit():
                    limit = int(part)
                    break
            return self.publish_pending(max_posts=limit)

        return (
            "Blog agent commands:\n"
            "• `check blog queue` — see pending topics\n"
            "• `publish blogs` — publish all pending\n"
            "• `publish blogs 3` — publish max 3\n"
            "• `publish topic: <your topic>` — publish one now"
        )

    # ── Check queue ───────────────────────────────
    def check_queue(self) -> str:
        rows    = self.sheets.get_all_rows(sheet_name="Blog Topics")
        pending = [r for r in rows if self._get_cell(r, COL_STATUS) == "pending"]

        if not pending:
            return "✅ No pending blog topics in the queue."

        lines = [f"📋 *{len(pending)} pending blog topics:*\n"]
        for i, row in enumerate(pending[:10], 1):
            topic    = self._get_cell(row, COL_TOPIC)
            angle    = self._get_cell(row, COL_ANGLE)
            category = self._get_cell(row, COL_CATEGORY)
            meta     = " · ".join(filter(None, [angle, category]))
            lines.append(f"{i}. {topic}" + (f"\n   _{meta}_" if meta else ""))

        if len(pending) > 10:
            lines.append(f"\n...and {len(pending) - 10} more")

        return "\n".join(lines)

    # ── Publish all pending ───────────────────────
    def publish_pending(self, max_posts: Optional[int] = None) -> str:
        rows    = self.sheets.get_all_rows(sheet_name="Blog Topics")
        pending = [r for r in rows if self._get_cell(r, COL_STATUS) == "pending"]

        if not pending:
            return "✅ No pending blog topics to publish."

        if max_posts:
            pending = pending[:max_posts]

        total    = len(pending)
        success  = 0
        failed   = 0
        results  = []

        for i, row in enumerate(pending, 1):
            topic    = self._get_cell(row, COL_TOPIC)
            angle    = self._get_cell(row, COL_ANGLE)    or None
            category = self._get_cell(row, COL_CATEGORY) or None
            row_idx  = rows.index(row)

            results.append(f"\n*{i}/{total}* Processing: _{topic}_")

            # Mark as processing so we don't double-publish
            self._update_status(row_idx, "processing")

            result = self._run_pipeline(topic, angle, category)

            if result["success"]:
                success += 1
                self._update_status(row_idx, "published")
                self._update_cells(row_idx, {
                    COL_URL:  result["blog_url"],
                    COL_DATE: date.today().isoformat(),
                })
                results.append(f"  ✅ Published → {result['blog_url']}")
            else:
                failed += 1
                self._update_status(row_idx, "error")
                self._update_cells(row_idx, {
                    COL_NOTES: f"Error: {result['error']}",
                })
                results.append(f"  ❌ Failed: {result['error']}")

            # Small delay between posts to avoid rate limits
            if i < total:
                time.sleep(3)

        summary = (
            f"\n\n📊 *Done: {success} published, {failed} failed*\n"
            f"Netlify is rebuilding — live in ~60 seconds."
        )

        return "\n".join(results) + summary

    # ── Publish a single ad-hoc topic ────────────
    def publish_single_topic(self, topic: str) -> str:
        result = self._run_pipeline(topic, angle=None, category=None)

        if result["success"]:
            # Optionally add to sheet as a record
            try:
                self.sheets.append_row(
                    sheet_name="Blog Topics",
                    values=[
                        topic,
                        "published",
                        "",
                        result.get("category", ""),
                        result["blog_url"],
                        date.today().isoformat(),
                        "Published via ad-hoc command",
                    ]
                )
            except Exception:
                pass  # Sheet append failing shouldn't block the response

            return (
                f"✅ *Published:* {result['title']}\n"
                f"🔗 {result['blog_url']}\n"
                f"🔄 Netlify rebuilding (~60s to go live)"
            )
        else:
            return f"❌ Failed to publish '{topic}'\nError: {result['error']}"

    # ── Core pipeline ─────────────────────────────
    def _run_pipeline(
        self,
        topic:    str,
        angle:    Optional[str],
        category: Optional[str],
    ) -> dict:
        """
        Research → Write → Publish one blog post.
        Returns a result dict with success/error info.
        """
        try:
            # 1. Research
            brief = self.researcher.research(topic, angle, category)

            # 2. Write with NVIDIA Nemotron
            markdown = self.writer.write(brief)

            # 3. Publish to GitHub → Netlify
            pub = self.publisher.publish(
                slug             = brief.suggested_slug,
                markdown_content = markdown,
                title            = brief.suggested_title,
            )

            if pub.success:
                return {
                    "success":   True,
                    "title":     brief.suggested_title,
                    "slug":      brief.suggested_slug,
                    "category":  brief.category,
                    "blog_url":  pub.blog_url,
                    "github_url":pub.github_url,
                }
            else:
                return {"success": False, "error": pub.error}

        except Exception as e:
            return {"success": False, "error": str(e)}

    # ── Sheet helpers ─────────────────────────────
    def _get_cell(self, row: list, col: int) -> str:
        try:
            return str(row[col]).strip()
        except IndexError:
            return ""

    def _update_status(self, row_idx: int, status: str):
        # row_idx is 0-based; sheets API is usually 1-based + header row
        sheet_row = row_idx + 2   # +1 for 0→1 index, +1 for header row
        self.sheets.update_cell(
            sheet_name = "Blog Topics",
            row        = sheet_row,
            col        = COL_STATUS + 1,   # sheets API is 1-based
            value      = status,
        )

    def _update_cells(self, row_idx: int, updates: dict[int, str]):
        sheet_row = row_idx + 2
        for col, value in updates.items():
            self.sheets.update_cell(
                sheet_name = "Blog Topics",
                row        = sheet_row,
                col        = col + 1,
                value      = value,
            )
