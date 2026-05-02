---
name: seo-blog-website
description: Create and deploy a full SEO blog website to GitHub + Netlify from a user prompt
tags: seo, blog, website, github, netlify, deployment
---

# Create & Deploy an SEO Blog Website

This skill creates a complete SEO-optimized static blog website and deploys it via GitHub → Netlify.

## Prerequisites
- User must provide: blog topic/niche, desired style, and optionally a GitHub repo name
- GitHub account must be connected (uses `github_push_files`)
- Netlify MCP server must be running

## Workflow

### Step 1: Gather Requirements
Ask the user for:
- Blog **niche/topic** (e.g., "AI trends", "fitness tips", "tech reviews")
- **Style preference** (modern dark, minimal light, bold & colorful)
- **Repo name** (suggest one like `ai-trends-blog` if not provided)
- **Site title** and **tagline**

### Step 2: Generate the Website Files
Create ALL of the following files:

#### `index.html` — Homepage
```html
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>{Site Title} — {Tagline}</title>
    <meta name="description" content="{Compelling 150-160 char description with keywords}">
    <meta name="robots" content="index, follow">
    <link rel="canonical" href="https://{repo-name}.netlify.app/">
    <!-- Open Graph -->
    <meta property="og:type" content="website">
    <meta property="og:title" content="{Site Title}">
    <meta property="og:description" content="{Description}">
    <meta property="og:url" content="https://{repo-name}.netlify.app/">
    <!-- Twitter Card -->
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="{Site Title}">
    <link rel="stylesheet" href="style.css">
    <!-- Schema.org structured data -->
    <script type="application/ld+json">
    {
        "@context": "https://schema.org",
        "@type": "Blog",
        "name": "{Site Title}",
        "description": "{Description}",
        "url": "https://{repo-name}.netlify.app/"
    }
    </script>
</head>
<body>
    <header>
        <nav>
            <a href="/" class="logo">{Site Title}</a>
            <div class="nav-links">
                <a href="/">Home</a>
                <a href="#posts">Blog</a>
                <a href="#about">About</a>
            </div>
        </nav>
        <div class="hero">
            <h1>{Site Title}</h1>
            <p class="tagline">{Tagline}</p>
        </div>
    </header>
    <main>
        <section id="posts" class="posts-grid">
            <h2>Latest Posts</h2>
            <!-- POSTS_START -->
            <p class="no-posts">Coming soon — stay tuned for our first post!</p>
            <!-- POSTS_END -->
        </section>
        <section id="about">
            <h2>About</h2>
            <p>{Brief about section based on niche}</p>
        </section>
    </main>
    <footer>
        <p>&copy; 2026 {Site Title}. All rights reserved.</p>
    </footer>
</body>
</html>
```

**IMPORTANT**: The `<!-- POSTS_START -->` and `<!-- POSTS_END -->` markers are used by the blog-post skill to inject new post cards.

#### `style.css` — Modern Responsive Design
Generate a premium CSS file with:
- CSS custom properties for theming
- Modern typography (import Google Fonts like Inter or Outfit)
- Responsive grid layout for blog post cards
- Smooth hover animations on post cards
- Dark mode or light mode based on user preference
- Mobile-first responsive design
- Clean, readable typography for article content
- Gradient accents and subtle shadows

#### `robots.txt`
```
User-agent: *
Allow: /
Sitemap: https://{repo-name}.netlify.app/sitemap.xml
```

#### `sitemap.xml`
```xml
<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
    <url>
        <loc>https://{repo-name}.netlify.app/</loc>
        <lastmod>{today's date}</lastmod>
        <changefreq>weekly</changefreq>
        <priority>1.0</priority>
    </url>
    <!-- SITEMAP_ENTRIES -->
</urlset>
```

#### `_headers` (Netlify headers file)
```
/*
  X-Frame-Options: DENY
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin

/style.css
  Cache-Control: public, max-age=31536000
```

### Step 3: Push to GitHub
Use `github_push_files` to push ALL files in a single commit:

```
TOOL_PLAN:
- tool: github_push_files
  args: {"repo": "{repo-name}", "branch": "main", "message": "Initial blog setup: homepage, styles, SEO config", "files": [{"path": "index.html", "content": "..."}, {"path": "style.css", "content": "..."}, {"path": "robots.txt", "content": "..."}, {"path": "sitemap.xml", "content": "..."}, {"path": "_headers", "content": "..."}]}
```

If the repo doesn't exist, create it first:
```
TOOL_PLAN:
- tool: mcp_call
  args: {"server": "github-mcp-server", "tool": "create_repository", "arguments": {"name": "{repo-name}", "description": "{Site description}", "private": false, "autoInit": false}}
```

### Step 4: Deploy to Netlify
Create a new Netlify project linked to the GitHub repo:

```
TOOL_PLAN:
- tool: mcp_call
  args: {"server": "netlify", "tool": "netlify-project-services-updater", "arguments": {"selectSchema": {"operation": "create-new-project"}}}
```

Or deploy directly:
```
TOOL_PLAN:
- tool: mcp_call
  args: {"server": "netlify", "tool": "netlify-deploy-services-updater", "arguments": {"selectSchema": {"operation": "deploy-site", "params": {"deployDirectory": "."}}}}
```

### Step 5: Confirm
Tell the user:
- The GitHub repo URL
- The live Netlify URL
- How to add blog posts (just message you with a topic)

## Key SEO Principles
- Every page must have unique `<title>` and `<meta description>`
- Use semantic HTML (`<article>`, `<header>`, `<nav>`, `<main>`, `<footer>`)
- Include Schema.org structured data
- Ensure all images have alt text
- Keep page load under 2 seconds
- Use descriptive, keyword-rich URLs (`/blog/ai-trends-2026.html`)
