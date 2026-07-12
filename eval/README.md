# eval/ — the rubric regression net

**What this is:** a repeatable check that editing `rubrics/sde-switcher.yaml`
doesn't silently regress judgment quality. Shortlist Companion's whole promise is
*trustworthy scoring* — this is the net that catches drift when you tune the moat.

It is **not** a unit test of the code (that's `scripts/smoke-test.mjs`). It
exercises the *real* scoring path — the local `claude` CLI applying the actual
prompt + rubric to hand-authored resumes — and asserts the scores land where a
good screener would put them.

## How it works

```
eval/
├── fixtures/<name>/resume.md   ~13 hand-authored resumes across the quality spectrum
├── expectations.yaml           the answer key: overall ranges, low/high dims, red flags
├── run-evals.mjs               the harness
└── README.md                   this file
```

For each fixture the harness:

1. Stages it into an **isolated temp workspace** as `resumes/v0/resume.md` (your
   real `workspace/` is never touched; `prompts/`, `rubrics/`, and `CLAUDE.md`
   are symlinked in so the model reads the real scoring instrument).
2. Invokes the **real score action** via the `claude` CLI — the exact flag string
   `server/lib/claude.js` uses (`-p … --output-format stream-json --verbose
   --include-partial-messages --dangerously-skip-permissions --add-dir <temp>`),
   with `prompts/score.md` as the prompt and `CLAUDE.md` as the appended system
   prompt.
3. Reads the `scores/v0.md` the model wrote, parses the machine block with the
   server's `parseMachineBlock`, and re-validates it with `validateScore` (the
   same defense-in-depth layer the dashboard trusts).
4. **Asserts** the `overall` lands in the expected range, the flagged dimensions
   are low/high as expected, and the expected red flags fired.

## Run it

```bash
node eval/run-evals.mjs                 # all fixtures (slow: ~1-3 min each, live claude)
node eval/run-evals.mjs --fixture strong-quantified-ownership   # just one
node eval/run-evals.mjs --self-test     # no claude — verify the harness wiring (fast)
node eval/run-evals.mjs --keep-temp     # keep the staged temp dirs for debugging
```

Env overrides (match `server/lib/claude.js`):

- `CLAUDE_BIN` — path to the claude binary (default `claude`).
- `CLAUDE_TIMEOUT_MS` — per-fixture timeout (default 6 min).

**Exit codes / behavior:**

- If `claude` is **absent**, the harness prints a skip note and exits **0** — a
  missing CLI is not a regression. (CI without a CLI stays green.)
- If `claude` is **present** and any fixture lands out of range (or an ordering
  check fails), it exits **1**.
- `--self-test` exits 0 only if all wiring checks pass.

## The workflow that matters: run it around a rubric edit

This is a **regression net for rubric edits.** Before you touch
`rubrics/sde-switcher.yaml`:

```bash
node eval/run-evals.mjs                 # baseline — note the overalls
# ...edit the rubric (band text, weights, red flags, thresholds)...
node eval/run-evals.mjs                 # did the spectrum still separate correctly?
```

A good rubric edit keeps weak resumes low, strong resumes high, and the
edge-case red flags firing. If a change makes a strong fixture drop below its
range or a weak one climb into "shortlist" territory, the harness fails — that's
the drift you wanted to catch before it reached a real candidate.

### Ranges are intentionally loose

LLM scoring varies run-to-run. `expectations.yaml` asserts **ranges and
directions**, not exact integers: an `overall` band (`overall_min`/
`overall_max`), which dimensions must be `low_dimensions` (≤ `low_max`, default
4) or `high_dimensions` (≥ `high_min`, default 7), and which `expect_red_flags`
must fire. Cross-fixture `ordering` rules (`a > b`) assert the *shape* of the
spectrum survives even if absolute numbers wander. Widen a range if a legitimate
rubric change shifts it; tighten it if the net feels too loose to catch real
regressions.

> The rubric currently ships **placeholder** band text/weights. These ranges are
> tuned to the placeholder weights (impact .30, scope .25, depth .20, comm .15,
> ats .10). When the real rubric lands, re-run the harness and re-calibrate any
> range the new instrument legitimately moves.

## The fixtures encode the persona's quality spectrum

All fixtures are the **Indian SDE-1/2 service→product switcher** persona
(TCS/Infosys/Wipro-style backgrounds), spanning:

| Tier   | Fixtures | Expected overall |
|--------|----------|------------------|
| weak   | `weak-duty-verbs`, `weak-team-language`, `weak-support-role` | ~2-4 |
| mid    | `mid-some-metrics`, `mid-mixed-ownership`, `mid-quantified-shallow`, `mid-one-strong-story` | ~4-7 |
| strong | `strong-quantified-ownership`, `strong-depth-tradeoffs`, `strong-clean-allrounder` | ~7-10 |
| edge   | `edge-two-column-ats` (ATS hazard), `edge-skills-soup`, `edge-non-sde-persona` | low + specific red flags |

Each isolates a distinct failure/success mode a screener reacts to: duty-verbs
vs outcomes, team-language vs ownership, quantified-but-shallow vs
quantified-and-deep, a two-column layout that must tank `ats_hygiene`, a
50-item skills soup, and an off-persona (manual-QA) resume the scorer must still
grade honestly rather than over-credit.

## Add a fixture

1. Create `eval/fixtures/<name>/resume.md` — hand-author a realistic, **distinct**
   resume (new name, company, stack). Keep it short; it just needs to isolate one
   quality signal.
2. Add a `<name>:` entry under `fixtures:` in `expectations.yaml` with an
   `overall_min`/`overall_max` range, and (as relevant) `low_dimensions`,
   `high_dimensions`, `expect_red_flags`, `forbid_red_flags`, and a `tier`.
3. If it should sit above/below an existing fixture, add an `ordering` rule.
4. `node eval/run-evals.mjs --fixture <name>` to calibrate the range against a
   real run, then widen it a little so normal LLM variance doesn't flake it.

Fixtures are **test data**, not user data — they live under `eval/` (outside the
`workspace/` gitignore) and are git-tracked.
