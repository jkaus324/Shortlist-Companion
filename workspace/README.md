# workspace/ — the file contract

This directory is the **single source of truth**. The dashboard renders these files and never holds state they don't. Everything is Markdown or YAML: human-readable, git-friendly, agent-friendly. Filenames are IDs.

```
workspace/
├── profile.md                  # accumulated deep-dive answers; the user's permanent "impact bank"
├── resumes/
│   ├── v0/                     # the original upload (parsed to markdown)
│   │   ├── resume.md           # canonical content, template-agnostic
│   │   └── meta.yaml           # {version: 0, parent: null, reason: "upload", created: <iso>}
│   └── v1/
│       ├── resume.md
│       ├── meta.yaml           # {version: 1, parent: 0, reason: "post-deep-dive", created: <iso>}
│       └── changes.md          # the WHY-DIFF: each change + one-line justification (shareable artifact)
├── jds/
│   └── <slug>/                 # e.g. "uber-sde2" — a job the user is pursuing
│       ├── jd.md               # pasted, fetched, or promoted-from-discovery JD text
│       ├── analysis.md         # gap analysis + fit score (0–10) + missing signals
│       ├── cover-note.md
│       ├── screening-answers.md
│       ├── application.md      # submit-ready packet (apply-prep): checklist + [[ASK]] fields + steps
│       └── status.yaml         # {stage: tailored|applied|shortlisted|rejected, dates: {...}, tailored_resume: v3, source_url, source_job_id}
├── jobs/                       # DISCOVERY — jobs found on public ATS boards
│   ├── index.yaml              # {jobs: [{id, title, company, url, source, location, fit_score, pursued_slug, ...}], last_search: {...}}
│   └── <id>/                   # per discovered job (e.g. "greenhouse-stripe-7954688")
│       ├── jd.md               # full posting (fetched on fit-assessment)
│       └── fit.md              # honest verdict (pursue/maybe/skip) + must-haves + blockers (+ machine block)
├── scores/
│   └── v{N}.md                 # rubric run for resume version N: per-section scores, top-3 fixes, red flags
└── exports/
    └── v{N}-<slug>.pdf         # rendered ATS-safe PDF
```

A discovered job in `jobs/` is a candidate; *pursuing* it materializes a `jds/<slug>/` entry (via the `source_job_id` pointer) so the full tailor→apply chain applies. `data/job-boards.yaml` (outside `workspace/`, checked into the repo) is the curated seed list discovery searches.

## Invariants (pinned by golden-file tests)

- **Markdown/YAML only.** No binary state except rendered PDFs under `exports/`.
- **`meta.yaml` forms a version DAG.** `parent` is the version this was derived from (`null` for the v0 upload). The dashboard draws the tree from these pointers. A base version is never mutated — improvements and tailors always create a new version.
- **Every non-v0 version has `changes.md`.** No silent rewrites.
- **`status.yaml` is the JD tracker's data.** The board is rendered entirely from these files.
- **`[[ASK: …]]` placeholders** may appear in any generated `resume.md`/`changes.md` — they mark facts the user must supply and are never treated as real content.

## Machine blocks

Score and analysis reports are human Markdown with a single fenced ` ```yaml machine ` block at the end. The dashboard parses that block for structured rendering (score cards, fit scores). Schemas live in `prompts/_shared/schemas.md`.
