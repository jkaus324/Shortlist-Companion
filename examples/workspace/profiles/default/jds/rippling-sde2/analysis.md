# Gap analysis — Arjun v1 vs Rippling SDE II (Payments)

**Fit: 8 / 10 — a genuinely strong match, apply.**

This role is almost written for the story we just surfaced. The refunds re-architecture hits three of their four core asks directly (async correctness, production ownership, payments domain). The one soft spot is language: they list Java/Go and you're Java-only, which is fine — but don't claim Go.

## Must-haves
- **3+ yrs backend in a typed language** — ✅ *met.* 3.5 yrs Java on production banking systems (profile.md).
- **Async / queue-based systems + correctness** — ✅ *met.* The RabbitMQ refund pipeline with idempotency dedup key is exactly this (resume v1, bullet 2–3).
- **Owned a service/component in production** — ✅ *met.* Owned refunds end-to-end incl. on-call; added the DLQ after a Sev-2.
- **Payments / fintech (bonus)** — ✅ *met.* Entire experience is banking payments.

## Missing / weaker signals
- **Go** — listed alongside Java; you don't have it. *Don't fabricate it.* Lead with Java depth; mention you're comfortable picking up Go if true.
- **Scale** — 40k refunds/day is real but modest vs "tens of thousands of businesses". Frame it as correctness-critical money movement, which is what they actually care about, rather than raw volume.

## Gaps to close in the tailored resume
- Foreground the idempotency/exactly-once story in the summary — it's their headline requirement.
- Lead the experience section with the refunds ownership bullet, not chronology.

```yaml machine
kind: analysis
jd_slug: rippling-sde2
fit_score: 8
must_haves:
  - requirement: "3+ yrs backend in a typed language"
    status: met
    evidence: "3.5 yrs Java on production banking systems"
  - requirement: "Async / queue-based systems + correctness challenges"
    status: met
    evidence: "RabbitMQ refund pipeline with idempotency dedup key"
  - requirement: "Owned a service/component in production"
    status: met
    evidence: "Owned refunds end-to-end incl. on-call; added DLQ after Sev-2"
  - requirement: "Payments / fintech domain (bonus)"
    status: met
    evidence: "Entire experience is banking payments"
missing_signals:
  - "Go listed alongside Java — candidate is Java-only; do not claim Go"
  - "Scale is modest (40k/day) vs their 'tens of thousands of businesses'"
gaps_to_close:
  - "Foreground idempotency/exactly-once in the summary — their headline ask"
  - "Lead experience with the refunds-ownership bullet, not chronology"
tailored_resume_version: 2
```
