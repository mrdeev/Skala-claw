---
name: seo-blog-post
description: Generate and deploy an SEO-optimized blog post to an existing blog site via GitHub
tags: seo, blog, post, content, github, deployment
---

# Generate & Deploy an SEO Blog Post

This skill generates an SEO-optimized blog post and deploys it to an existing blog site on GitHub → Netlify.

## Prerequisites
- Blog website must already be deployed (see `seo-blog-website` skill)
- User must provide: the blog topic/idea
- User should provide (or you ask): the GitHub repo name where the blog lives

## Workflow

### Step 1: Research the Topic
Use web search to gather current information:

```
TOOL_PLAN:
- tool: web_search
  args: {"query": "{user's topic} latest trends 2026"}
```

This gives you:
- Current data and statistics to reference
- Related keywords to include naturally
- Angle for the article

### Step 2: Generate the Blog Post HTML

Create a file at `blog/{slug}.html` where `{slug}` is a URL-friendly version of the title (e.g., `ai-trends-reshaping-2026.html`).

```html
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>{SEO Title — 50-60 chars, include primary keyword}</title>
    <meta name="description" content="{Compelling 150-160 char description with keywords}">
    <meta name="robots" content="index, follow">
    <link rel="canonical" href="https://{repo-name}.netlify.app/blog/{slug}.html">
    <!-- Open Graph -->
    <meta property="og:type" content="article">
    <meta property="og:title" content="{Title}">
    <meta property="og:description" content="{Description}">
    <meta property="og:url" content="https://{repo-name}.netlify.app/blog/{slug}.html">
    <!-- Twitter Card -->
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="{Title}">
    <link rel="stylesheet" href="../style.css">
    <!-- Schema.org Article structured data -->
    <script type="application/ld+json">
    {
        "@context": "https://schema.org",
        "@type": "Article",
        "headline": "{Title}",
        "description": "{Description}",
        "datePublished": "{YYYY-MM-DD}",
        "dateModified": "{YYYY-MM-DD}",
        "author": {
            "@type": "Person",
            "name": "{Author Name or Blog Name}"
        },
        "publisher": {
            "@type": "Organization",
            "name": "{Blog Name}"
        },
        "mainEntityOfPage": {
            "@type": "WebPage",
            "@id": "https://{repo-name}.netlify.app/blog/{slug}.html"
        }
    }
    </script>
</head>
<body>
    <header>
        <nav>
            <a href="/" class="logo">{Blog Name}</a>
            <div class="nav-links">
                <a href="/">Home</a>
                <a href="/#posts">Blog</a>
            </div>
        </nav>
    </header>
    <main>
        <article class="blog-post">
            <div class="post-meta">
                <time datetime="{YYYY-MM-DD}">{Month DD, YYYY}</time>
                <span class="reading-time">{X} min read</span>
            </div>
            <h1>{Article Title}</h1>
            
            <!-- Article content with proper heading hierarchy -->
            <p class="intro">{Engaging intro paragraph that hooks the reader}</p>
            
            <h2>{Section 1 Title}</h2>
            <p>{Content with naturally placed keywords}</p>
            
            <h2>{Section 2 Title}</h2>
            <p>{Content with data, examples, insights}</p>

            <h2>{Section 3 Title}</h2>
            <p>{Content}</p>
            
            <!-- Continue with 4-6 H2 sections for a 1000-1500 word post -->
            
            <h2>Key Takeaways</h2>
            <ul>
                <li>{Takeaway 1}</li>
                <li>{Takeaway 2}</li>
                <li>{Takeaway 3}</li>
            </ul>
        </article>
    </main>
    <footer>
        <p>&copy; 2026 {Blog Name}. All rights reserved.</p>
    </footer>
</body>
</html>
```

### Step 3: Update the Homepage Index

Fetch the current `index.html` from the repo, then add a new post card between `<!-- POSTS_START -->` and `<!-- POSTS_END -->`:

First, get the current index:
```
TOOL_PLAN:
- tool: github_get_file
  args: {"repo": "{repo-name}", "path": "index.html"}
```

Then insert a new post card after `<!-- POSTS_START -->` (remove the "Coming soon" message if it's the first post):

```html
<a href="blog/{slug}.html" class="post-card">
    <div class="post-card-content">
        <time datetime="{YYYY-MM-DD}">{Month DD, YYYY}</time>
        <h3>{Post Title}</h3>
        <p>{Brief 1-2 sentence excerpt}</p>
    </div>
</a>
```

**IMPORTANT**: New posts go at the TOP (right after `<!-- POSTS_START -->`), so the latest post appears first.

### Step 4: Update the Sitemap

Fetch current `sitemap.xml` and add a new entry before `<!-- SITEMAP_ENTRIES -->`:

```xml
<url>
    <loc>https://{repo-name}.netlify.app/blog/{slug}.html</loc>
    <lastmod>{YYYY-MM-DD}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.8</priority>
</url>
```

### Step 5: Push All Changes to GitHub

Push ALL modified files in a single commit:

```
TOOL_PLAN:
- tool: github_push_files
  args: {"repo": "{repo-name}", "branch": "main", "message": "New post: {Post Title}", "files": [{"path": "blog/{slug}.html", "content": "..."}, {"path": "index.html", "content": "{updated index}"}, {"path": "sitemap.xml", "content": "{updated sitemap}"}]}
```

### Step 6: Confirm to User
Tell the user:
- Post title and URL
- That it's live (auto-deployed via Netlify)
- Brief SEO summary (target keyword, word count, reading time)

## SEO Content Guidelines

### Title Rules
- 50-60 characters max
- Primary keyword near the beginning
- Action-oriented or curiosity-driven
- Examples: "5 AI Trends Reshaping Business in 2026", "How GPT-5 Changes Everything"

### Content Rules
- **Length**: 1000-1500 words minimum for SEO value
- **Heading structure**: One H1, multiple H2s, optional H3s under H2s
- **Keywords**: Include primary keyword 3-5 times naturally, plus 5-8 related keywords
- **First paragraph**: Hook the reader, mention the primary keyword
- **Internal links**: Link to other posts on the same blog when relevant
- **External references**: Cite credible sources for claims and data
- **Readability**: Short paragraphs (2-3 sentences), bullet points, clear language
- **Call to action**: End with a question or prompt to encourage engagement

### Meta Description Rules
- 150-160 characters
- Include the primary keyword
- Compelling and click-worthy
- Accurately summarize the content
- Include a call to action when possible

### URL Slug Rules
- All lowercase, hyphens between words
- 3-5 words maximum
- Include the primary keyword
- No stop words (a, the, is, etc.)
- Examples: `ai-trends-2026.html`, `gpt5-business-impact.html`
