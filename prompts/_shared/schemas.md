# Machine-block schemas (shared)

Every report is human-readable Markdown followed by exactly one fenced block tagged ` ```yaml machine `. The dashboard parses that block. These schemas are the contract between the prompts (which emit them) and `server/lib/validate.js` + the React views (which consume them). **Keep prompts, validator, and dashboard in sync with this file.**

---

## `score` → written to `scores/v{N}.md`

```yaml machine
kind: score
resume_version: 0
overall: 6                       # 0-10 integer, code-clamped to rubric bounds
verdict_voice: >                 # 2-4 sentences, written AS an Amazon screener
  Reads like a service-company generalist. I can't tell what YOU owned vs what
  the team shipped, and there are no numbers to size the impact. Borderline pass.
dimensions:                      # one per rubric dimension; keys must match rubric ids
  - id: impact_quantification
    score: 4
    max: 10
    evidence: "\"Worked on backend APIs for the billing module\" — no metric, no scope"
    fix: "Quantify at least 3 bullets: latency, throughput, $ or user scale."
  - id: scope_ownership
    score: 5
    max: 10
    evidence: "\"Part of the team that migrated to microservices\""
    fix: "State what YOU owned end-to-end vs what the team did."
top_fixes:                       # exactly 3, ordered by impact
  - "Quantify impact — add a number to your top 3 bullets."
  - "Show ownership — 'I owned X' beats 'was part of team that did X'."
  - "Cut duty-verbs — replace 'responsible for' with an outcome."
red_flags:                       # may be empty
  - "Two-column layout — ATS parsers may drop the right column."
ask_placeholders: 5              # count of [[ASK]] gaps that block a stronger rewrite
```

**Validation:** every dimension needs non-empty `evidence`; `score` ≤ `max`; `overall` within rubric bounds; `top_fixes` length 3.

---

## `tailor` → machine block inside `jds/<slug>/analysis.md`

```yaml machine
kind: analysis
jd_slug: uber-sde2
fit_score: 7                     # 0-10
must_haves:
  - requirement: "3+ yrs backend, Go or Java"
    status: met                  # met | partial | missing
    evidence: "5 yrs Java at profile.md"
  - requirement: "Owned a service in production"
    status: partial
    evidence: "Contributed to billing service; ownership unclear"
missing_signals:
  - "No mention of on-call / production ownership"
gaps_to_close:                   # actionable, feeds tailored rewrite
  - "Foreground the billing-service ownership from profile.md line 12"
tailored_resume_version: 3       # the new version this tailor produced
```

---

## `fit` → machine block inside `jobs/<id>/fit.md`

Discovery ranks each found job against the candidate. `recommend` follows honestly from the score + blockers (any hard blocker ⇒ `skip`).

```yaml machine
kind: fit
job_id: greenhouse-stripe-7954688
fit_score: 7                     # 0-10; 8+ = interviewable today
recommend: pursue                # pursue | maybe | skip
seniority_alignment: on-target   # on-target | stretch | out-of-range
must_haves:
  - requirement: "3+ yrs backend, Go or Java"
    status: met                  # met | partial | missing
    evidence: "5 yrs Java (profile.md)"
blockers:                        # may be empty — hard non-starters (location, work-auth, level)
  - "Role is US-onsite; candidate is India-based"
why: >
  Strong backend match but pitched a level high and needs US work auth.
```

**Validation:** `fit_score` 0-10 (clamped); `recommend` in {pursue,maybe,skip}; must_have statuses valid with evidence for met/partial; a non-empty `blockers` forces `recommend: skip`.

---

## `rewrite` → `changes.md` (no machine block required, but structured)

`changes.md` is the **why-diff** — the shareable artifact. Structure each entry so the dashboard can render before→after→why:

```markdown
## Summary
Rewrote 8 bullets, quantified 5, removed 3 duty-verbs, surfaced 2 ownership signals from the deep-dive.

## Changes
### Bullet 1 — Billing APIs
- **Before:** Worked on backend APIs for the billing module.
- **After:** Owned the billing reconciliation API end-to-end, cutting month-close from 6h to 40m for finance.
- **Why:** Surfaced ownership + a concrete outcome from your deep-dive answer; replaced the duty-verb "worked on".
- **Source:** profile.md "reconciliation" answer.
```

Every "After" that contains an `[[ASK: …]]` placeholder is flagged; the dashboard renders it as a fill-in prompt, not final copy.

---

## `compile-jd` → `jds/<slug>/status.yaml`

```yaml
stage: tailored        # tailored | applied | shortlisted | rejected
company: "Uber"
role: "SDE II — Backend"
created: 2026-07-08T10:00:00Z
tailored_resume: null  # set by tailor
dates:
  tailored: null
  applied: null
  shortlisted: null
  rejected: null
```
