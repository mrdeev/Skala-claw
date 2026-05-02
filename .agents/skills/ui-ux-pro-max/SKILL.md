---
name: UI/UX Pro Max
description: AI-powered design intelligence toolkit for professional UI/UX design, providing searchable databases of UI styles, color palettes, font pairings, chart types, and UX guidelines.
---

# UI/UX Pro Max — Design Intelligence Toolkit

A comprehensive design system generator and reference tool for creating professional, beautiful UI/UX. **Always use this skill when the user asks you to design, build, create, review, fix, or improve any website, app, landing page, dashboard, or UI component.**

## Prerequisites

Python 3 must be available:
```bash
python3 --version || python --version
```

---

## How to Use This Skill

When user requests UI/UX work (design, build, create, implement, review, fix, improve), follow this workflow:

### Step 1: Analyze User Requirements

Extract key information from user request:
- **Product type**: SaaS, e-commerce, portfolio, dashboard, landing page, etc.
- **Style keywords**: minimal, playful, professional, elegant, dark mode, etc.
- **Industry**: healthcare, fintech, gaming, education, etc.
- **Stack**: React, Vue, Next.js, or default to `html-tailwind`

### Step 2: Generate Design System (REQUIRED)

**Always start with `--design-system`** to get comprehensive recommendations with reasoning:

```bash
python3 skills/ui-ux-pro-max/scripts/search.py "<product_type> <industry> <keywords>" --design-system [-p "Project Name"]
```

This command:
1. Searches 5 domains in parallel (product, style, color, landing, typography)
2. Applies reasoning rules from `ui-reasoning.csv` to select best matches
3. Returns complete design system: pattern, style, colors, typography, effects
4. Includes anti-patterns to avoid

**Example:**
```bash
python3 skills/ui-ux-pro-max/scripts/search.py "beauty spa wellness service elegant" --design-system -p "Serenity Spa"
```

### Step 2b: Persist Design System (Master + Overrides Pattern)

To save the design system for hierarchical retrieval across sessions, add `--persist`:

```bash
python3 skills/ui-ux-pro-max/scripts/search.py "<query>" --design-system --persist -p "Project Name"
```

This creates:
- `design-system/MASTER.md` — Global Source of Truth with all design rules
- `design-system/pages/` — Folder for page-specific overrides

### Step 3: Supplement with Detailed Searches (as needed)

After getting the design system, use domain searches for additional details:

```bash
python3 skills/ui-ux-pro-max/scripts/search.py "<keyword>" --domain <domain> [-n <max_results>]
```

| Need | Domain | Example |
|------|--------|---------|
| More style options | `style` | `--domain style "glassmorphism dark"` |
| Chart recommendations | `chart` | `--domain chart "real-time dashboard"` |
| UX best practices | `ux` | `--domain ux "animation accessibility"` |
| Alternative fonts | `typography` | `--domain typography "elegant luxury"` |
| Landing structure | `landing` | `--domain landing "hero social-proof"` |

### Step 4: Stack Guidelines (Default: html-tailwind)

```bash
python3 skills/ui-ux-pro-max/scripts/search.py "<keyword>" --stack html-tailwind
```

Available stacks: `html-tailwind`, `react`, `nextjs`, `vue`, `svelte`, `swiftui`, `react-native`, `flutter`, `shadcn`, `jetpack-compose`

---

## Search Reference

### Available Domains

| Domain | Use For | Example Keywords |
|--------|---------|------------------|
| `product` | Product type recommendations | SaaS, e-commerce, portfolio, healthcare |
| `style` | UI styles, colors, effects | glassmorphism, minimalism, dark mode |
| `typography` | Font pairings, Google Fonts | elegant, playful, professional, modern |
| `color` | Color palettes by product type | saas, ecommerce, healthcare, beauty |
| `landing` | Page structure, CTA strategies | hero, testimonial, pricing, social-proof |
| `chart` | Chart types, library recommendations | trend, comparison, timeline, funnel |
| `ux` | Best practices, anti-patterns | animation, accessibility, z-index, loading |

---

## Common Rules for Professional UI

### Icons & Visual Elements
- **No emoji icons** — Use SVG icons (Heroicons, Lucide, Simple Icons)
- **Stable hover states** — Use color/opacity transitions, not scale transforms that shift layout
- **Correct brand logos** — Research official SVG from Simple Icons
- **Consistent icon sizing** — Use fixed viewBox (24x24)

### Interaction & Cursor
- **cursor-pointer** on all clickable/hoverable elements
- **Hover feedback** — color, shadow, or border changes
- **Smooth transitions** — `transition-colors duration-200`

### Light/Dark Mode Contrast
- Light mode text: `#0F172A` (slate-900) minimum
- Glass cards light mode: `bg-white/80` or higher opacity
- Borders visible in both modes

### Layout & Spacing
- Floating navbar with `top-4 left-4 right-4` spacing
- Account for fixed navbar height in content padding
- Consistent max-width across sections

---

## Pre-Delivery Checklist

- [ ] No emojis as icons (SVG instead)
- [ ] All icons from consistent set (Heroicons/Lucide)
- [ ] Hover states don't cause layout shift
- [ ] All clickable elements have `cursor-pointer`
- [ ] Light/dark mode text has sufficient contrast
- [ ] Responsive at 375px, 768px, 1024px, 1440px
- [ ] No horizontal scroll on mobile
- [ ] All images have alt text
- [ ] `prefers-reduced-motion` respected
