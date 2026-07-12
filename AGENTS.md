# Running Shortlist Companion in your terminal (no dashboard)

The dashboard is a convenience. **The product is the files under `workspace/` + the prompts under `prompts/`**, and every action runs directly in a bare agent session. If the dashboard breaks, if you're on a machine without Node, or if you just prefer the terminal — this is the full product.

You need the **Claude CLI** (`claude`). Everything reads and writes `workspace/`. Run all commands from the repo root.

## The core idea

Each action is a prompt file. You run it by handing the prompt to `claude` with `CLAUDE.md` as the system prompt (the rules + router) and the repo as its working directory so it can read the rubric/workspace and write files:

```bash
claude -p "$(cat prompts/<action>.md)" \
  --append-system-prompt "$(cat CLAUDE.md)" \
  --add-dir .
```

That's the whole pattern. Below is each action with the specific inputs it expects.

## The loop

### 1. Score
Put your resume at `workspace/resumes/v0/resume.md` (paste it as Markdown), or drop the PDF/DOCX in `workspace/resumes/v0/` and let Claude parse it.

```bash
claude -p "$(cat prompts/score.md)" --append-system-prompt "$(cat CLAUDE.md)" --add-dir .
```
→ writes `workspace/scores/v0.md` (screener verdict + per-dimension scores + top-3 fixes).

**Choose a scoring target.** Scoring is judged against a *target*, not one fixed bar:
- **A role profile** — a `rubrics/<id>.yaml` file (e.g. `sde-switcher`, `data-analyst`, `product-manager`, `data-scientist`, `full-stack`, `market-analyst`). Tell Claude which one to apply, e.g. *"Apply `rubrics/data-analyst.yaml`."* Defaults to `sde-switcher`.
- **A specific job description** — paste the JD and ask Claude to score fit against it. In the dashboard this uses the role-agnostic `rubrics/_generic.yaml` backbone whose top dimension, `jd_alignment`, measures how well the resume evidences that posting's stated must-haves.

Add your own role by copying an existing `rubrics/*.yaml` (keep the schema: `meta`, `weights` summing to 1.0, `dimensions`, `red_flags`, `verdict_thresholds`); it appears automatically in the dashboard's target picker. Files starting with `_` are internal backbones and are never offered as a role.

### 2. Improve — deep-dive
The deep-dive is a **conversation**. Start an interactive session so you can answer one question at a time:

```bash
claude "$(cat prompts/deep-dive.md)" --append-system-prompt "$(cat CLAUDE.md)" --add-dir .
```
Answer each question as it comes. Your answers accumulate in `workspace/profile.md` — your permanent impact bank. When it's done, exit.

### 3. Improve — rewrite
```bash
claude -p "$(cat prompts/rewrite.md)" --append-system-prompt "$(cat CLAUDE.md)" --add-dir .
```
→ writes a **new** `workspace/resumes/v1/` with `resume.md`, `meta.yaml` (points `parent: 0`), and `changes.md` — the why-diff (before → after → why for every change). Your base version is never touched. Any `[[ASK: …]]` in the output marks a fact you should supply (re-run the deep-dive or edit `profile.md`).

### 4. Tailor to a job
First compile the JD. Paste the text into `workspace/jds/<slug>/jd-raw.txt` (or fetch a URL — see below), then:
```bash
claude -p "$(cat prompts/compile-jd.md)" --append-system-prompt "$(cat CLAUDE.md)" --add-dir .
```
→ writes `workspace/jds/<slug>/jd.md` + `status.yaml`. Then:
```bash
claude -p "$(cat prompts/tailor.md)" --append-system-prompt "$(cat CLAUDE.md)" --add-dir .
```
→ writes `jds/<slug>/analysis.md` (gap analysis + fit score) and a new tailored resume version.

Optional extras:
```bash
claude -p "$(cat prompts/cover-note.md)" --append-system-prompt "$(cat CLAUDE.md)" --add-dir .
claude -p "$(cat prompts/screening.md)" --append-system-prompt "$(cat CLAUDE.md)" --add-dir .
```

### Fetch a JD from a URL (optional)
The one networked helper. It fetches a single page you chose and cleans it to text (SSRF-guarded, no tracking):
```bash
node scripts/fetch-jd.mjs "https://company.com/careers/sde-2" > workspace/jds/<slug>/jd-raw.txt
```
Then run `compile-jd` as above. If it fails, just paste the JD text yourself — that always works.

### 5. Find jobs worth your time (discovery + fit)
Discovery reads **public** job listings from company ATS boards (Greenhouse / Lever / Ashby) — no scraping, no login, no captchas. Curate the companies you'd work at in `data/job-boards.yaml`, then:
```bash
node scripts/search-jobs.mjs --keywords "backend,software engineer" --locations "remote,bangalore"
```
→ prints matching jobs as JSON. In the dashboard this writes `workspace/jobs/index.yaml`; from the terminal, redirect it or hand the JSON to Claude. Only your query leaves the machine — never your résumé.

Then rank a specific job against your profile. First save its full posting, then assess fit:
```bash
node scripts/fetch-jd.mjs "<job-url>" > workspace/jobs/<id>/jd.md
claude -p "$(cat prompts/fit.md)" --append-system-prompt "$(cat CLAUDE.md)" --add-dir .
```
→ writes `workspace/jobs/<id>/fit.md` — an honest verdict (pursue / maybe / skip), must-have match, and any hard blockers (location, work-auth, level).

To pursue a job, copy its posting into `workspace/jds/<slug>/jd.md` with a `status.yaml`, then run the tailor → cover-note → screening chain above.

### 6. Assemble a submit-ready application
Once a job is tailored (with a cover note + screening answers), bundle everything into one packet:
```bash
claude -p "$(cat prompts/apply-prep.md)" --append-system-prompt "$(cat CLAUDE.md)" --add-dir .
```
→ writes `workspace/jds/<slug>/application.md`: a readiness checklist, the `[[ASK]]` fields only you can fill (work-auth, notice period, expected comp), the cover note + screening answers to paste, and the submit steps. **It never submits for you** — you review every field and click submit yourself.

### 7. Export an ATS-safe PDF
Needs [Typst](https://github.com/typst/typst) (`brew install typst`).
```bash
node scripts/export-pdf.mjs 1            # export resume v1
node scripts/export-pdf.mjs 1 uber-sde2  # export the version tailored to a JD
```
→ writes `workspace/exports/v1[-slug].pdf`. It prints a warning for any `[[ASK]]` gaps so you don't ship a resume with hidden holes.

## Check your tools
```bash
npm run doctor          # or: node scripts/doctor.mjs
```
Tells you whether `claude` and `typst` are installed, with install hints.

## The rules the agent follows

See `CLAUDE.md` (the router + rules) and `prompts/_shared/anti-fabrication.md` (the source-of-truth boundary). The short version: **it never invents a metric or achievement you didn't give it** — missing facts become `[[ASK: …]]` placeholders, not fabrications. Your résumé and personal data never leave your machine; the only network calls are to the Claude you run and to public job-board APIs (which receive your search query, never your résumé). The egress guard (`npm run egress`) enforces this — only `scripts/fetch-jd.mjs` and `scripts/search-jobs.mjs` may touch the network, and both are host-locked.
