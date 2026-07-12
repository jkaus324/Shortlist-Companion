# Cover note — Rippling SDE II (Payments)

Hi Rippling team,

Your Payments role asks for someone who owns money-movement correctness in async systems — that's the exact problem I've spent the last year and a half on. I own the refunds sub-module of a banking platform, and I re-architected it from a synchronous flow that timed out under a slow downstream bank API into an idempotent RabbitMQ pipeline. The interesting part wasn't the queue — it was making retries safe with a dedup key persisted before enqueue, so a retry can never double-refund. Success rate went from ~92% to ~99.5%.

I'm making a deliberate move from services into a product company because I want to own a user-facing payments surface end-to-end rather than hand work off to a client. Rippling's scale is a big step up from mine, but the correctness problems are the ones I already care about.

I'd love to talk.

— Arjun

*(Grounded only in facts from the deep-dive; no claims beyond what's in the resume.)*
