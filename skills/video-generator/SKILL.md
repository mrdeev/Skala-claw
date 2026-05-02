---
name: video-generator
description: >
  Use this skill whenever the user wants to create a faceless video, short-form video, AI video, 
  trending content video, niche video, or any video using AI tools. Trigger this skill when the 
  user says things like "make a video", "create a short video", "generate a faceless video", 
  "make a video about [topic]", "find trending topics for my videos", "create content for [niche]", 
  or any variation of wanting AI-generated video content. Also trigger when the user asks for 
  trending topic research for video creation or content strategy. This skill handles the FULL 
  workflow: interview → trend research → script → video generation via HuggingFace Spaces → delivery.
---

# 🎬 Video Generator Skill

This skill enables your OpenClaw AI agent to create **faceless AI-generated short videos** using
free HuggingFace Spaces. It handles everything: niche research, trend hunting, scripting,
and video generation — with a guided interview before producing anything.

---

## PHASE 1 — Pre-Production Interview

**Never skip this phase.** Before generating anything, ask the user these questions
in a conversational, friendly way. Group them naturally — don't dump them all at once.

### Round 1 — Core Brief (ask all at once)
```
1. What is your niche? (e.g. finance, fitness, AI news, true crime, motivation, cooking, crypto)
2. Do you have a specific topic in mind, or should I research trending topics in your niche?
3. What platform is this video for? (TikTok / YouTube Shorts / Instagram Reels / other)
4. Desired video length? (15s / 30s / 60s)
```

### Round 2 — Style & Voice (ask after Round 1)
```
5. What tone/vibe? (e.g. dramatic, educational, calm, hype/energetic, mysterious, motivational)
6. Should there be voiceover narration, text-on-screen only, or both?
7. Any visual style preference? (cinematic, animated, stock footage, AI-generated scenes)
8. Do you want background music? (yes/no — and any genre preference?)
```

### Round 3 — Optional Deep Dive (only if user wants more control)
```
9. Any specific color palette or aesthetic? (dark/moody, bright/vibrant, minimalist, etc.)
10. Should the video include a call-to-action at the end? If yes, what should it say?
11. Any competitor channels or reference videos for inspiration?
```

**After the interview**, confirm with the user:
> "Here's what I'll create: [brief summary]. Ready to generate?"

---

## PHASE 2 — Trend Research

