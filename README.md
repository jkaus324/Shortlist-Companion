# Shortlist Companion

**Fix why you're not getting shortlisted — then go get shortlisted.** An open-source copilot that mines your real impact through a guided deep-dive, scores your resume the way an Amazon screener reads it, finds real openings that fit you, and assembles a tailored, submit-ready application for each one. Runs on your own Claude — your resume never leaves your machine.

> Built for Indian SDE-1/2 (1–5 yrs) switching from service companies into product companies. Others can use it; the rubric, questions, and examples are tuned for this person.

---

## Why this exists

Companies use AI to reject you in ~6 seconds. Most resume tools improve *packaging* — keywords, formatting, ATS tricks. Shortlist Companion improves the **material**: it interrogates you to surface impact you never wrote down, then judges your content with a real screener's rubric.

- **Local-first, audited egress.** No backend of ours, no telemetry, no accounts. Your résumé and personal data stay on your disk. The only network calls are (a) the Claude you already run and (b) two host-locked scripts that read *public* job listings and one JD page you choose — they receive your search query, never your résumé. Enforced in CI.
- **BYO-AI.** Runs on your own Claude Code / Claude CLI. No API keys to manage, no per-use cost.
- **File-contract.** Everything lives as human-readable Markdown/YAML under `workspace/`. The dashboard renders those files; it never holds state the files don't. If the dashboard breaks, you run the same actions in your terminal.

## The loop

```
drop in resume → Score → Improve (deep-dive → rewrite → why-diff)
  → Find jobs (search → fit) → Tailor → Prep application → export ATS-safe PDF
```

1. **Score** — rubric verdict in a screener's voice + your top-3 fixes.
2. **Improve** — 8–15 targeted questions extract hidden impact into your permanent `profile.md`, then rewrite with a side-by-side **why-diff** (every change + one-line justification).
3. **Find jobs** — search real openings from company job boards (Greenhouse / Lever / Ashby), then let your `profile.md` rank each one: pursue / maybe / skip, with the must-haves you meet and any hard blockers (location, work-auth, level). Curate the companies you'd work at in `data/job-boards.yaml`.
4. **Tailor** — pursue a job → gap analysis + fit score → tailored version + cover note + screening answers, tracked on a board.
5. **Prep application** — bundle the tailored resume, cover note, and screening answers into a submit-ready packet with a checklist and the fields only you can fill. **You review and submit — nothing is auto-sent.**
6. **Export** — Typst → ATS-safe PDF (single column, no tables/graphics, standard fonts).

## Quick start

```bash
# 1. Prereqs: Node 18+, the Claude CLI (`claude`), and Typst (`typst`) for PDF export.
npm install

# 2. Start the dashboard (spawns your local `claude` under the hood)
npm run dev
# → http://localhost:5173  (dashboard)  +  http://localhost:8787 (server)
```

No Claude CLI? Every action also runs in a bare agent session — see [`AGENTS.md`](./AGENTS.md).

## Privacy guarantee

The server itself makes **no outbound network calls** and binds to loopback only. All egress is audited and confined to exactly three things: (1) spawning your local `claude`, (2) `scripts/fetch-jd.mjs` — fetches one JD page you choose (SSRF-guarded), and (3) `scripts/search-jobs.mjs` — reads *public* job listings from three ATS APIs (Greenhouse / Lever / Ashby), host-locked, sending only your search query. **Your résumé and personal data never travel over the network.** This is enforced in CI (`.github/workflows/egress-guard.yml`) — see [`scripts/check-egress.mjs`](./scripts/check-egress.mjs), which fails the build on any network call outside that allowlist. PDFs are parsed by the AI itself; there is no third-party parsing service.

## What this is *not*

- **Not a scraper.** Job discovery reads only the *public JSON APIs* that Greenhouse, Lever, and Ashby publish by design — no LinkedIn/Naukri scraping, no captchas, no account bans, no ToS violations. You curate which company boards it searches.
- **Not an auto-apply bot.** It assembles a submit-ready application packet; *you* review every field and click submit. Nothing is ever sent on your behalf — a deliberate choice, because mass auto-applying is exactly what gets this persona filtered out.
- **Not a keyword-stuffer.** It will never invent a metric or achievement you didn't give it (see the [source-of-truth boundary](./prompts/_shared/anti-fabrication.md)).

## The last 20%

AI gets you ~80% of the way. For the final 20% — nuance, positioning, a human screener's gut — book a review with the rubric's author. Links live in every generated report footer.

## License

MIT. The code is free and open; what's paid is human review, never the software.
