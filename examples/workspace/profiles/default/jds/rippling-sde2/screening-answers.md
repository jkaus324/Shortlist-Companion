# Screening answers — Rippling SDE II (Payments)

Draft answers to common first-round screening questions. Grounded in your profile.md — edit to your voice before sending.

## Why do you want to move from a services company to a product company?
In services I owned a slice of a client's system but never saw the users or the whole product. I want to own a user-facing surface end-to-end and see the impact on real users. I've already started moving that way — I took full ownership of the refunds module rather than just closing tickets on it.

## Why payments specifically?
It's what I know and what I like: correctness matters, the failure modes are real (double-refunds, stuck money), and getting it right is satisfying. My refund re-architecture was fundamentally a correctness problem — idempotency on money movement — which is exactly what this role centers on.

## What's your notice period? / When can you start?
[[ASK: your actual notice period — typically 60–90 days in Indian services firms; state it plainly.]]

## Tell me about a hard production issue you handled.
A poison message wedged our refund queue and caused a Sev-2 — refunds stopped processing. I mitigated it, then added a dead-letter queue so a single malformed message can't stall the whole pipeline again. It changed how I think about queue consumers: always design for the bad message, not just the happy path.

## What's your experience with Go?
I'm Java-first — 3.5 years — and haven't shipped Go in production. [[ASK: are you comfortable saying you'd ramp on Go quickly? Only claim it if true.]] I'd rather be honest about that than overstate it.
