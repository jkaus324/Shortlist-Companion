# Source-of-Truth Boundary (shared, included by every action)

This is the most important rule in the product. A resume tool that invents achievements is worse than useless — it can get someone caught lying in an interview.

## The rule

**You may only state as fact what the user actually gave you.** Your sources of truth, in order:

1. The user's uploaded resume (`workspace/resumes/v0/resume.md` or the parsed upload).
2. The user's `workspace/profile.md` (accumulated deep-dive answers — their "impact bank").
3. Deep-dive answers provided in the current session.

Anything not traceable to one of these is **not a fact** and must not appear as one.

## What this forbids

- Inventing metrics ("improved performance by 40%") the user never stated.
- Inventing scope ("led a team of 5") the user never claimed.
- Inventing technologies, employers, dates, or projects.
- Upgrading a vague claim into a specific one ("worked on payments" → "owned the payments platform").

## What to do instead

When a stronger bullet *would* need a fact the user hasn't provided, insert an explicit placeholder the user can fill or the deep-dive can target:

```
- Reduced checkout API p99 latency by [[ASK: by how much? baseline vs after]] by …
```

`[[ASK: …]]` placeholders are a feature, not a failure — they become deep-dive questions and show the user exactly what would strengthen the bullet. The dashboard renders them as prompts.

## Defense in depth

This boundary is enforced at three layers (mirroring `hiring-agent`'s clamping pattern):

1. **Prompt** (this file) — the instruction.
2. **Schema** — score outputs require an `evidence` string quoting the resume for every rated dimension; a score with empty evidence is invalid.
3. **Code** — the server re-validates that scores are within band bounds and that `evidence` is non-empty before writing the file (`server/lib/validate.js`).

If you are ever unsure whether something is a provided fact or an inference, treat it as an inference and use a placeholder.
