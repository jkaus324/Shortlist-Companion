# API contract — server ⇄ dashboard

The Express server (`server/`, port 8787) is a thin orchestrator over `claude -p` and the `workspace/` files. The React dashboard (`web/`, port 5173) is a renderer/trigger. This file is the contract between them. **Server and dashboard agents must both conform to this.**

Base URL: `http://localhost:8787`. All bodies JSON unless noted. No auth (local-only). CORS allows `localhost:5173`.

## Health / doctor

`GET /api/doctor` → availability of external tools (the Agent-Reach `doctor` pattern).
```json
{ "claude": {"ok": true, "version": "…"},
  "typst":  {"ok": false, "version": null, "hint": "brew install typst"} }
```
Dashboard renders a feature-level banner per missing tool with the hint + terminal-fallback instructions. Missing `typst` disables Export only; missing `claude` disables all AI actions but the dashboard still renders existing files.

## Workspace (read)

- `GET /api/workspace/tree` → the version DAG + JD list + score list, derived from files.
  ```json
  { "resumes": [{"version":0,"parent":null,"reason":"upload","created":"…","hasChanges":false}, …],
    "jds": [{"slug":"uber-sde2","stage":"tailored","company":"Uber","role":"…","fit":7}],
    "scores": [{"resumeVersion":0,"overall":6}] }
  ```
- `GET /api/workspace/file?path=resumes/v1/resume.md` → `{ "raw": "…" }` (raw text; path must resolve inside `workspace/` — reject traversal).
- `GET /api/workspace/score/:version` → parsed machine block + markdown body of `scores/v{N}.md`.
- `GET /api/workspace/diff/:version` → parsed `changes.md` as structured entries `[{before, after, why, source, hasAsk}]` for the why-diff view.
- `GET /api/workspace/jd/:slug` → `{ jd, analysis(+machine), coverNote, screeningAnswers, status }`.
- `GET /api/rubrics` → `{ rubrics: [{id, label, persona}] }` — the selectable scoring targets (role profiles from `rubrics/*.yaml`; `_`-prefixed backbones excluded).

The tree also carries `hasProfile` and `lastSearch` (`{at, keywords, locations, matched, boardsSearched, …}` or `null`) for the Home hub's freshness badge.

## Customization (read/write, no AI)

Config lives in editable files under `data/`; these routes are a friendlier editor for them.

- `GET /api/config` → `{ boards: [{provider, token, company}], preferences: { search:{keywords,locations}, default_rubric } }`.
- `PUT /api/config/boards` `{ boards: [...] }` → validates (provider ∈ greenhouse|lever|ashby, safe token), dedupes, writes `data/job-boards.yaml`. → `{ ok, boards }`.
- `PUT /api/config/preferences` `{ search?, default_rubric? }` → merges + writes `data/preferences.yaml`; `default_rubric` is checked against the real rubric registry. → `{ ok, preferences }`.

## Actions (write, AI-backed)

All actions spawn `claude -p --output-format stream-json` and **stream progress via SSE**. Pattern: `POST` starts the action and returns `{ runId }`; the client opens `GET /api/actions/stream/:runId` (SSE) for progress + completion.

SSE events:
```
event: progress   data: {"message":"Reading resume…"}
event: token       data: {"text":"…"}          # optional live text
event: done        data: {"wrote":["scores/v0.md"], "result":{…}}
event: error       data: {"message":"…", "fallback":"Run: npm run action score"}
```

Endpoints:
- `POST /api/actions/upload` — multipart resume file (PDF/docx/md). Server stores the raw file, then runs `score`'s parse step to produce `resumes/v0/resume.md`. → `{ runId }`.
- `POST /api/actions/score` `{ resumeVersion, rubricId?, jdText?, jdUrl? }` → writes `scores/v{N}.md`. Scores against a role-profile rubric (`rubricId`, default `sde-switcher`) OR, if `jdText`/`jdUrl` is given, against that specific job description using the `_generic` backbone (JD wins). Clears any prior report first so a re-score isn't anchored.
- `POST /api/actions/deep-dive/start` `{ resumeVersion }` → `{ sessionId, firstQuestion }`. Multi-turn; server holds the `claude` session id.
- `POST /api/actions/deep-dive/answer` `{ sessionId, answer }` → `{ nextQuestion | done, appendedTo:"profile.md" }`.
- `POST /api/actions/rewrite` `{ baseVersion }` → writes new `resumes/v{N+1}/` (`resume.md`,`meta.yaml`,`changes.md`). → `{ runId }`, `done` includes `newVersion`.
- `POST /api/actions/compile-jd` `{ text? , url? , slug? }` → writes `jds/<slug>/jd.md`+`status.yaml`. URL path fetches via `scripts/fetch-jd.mjs` (SSRF-guarded). → `{ runId, slug }`.
- `POST /api/actions/tailor` `{ slug, baseVersion }` → writes `analysis.md` + a new tailored resume version. → `{ runId }`.
- `POST /api/actions/cover-note` `{ slug }` → writes `cover-note.md`.
- `POST /api/actions/screening` `{ slug }` → writes `screening-answers.md`.
- `POST /api/actions/export` `{ resumeVersion, slug?, template? }` → Typst render → `exports/v{N}[-slug].pdf`. → `{ runId }`, `done` includes `pdfPath`. (Not SSE-critical but same shape.)

## JD status update (write, non-AI)

`PATCH /api/workspace/jd/:slug/status` `{ stage }` → updates `status.yaml` + stamps the date. Powers drag-on-board.

## Export static

`GET /exports/:file.pdf` → serves the rendered PDF for the preview pane.

## Error / fallback philosophy

Every AI action that fails emits an `error` SSE event carrying a `fallback` string — the exact terminal command that does the same thing (per `AGENTS.md`). The product degrades to "run this in your terminal," never to "broken." The dashboard shows the fallback verbatim.