If the user wants trending topics (or didn't specify a topic), perform research BEFORE scripting.

### Trend Research Strategy

Use web search to find trending topics in the user's niche. Search for:

```
"[niche] trending topics [current month year]"
"[niche] viral videos [platform] [current month year]"
"top [niche] content creators [current month year]"
"[niche] news this week"
```

**Present exactly 5 trending topic options** in this format:

```
🔥 TRENDING TOPICS IN [NICHE] — [Month Year]

1. [Topic Title]
   Why it's trending: [1-2 sentences]
   Video angle: [suggested hook/approach]
   Virality score: ⭐⭐⭐⭐⭐ (estimate based on search volume/recency)

2. [Topic Title]
   ...

[continue for all 5]

Which topic resonates with you? (Pick 1-5 or suggest your own)
```

Read `references/trend-research.md` for niche-specific research tips and sources.

---

## PHASE 3 — Script Generation

Once topic is confirmed, generate a full video script.

### Script Format

```
🎬 VIDEO SCRIPT: [Title]
Platform: [platform] | Duration: [length] | Tone: [tone]

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
⏱ 0:00–0:03 | HOOK
Visual: [describe opening scene/image]
Text on screen: "[hook text — make it scroll-stopping]"
Voiceover: "[hook narration if applicable]"

⏱ 0:03–0:15 | BODY
Visual: [describe scene]
Text on screen: "[key point]"
Voiceover: "[narration]"

[Continue segments until full duration]

⏱ [END] | CALL TO ACTION
Visual: [closing scene]
Text on screen: "[CTA text]"
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

MUSIC SUGGESTION: [genre/mood]
ESTIMATED DURATION: [X seconds]
```

Ask the user to approve or request changes before moving to generation.

---

## PHASE 4 — Video Generation via HuggingFace Spaces

After script approval, guide the user through generating the video using **free HuggingFace Spaces**.

### Tool Selection Logic

Choose the best Space based on the user's needs:

| Need | Recommended HuggingFace Space | URL |
|------|-------------------------------|-----|
| AI video from text prompt | **Wan2.1 Text-to-Video** | `https://huggingface.co/spaces/Wan-AI/Wan2.1-T2V-14B` |
| Image-to-video animation | **Wan2.1 Image-to-Video** | `https://huggingface.co/spaces/Wan-AI/Wan2.1-I2V-14B` |
| Fast short clips | **LTX Video** | `https://huggingface.co/spaces/Lightricks/LTX-Video` |
| Animated/stylized video | **Mochi-1** | `https://huggingface.co/spaces/genmo/mochi-1-preview` |
| Talking head / avatar | **SadTalker** | `https://huggingface.co/spaces/vinthony/SadTalker` |
| Image generation first | **FLUX.1** | `https://huggingface.co/spaces/black-forest-labs/FLUX.1-schnell` |
| Lip sync voiceover | **Wav2Lip** | `https://huggingface.co/spaces/fffiloni/wav2lip-hq` |

Read `references/huggingface-spaces.md` for detailed usage instructions per Space.

### Generation Prompt Engineering

Convert the script into optimized video generation prompts. For each scene segment:

```
🎯 GENERATION PROMPT for [Scene Name]

Primary prompt:
"[detailed visual description], [style keywords], [camera movement], [lighting], 
[quality boosters: cinematic, 4k, sharp, professional]"

Negative prompt (what to avoid):
"blurry, low quality, text, watermark, distorted faces, amateur"

Settings:
- Duration: [X] seconds
- Aspect ratio: [9:16 for TikTok/Reels | 16:9 for YouTube]
- Steps: 30+ for quality
```

### Step-by-Step Generation Instructions

Provide the user with clear click-by-click instructions:

```
📋 HOW TO GENERATE YOUR VIDEO

Step 1: Open [Space URL] in your browser
Step 2: [Space-specific instructions — see references/huggingface-spaces.md]
Step 3: Paste this prompt: [prompt]
Step 4: Set these parameters: [parameters]
Step 5: Click Generate and wait [estimated time]
Step 6: Download your clip
Step 7: [Repeat for additional scenes if needed]

🛠 If the Space is busy (queue), try these alternatives:
  → [Alternative Space 1]
  → [Alternative Space 2]
```

---

## PHASE 5 — Post-Production Guidance

After generation, guide the user on assembling the final video.

### Assembly Tools (Free)
- **CapCut** (mobile/desktop) — best for TikTok/Reels, has AI captions
- **DaVinci Resolve** — professional, free desktop editor
- **Canva Video** — easy drag-and-drop, good for text overlays
- **VEED.io** — browser-based, great for captions + subtitles

### Final Checklist
```
✅ POST-PRODUCTION CHECKLIST

[ ] Clips assembled in correct order
[ ] Transitions added between scenes
[ ] Background music added (volume ~20-30% under voiceover)
[ ] Captions/subtitles added (CapCut auto-caption is great for this)
[ ] Hook text appears within first 1-2 seconds
[ ] CTA visible at the end
[ ] Exported in correct format:
    - TikTok/Reels: MP4, 1080x1920, under 50MB
    - YouTube Shorts: MP4, 1080x1920, under 256MB
[ ] Thumbnail created (for YouTube Shorts)
```

### Caption & Voiceover Tools (Free)
- **ElevenLabs** (elevenlabs.io) — AI voiceover, free tier available
- **Murf.ai** — another AI voice option
- **TikTok's built-in TTS** — if posting directly to TikTok
- **HuggingFace TTS Spaces**: `https://huggingface.co/spaces/hexgrad/Kokoro-TTS`

---

## PHASE 6 — Delivery Summary

End every video generation session with a full summary:

```
🎬 YOUR VIDEO PACKAGE IS READY

📌 Topic: [topic]
🎯 Platform: [platform]  
⏱ Duration: [length]
🎨 Style: [style]

📝 WHAT YOU HAVE:
• Full script with [X] scenes
• [X] optimized generation prompts
• Step-by-step HuggingFace instructions
• Post-production checklist
• Music & voiceover recommendations

🔗 YOUR GENERATION LINKS:
1. [Primary Space URL] — for [main scenes]
2. [Secondary Space URL] — for [other elements]

💡 PRO TIPS FOR THIS VIDEO:
• [Tip 1 specific to their niche/platform]
• [Tip 2 specific to their content style]
• [Tip 3 on maximizing virality for this topic]

Need me to tweak the script, try a different angle, or research more trending topics?
```

---

## Error Handling

| Issue | Solution |
|-------|----------|
| HuggingFace Space is down | Suggest the 2 backup Spaces listed per category |
| Queue is too long | Try at off-peak hours (early morning US time) or use a different Space |
| Video quality is poor | Increase steps to 40+, refine prompt, add quality keywords |
| Wrong aspect ratio | Re-generate with correct ratio setting (9:16 for vertical) |
| User unsatisfied with result | Offer to refine the prompt or try a different Space/approach |

---

## Reference Files

- `references/huggingface-spaces.md` — Detailed per-Space usage guides, tips, known issues
- `references/trend-research.md` — Niche-specific research sources and search strategies
- `references/prompt-templates.md` — Pre-built video generation prompts by niche/style

Read these files when you need deeper guidance on a specific step.
