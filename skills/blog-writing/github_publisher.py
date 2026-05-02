# skills/github_publisher.py
# ─────────────────────────────────────────────────
# GravityClaw skill: commit a .md blog post to
# GitHub via REST API, then trigger Netlify rebuild.
#
# Uses GitHub REST API directly — no git CLI needed.
# Netlify auto-deploys when it detects the new commit.
#
# Required env vars:
#   GITHUB_TOKEN          (Personal Access Token, repo scope)
#   GITHUB_REPO_OWNER     (your GitHub username)
#   GITHUB_REPO_NAME      (e.g. "skala-nordic")
#   NETLIFY_BUILD_HOOK    (from Netlify → Build hooks)
# ─────────────────────────────────────────────────

import os
import base64
import requests
from dataclasses import dataclass
from datetime import datetime


@dataclass
class PublishResult:
    success:      bool
    slug:         str
    github_url:   str    # link to the committed file on GitHub
    blog_url:     str    # live URL on the site
    commit_sha:   str
    error:        str = ""


class GitHubPublisher:
    """
    Commits a markdown blog post to GitHub and triggers
    a Netlify rebuild via build hook webhook.
    """

    GITHUB_API = "https://api.github.com"

    def __init__(self):
        self.token        = os.environ["GITHUB_TOKEN"]
        self.owner        = os.environ["GITHUB_REPO_OWNER"]
        self.repo         = os.environ["GITHUB_REPO_NAME"]
        self.build_hook   = os.environ["NETLIFY_BUILD_HOOK"]
        self.site_url     = os.environ.get("SITE_URL", "https://skalanordic.dk")

        self.headers = {
            "Authorization": f"Bearer {self.token}",
            "Accept":        "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
        }

    # ── Public entry point ────────────────────────
    def publish(self, slug: str, markdown_content: str,
                title: str = "") -> PublishResult:
        """
        Commit a .md file to content/blog/ and trigger Netlify.

        Args:
            slug:             URL slug (used as filename)
            markdown_content: Full .md string including frontmatter
            title:            Post title (for commit message)
        """
        filename  = f"{slug}.md"
        file_path = f"content/blog/{filename}"

        print(f"[publisher] 📤 Publishing: {file_path}")

        try:
            # Check if file already exists (needed for update vs create)
            existing_sha = self._get_file_sha(file_path)

            # Commit the file
            commit_result = self._commit_file(
                path      = file_path,
                content   = markdown_content,
                message   = f"blog: publish '{title or slug}'",
                sha       = existing_sha,
            )

            commit_sha = commit_result["commit"]["sha"]
            github_url = (
                f"https://github.com/{self.owner}/{self.repo}"
                f"/blob/main/{file_path}"
            )
            blog_url = f"{self.site_url}/blog/{slug}"

            print(f"[publisher] ✓ Committed: {commit_sha[:8]}")

            # Trigger Netlify rebuild
            self._trigger_netlify()

            return PublishResult(
                success    = True,
                slug       = slug,
                github_url = github_url,
                blog_url   = blog_url,
                commit_sha = commit_sha,
            )

        except Exception as e:
            print(f"[publisher] ❌ Error: {e}")
            return PublishResult(
                success    = False,
                slug       = slug,
                github_url = "",
                blog_url   = "",
                commit_sha = "",
                error      = str(e),
            )

    # ── GitHub: get existing file SHA (for updates) ─
    def _get_file_sha(self, path: str) -> str | None:
        """Returns the blob SHA if file exists, None if it doesn't."""
        url = f"{self.GITHUB_API}/repos/{self.owner}/{self.repo}/contents/{path}"
        resp = requests.get(url, headers=self.headers)
        if resp.status_code == 200:
            return resp.json().get("sha")
        return None   # file doesn't exist yet → new file

    # ── GitHub: create or update file ─────────────
    def _commit_file(
        self,
        path:    str,
        content: str,
        message: str,
        sha:     str | None = None,
    ) -> dict:
        """PUT to GitHub contents API — creates or updates a file."""
        url = f"{self.GITHUB_API}/repos/{self.owner}/{self.repo}/contents/{path}"

        # GitHub requires base64-encoded content
        encoded = base64.b64encode(content.encode("utf-8")).decode("utf-8")

        payload: dict = {
            "message": message,
            "content": encoded,
            "branch":  "main",
            "committer": {
                "name":  "GravityClaw",
                "email": "gravityclaw@skalanordic.dk",
            },
        }

        # If updating an existing file, SHA is required
        if sha:
            payload["sha"] = sha

        resp = requests.put(url, headers=self.headers, json=payload)
        resp.raise_for_status()
        return resp.json()

    # ── Netlify: trigger rebuild ───────────────────
    def _trigger_netlify(self):
        """POST to Netlify build hook — triggers a new deploy."""
        print("[publisher] 🔄 Triggering Netlify rebuild...")
        resp = requests.post(self.build_hook, timeout=10)
        if resp.status_code in (200, 201):
            print("[publisher] ✓ Netlify build triggered (~60s to deploy)")
        else:
            print(f"[publisher] ⚠️  Netlify hook returned {resp.status_code}")

    # ── Utility: check deploy status ──────────────
    def get_latest_deploy_status(self) -> str:
        """
        Check Netlify deploy status via API.
        Requires NETLIFY_SITE_ID and NETLIFY_API_TOKEN env vars.
        Optional — only needed if you want GravityClaw to report deploy status.
        """
        site_id   = os.environ.get("NETLIFY_SITE_ID", "")
        api_token = os.environ.get("NETLIFY_API_TOKEN", "")

        if not site_id or not api_token:
            return "Deploy triggered — check app.netlify.com for status"

        url = f"https://api.netlify.com/api/v1/sites/{site_id}/deploys?per_page=1"
        resp = requests.get(
            url,
            headers={"Authorization": f"Bearer {api_token}"},
            timeout=10,
        )
        if resp.status_code != 200:
            return "Could not fetch deploy status"

        deploy = resp.json()[0]
        state  = deploy.get("state", "unknown")
        emoji  = {"ready": "✅", "building": "🔄", "error": "❌"}.get(state, "⏳")
        return f"{emoji} Netlify deploy: {state}"
