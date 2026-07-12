# DESIGN.md — Shortlist Companion visual contract

Machine-readable design tokens + guardrails. Every Claude-driven UI build **reads this file and uses only these token references** — no ad-hoc colors, no generic-AI defaults. Adapted from the `awesome-design-md` workflow; enforcement discipline from `ui-ux-pro-max-skill`.

## Identity

A calm, credible "reading room" for someone being judged. Not a flashy SaaS. The emotional target: *a senior screener sat down with your resume and is being honest with you.* Trust > dazzle. The one moment of delight is the **why-diff reveal** — the shareable artifact.

Sibling to CodeJunction's dark "signal-room" aesthetic; shares the ember accent so the portfolio feels coherent, but calmer and more editorial (this is a document tool, not a game).

```yaml
tokens:
  color:
    # Dark elevation model (Linear-style): deepest surface is NOT pure black.
    canvas:        "#0d0f12"   # app background
    surface_1:     "#14171c"   # cards
    surface_2:     "#1b1f26"   # raised (modals, active rows)
    surface_3:     "#232830"   # hover
    border:        "#2a3038"   # hairline borders instead of drop shadows
    text_primary:  "#e8eaed"
    text_secondary:"#9aa3ad"
    text_muted:    "#5f6873"
    # One scarce accent — ember. Use sparingly: primary action, active state, the reveal.
    accent:        "#ff6b2c"
    accent_dim:    "#c2521f"
    # Semantic (score/status) — muted, not candy.
    good:          "#3fb950"   # met / high score
    warn:          "#d29922"   # partial / mid score
    bad:           "#e5534b"   # missing / low score / red flag
  typography:
    display:  "'Fraunces', Georgia, serif"      # editorial headings — the 'read by a human' feel
    body:     "'Inter', system-ui, sans-serif"
    mono:     "'JetBrains Mono', monospace"      # scores, diffs, code-like content
    features: "'ss03' on Inter; 'tnum' tabular figures on ALL numeric/score cells"
  radius:   { sm: 6px, md: 10px, lg: 16px }
  space:    { unit: 4px }   # 4px base scale
  motion:   { fast: 120ms, base: 200ms, reveal: 420ms; respect prefers-reduced-motion }
```

## Component guidance

- **Score cards**: surface_1, hairline border, big tabular-figure score in mono, band descriptor in body, evidence quote in muted italic. Score color from semantic scale.
- **Why-diff (the hero)**: two columns — Before (text_muted, struck feel) → After (text_primary). The "Why" line in accent-dim. `[[ASK: …]]` placeholders render as an inline ember chip, clearly not-final. This view must be **screenshot-beautiful** — it's the growth loop.
- **JD tracker board**: columns = status stages; cards from `status.yaml`. Fit score as a tabular-figure badge.
- **Deep-dive**: one question, large, centered, editorial. Answer box below. Progress rail (done=good, active=accent).
- **PDF pane**: neutral, document-faithful preview.

## Do / Don't

- ✅ Hairline borders + elevation for depth. ❌ Drop shadows everywhere.
- ✅ One ember accent, scarce. ❌ Ember on everything (kills the hierarchy).
- ✅ Tabular figures on every number. ❌ Proportional figures making scores jitter.
- ✅ Serif display for the "human judgment" feel. ❌ Inter/Roboto everywhere (generic-AI slop).
- ✅ Calm, honest, editorial. ❌ Gradient hero, purple, emoji-confetti, "AI-powered ✨".

## Anti-slop rule (verbatim, enforced at review)

> NEVER use generic AI-generated aesthetics: overused fonts (Inter/Roboto as *display*), cliché color schemes (purple gradients on white/dark), predictable card-grid layouts, cookie-cutter component patterns. Use the tokens above, cohesive theming, and restrained motion for micro-interactions only.
