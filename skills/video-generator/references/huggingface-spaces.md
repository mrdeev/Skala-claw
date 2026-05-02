# HuggingFace Spaces — Video Generation Reference

Detailed usage instructions for each recommended Space. Read the relevant section
when guiding a user through generation for a specific tool.

---

## Wan2.1 Text-to-Video (Best Overall)
**URL:** https://huggingface.co/spaces/Wan-AI/Wan2.1-T2V-14B  
**Best for:** High-quality cinematic clips from text description  
**Output:** 5–10 second clips, 720p  
**Wait time:** 3–10 mins (queue-dependent)

### How to Use
1. Open the Space URL
2. In the **Prompt** box, paste your visual description
3. Set **Resolution**: 720x1280 (vertical) for short-form
4. Set **Number of frames**: 81 (≈5s) or 121 (≈8s)
5. **Guidance scale**: 7.5 (default is fine)
6. Click **Generate**
7. Download the `.mp4` when done

### Prompt Tips
- Start with the main subject: "A close-up of..."
- Add environment: "...in a dark moody office with neon lighting"
- Add camera: "slow zoom in", "pan left", "static shot"
- Add quality: "cinematic, 4K, sharp focus, professional"
- Keep under 200 words

### Known Issues
- Long queue times during US peak hours (2pm–10pm EST)
- Sometimes generates duplicate frames — regenerate if this happens

---

## LTX Video (Fastest)
**URL:** https://huggingface.co/spaces/Lightricks/LTX-Video  
**Best for:** Quick clips, iteration, testing prompts  
**Output:** 3–5 second clips, 512p–768p  
**Wait time:** 1–3 mins

### How to Use
1. Open the Space URL
2. Enter your text prompt
3. Select **Width**: 512 or 768, **Height**: 896 or 1344 (for vertical)
4. **Num frames**: 97 for ~5 seconds
5. Click **Generate**

### Prompt Tips
- More concise prompts work better here
- Good for: "person walking in forest, golden hour, cinematic"
- Less good for: complex multi-element scenes

---

## Mochi-1 (Stylized/Animated)
**URL:** https://huggingface.co/spaces/genmo/mochi-1-preview  
**Best for:** Smooth motion, artistic/stylized looks, animated feel  
**Output:** 5s clips  
**Wait time:** 5–15 mins

### How to Use
1. Open the Space
2. Enter prompt (keep it simple, motion-focused)
3. Run with default settings
4. Download output

### Prompt Tips
- Focus on describing motion: "flowing water", "leaves falling", "camera pulling back"
- Works great for abstract/atmospheric intros
- Example: "golden particles floating in dark space, slow drift, ethereal, cinematic"

---

## SadTalker (Talking Avatar)
**URL:** https://huggingface.co/spaces/vinthony/SadTalker  
**Best for:** Animated talking head from a single photo + audio  
**Output:** Video of an image "talking" your script  
**Wait time:** 2–5 mins

### How to Use
1. Upload a **portrait photo** (AI-generated face works great — use FLUX first)
2. Upload an **audio file** of your voiceover (MP3/WAV)
3. Set **Pose Style**: 0 for subtle movement
4. Click **Generate**

### Workflow for Faceless Avatar Videos
1. Generate a face with FLUX.1: "professional portrait, neutral expression, studio lighting"
2. Record/generate voiceover with ElevenLabs or Kokoro-TTS
3. Feed both into SadTalker
4. Result: a realistic-looking talking head that's 100% AI

---

## FLUX.1 Schnell (Image Generation)
**URL:** https://huggingface.co/spaces/black-forest-labs/FLUX.1-schnell  
**Best for:** Generating background images or avatar photos to animate  
**Output:** High-quality images  
**Wait time:** 30 seconds

### How to Use
1. Enter image description
2. Set width/height (1080x1920 for vertical)
3. Generate, download PNG

### Use Cases in Video Workflow
- Generate thumbnail images
- Create scene backgrounds to animate with Wan2.1 I2V
- Create avatar face for SadTalker

---

## Kokoro TTS (AI Voiceover — Free)
**URL:** https://huggingface.co/spaces/hexgrad/Kokoro-TTS  
**Best for:** Free AI voiceover for narration  
**Output:** MP3 audio  
**Wait time:** Under 1 min

### How to Use
1. Paste your voiceover script into the text box
2. Select a voice (try "af_heart" for warm female, "am_michael" for male)
3. Set speed: 0.9 for natural pacing
4. Generate and download MP3

### Tips
- Break long scripts into 30s chunks for best quality
- Add commas for natural pauses
- Works great as input for SadTalker

---

## Wav2Lip (Lip Sync)
**URL:** https://huggingface.co/spaces/fffiloni/wav2lip-hq  
**Best for:** Syncing any video with new audio (lip sync)  
**Output:** Video with synced lips  
**Wait time:** 3–8 mins

### How to Use
1. Upload a video (face must be visible and relatively still)
2. Upload your audio file
3. Click Run
4. Download result

---

## Backup Spaces (Use when primary is down)

| Primary | Backup 1 | Backup 2 |
|---------|----------|----------|
| Wan2.1 T2V | LTX Video | Mochi-1 |
| Kokoro TTS | `spaces/innoai/Edge-TTS-Text-to-Speech` | ElevenLabs.io |
| FLUX.1 | `spaces/multimodalart/flux-lora-lab` | Canva AI Image |
| SadTalker | `spaces/KwaiVGI/LivePortrait` | D-ID (paid) |

---

## General HuggingFace Tips

- **Duplicate the Space** to your own HF account for priority queue (free)
- **Use at off-peak hours**: Best times are 6am–12pm EST
- **GPU upgrade**: Some Spaces offer paid GPU — worth it for urgent projects
- **Space sleeping**: If a Space shows "Building" or "Sleeping", click the Space and wait 2 mins for it to wake up
- **ZeroGPU Spaces**: These share GPU time — expect variable wait times
