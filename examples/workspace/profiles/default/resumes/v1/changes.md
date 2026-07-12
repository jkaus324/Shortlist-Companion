# Why-diff — v0 → v1

## Summary
Rewrote 5 bullets, quantified 4, killed 4 duty-verbs, surfaced end-to-end ownership of the refunds module and the async re-architecture that was buried in one vague line. Every number below came from your deep-dive — nothing was invented. One gap still needs a fact from you (marked below).

## Changes

### Summary line
- **Before:** Software Engineer with 3.5 years of experience in Java and Spring Boot… Responsible for development, bug fixing, and support of backend modules.
- **After:** Backend engineer with 3.5 years on production payments systems. Owned the refunds sub-module of a banking platform end-to-end… re-architected it from a failure-prone synchronous flow to an idempotent async pipeline.
- **Why:** Replaced a generic tools-list summary with your actual scope and hardest achievement. A screener now knows what you own in one line.
- **Source:** profile.md — "I owned the refunds sub-module end to end".

### Bullet — payments work
- **Before:** Worked on bug fixes and enhancements in the payments module as part of the team.
- **After:** Owned the refunds sub-module end-to-end (design, implementation, on-call) for a banking platform processing ~40,000 refund requests/day at month-end peak.
- **Why:** Killed the duty-verb + team language; established individual ownership and put a scale number on it. This is the ownership signal the score said was missing.
- **Source:** profile.md — ownership answer + "~40,000 refund requests a day at peak".

### Bullet — the migration (was your weakest → now your strongest)
- **Before:** Involved in the migration of legacy modules to microservices.
- **After:** Re-architected refunds from a synchronous flow — where a slow downstream bank API blocked the request thread and timed out — to an idempotent async queue (RabbitMQ), lifting refund success rate from ~92% to ~99.5% and cutting "refund stuck" support tickets by roughly half.
- **Why:** Your best engineering story was one vague line. Now it names the real problem, the decision, and two quantified outcomes — exactly what a product-company screener reads for.
- **Source:** profile.md — the "hard part" + "success rate" answers.

### Bullet — correctness (new, surfaced from deep-dive)
- **After:** Made retries safe by adding a dedup key persisted before enqueue, so a retry could never issue a double refund.
- **Why:** This wasn't on v0 at all, but it's a strong technical-depth signal (idempotency on money movement). Surfaced from your description of the hard part.
- **Source:** profile.md — "added a dedup key on the refund request stored in the DB before enqueue".

### Bullet — resilience (new)
- **After:** Added a dead-letter queue after a poison-message incident wedged the refund pipeline (Sev-2)…
- **Why:** Shows production ownership and incident response — the score flagged you had none visible.
- **Source:** profile.md — on-call answer.

### Bullet — the "refund stuck" ticket number
- **After:** …cutting "refund stuck" support tickets by roughly half **[[ASK: exact % or ticket count from the JIRA dashboard, if you can find it]]**.
- **Why:** "Roughly half" is credible and usable now, but an exact number would be stronger. This is the one gap left — fill it if you can, ship "roughly half" if you can't.
- **Source:** profile.md — "told us roughly by half [[ASK]]".

### Skills section
- **Before:** Java, Spring Boot, … Problem Solving, Team Player, Communication (20+ flat list)
- **After:** Grouped into Languages / Backend / Practices; dropped the soft-skill filler; added the tools you actually used deeply (RabbitMQ, idempotency, DLQ).
- **Why:** The score flagged the padded skills-soup. A focused, evidence-backed list reads as senior.
- **Source:** profile.md — technologies named in your answers.
