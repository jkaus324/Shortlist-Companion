# Impact bank — Arjun Mehta

Accumulated deep-dive answers. This is the source of truth for every rewrite and tailor. It grows over time; nothing here is invented — it's what Arjun actually told us.

## Payments module — what did you actually own?
I owned the refunds sub-module end to end for the last ~1.5 years — design, code, on-call. Not the whole payments system, but refunds was mine.

## The microservices migration — what was the hard part?
The client's monolith processed refunds synchronously, so a slow downstream bank API would block the whole request thread and time out. I moved refunds to an async queue-based flow (RabbitMQ). The hard part was making it idempotent — a retry couldn't issue a double refund. I added a dedup key on the refund request stored in the DB before enqueue.

## Did the async refund flow have measurable impact?
Refund processing success rate went from ~92% to ~99.5% because timeouts stopped failing the request. Support tickets about "refund stuck" dropped a lot — the client's ops team told us roughly by half. [[ASK: exact ticket number if you can find the JIRA dashboard]]

## Scale — how much traffic?
The banking app served ~40,000 refund requests a day at peak (month-end). Not huge, but real money.

## On-call / production ownership?
Yes — I was on the on-call rotation for the payments services for the last year. Handled a few Sev-2s, including one where a poison message wedged the refund queue; I added a dead-letter queue after that so one bad message couldn't stall the pipeline.

## Anything outside the client work?
I built an internal tool that let the QA team replay production refund events in staging — saved them from manually recreating test data. Maybe 5-6 QA folks used it daily.

## Why switch to a product company?
In services I only ever saw a slice of the system and never the users. I want to own a product surface end-to-end and see the impact on real users, not hand off to a client.
