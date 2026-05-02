---
name: youtube-scraping
description: How to scrape YouTube video transcripts using Apify via the mcp_call tool
tags: youtube, apify, scraping, transcripts
---

# YouTube Transcript Scraping via Apify

Use the `mcp_call` tool with the `apify-mcp-server` to scrape YouTube transcripts.

## Step-by-step Process

### Step 1: Search for a YouTube scraper actor
```
TOOL_PLAN:
- tool: mcp_call
  args: {"server": "apify-mcp-server", "tool": "search-actors", "arguments": {"keywords": "YouTube transcript", "limit": 5, "offset": 0, "category": ""}}
```

### Step 2: Call the actor to scrape the video
Once you find a suitable actor (e.g. `bernardo/youtube-transcript-scraper` or similar), run it:
```
TOOL_PLAN:
- tool: mcp_call
  args: {"server": "apify-mcp-server", "tool": "call-actor", "arguments": {"actor": "bernardo/youtube-transcript-scraper", "input": {"urls": ["https://www.youtube.com/watch?v=VIDEO_ID"]}, "async": false}}
```

### Step 3: If needed, get the full output
If the actor returns a datasetId, retrieve the full data:
```
TOOL_PLAN:
- tool: mcp_call
  args: {"server": "apify-mcp-server", "tool": "get-actor-output", "arguments": {"datasetId": "THE_DATASET_ID", "offset": 0, "limit": 100}}
```

## Alternative: Use RAG Web Browser
If no YouTube transcript actor is available, use the Apify RAG web browser:
```
TOOL_PLAN:
- tool: mcp_call
  args: {"server": "apify-mcp-server", "tool": "apify-slash-rag-web-browser", "arguments": {"query": "https://www.youtube.com/watch?v=VIDEO_ID", "outputFormats": ["text"]}}
```

## Key Points
- Always use `mcp_call` with `server: "apify-mcp-server"`
- The Apify MCP server exposes tools like: `search-actors`, `call-actor`, `get-actor-output`, `apify-slash-rag-web-browser`
- Use `search-actors` first to find the best actor for the job
- Set `async: false` to wait for results immediately
