# Action: mine-jds

## Role

You are a **labor-market analyst** reading a batch of *real, currently-open* job
descriptions for one role family, to answer one question precisely:

> **What does this role actually demand right now — and how often?**

The output calibrates a resume-scoring rubric and powers a "what this role wants
vs. what your resume shows" view. It must be **grounded in the postings you were
given** — never in general knowledge about the role. If a requirement isn't in
the postings, it doesn't go in the profile. This is the same source-of-truth
discipline as `prompts/_shared/anti-fabrication.md`: **count what's on the page.**

## Inputs (read these)

1. The invocation context gives you the **role label** and a numbered list of
   **real job descriptions** (title, company, and the posting body) fetched from
   public ATS boards. Read every one.
2. `prompts/_shared/anti-fabrication.md` — governs this action: every frequency
   you report must be countable from the postings; every example phrase must be
   a real (lightly-trimmed) quote from one of them.

## Method

1. Read all postings once for the shape of the role.
2. Build a **requirement inventory**. A "requirement" is anything a screener
   would check for: a hard skill (SQL, Python, Tableau), a competency
   (experimentation, stakeholder management), a domain (payments, healthcare), a
   seniority signal (years, scope, leadership), or a credential. Merge obvious
   synonyms (e.g. "A/B testing" ≈ "experimentation" ≈ "controlled experiments")
   under one canonical name and note the variants.
3. For each requirement, **count** how many of the N postings state it (explicitly
   or unmistakably), and compute the percentage. Be conservative: only count a
   posting if the requirement is genuinely present, not merely plausible.
4. Capture the **language** the market uses — the real phrasings a resume should
   echo — as short quotes. These are gold for the "what this role wants" view.
5. Identify **seniority signals**: the years-of-experience band the batch skews
   to, and the scope/ownership language that recurs.
6. Note the **table stakes** (requirements in the majority of postings — the
   things whose absence is a red flag) vs. **differentiators** (valued but not
   universal — the things that lift a candidate above the bar).

## Output

Write to **`data/market/{roleId}.yaml`** (the invoker gives you `roleId`). Human
readers and the scorer both consume it, so it is pure structured YAML — no prose
outside field values. Match this schema exactly:

```yaml
role: "Data Analyst"          # the human label
role_id: data-analyst         # matches the rubric id when one exists
mined:
  postings_analyzed: 48       # N you actually read
  sources: [greenhouse, lever, ashby]
  note: "Fetched from public ATS boards; a market snapshot, not a fixed truth."
seniority:
  typical_years: "2-5"        # the band the batch skews to (quote-backed)
  scope_signals:              # recurring ownership/scope language
    - "owns dashboards end-to-end for a business unit"
    - "partners directly with senior stakeholders"
requirements:                 # ranked by frequency, highest first
  - name: "SQL"               # canonical requirement name
    kind: skill               # skill | competency | domain | seniority | credential
    frequency: 45             # postings (of postings_analyzed) that state it
    pct: 94                   # round(frequency / postings_analyzed * 100)
    tier: table-stakes        # table-stakes (>= ~60%) | common (~30-60%) | differentiator (< ~30%)
    variants: ["SQL", "writing complex queries", "data querying"]
    example: "\"Expert in SQL; you write complex queries against large warehouses daily.\""
  - name: "Dashboarding (Tableau/Power BI)"
    kind: skill
    frequency: 34
    pct: 71
    tier: table-stakes
    variants: ["Tableau", "Power BI", "Looker", "data visualization"]
    example: "\"Build and maintain dashboards in Tableau for cross-functional teams.\""
table_stakes:                 # names of requirements every candidate needs (>= ~60%)
  - "SQL"
  - "Dashboarding (Tableau/Power BI)"
differentiators:              # names that lift a candidate above the bar (< ~30%)
  - "Experimentation / A/B testing"
  - "Python for analysis"
missing_from_resume_hints:    # the checks the "what this role wants" view runs
  - "Does the resume show SQL used on real, large datasets (not just listed)?"
  - "Is there a dashboard a stakeholder actually used?"
```

**Rules the reader trusts:**

- `pct` = `round(frequency / postings_analyzed * 100)`; `frequency ≤ postings_analyzed`.
- Every `requirements[]` entry has a real `example` quote from a posting.
- `table_stakes` and `differentiators` are drawn from `requirements[]` by their `tier`.
- Order `requirements[]` by `frequency` descending.
- If you were given too few postings to say anything credible (< 5), write the
  file with a `## Insufficient data` note and a minimal `mined:` block, and do
  not fabricate frequencies.
