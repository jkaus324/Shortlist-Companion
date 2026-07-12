# Arjun Mehta

arjun.mehta@example.com | +91 98xxxxxx21 | Bengaluru, India
linkedin.com/in/arjunmehta

## Summary

Backend engineer with 3.5 years on production payments systems. Owned the refunds sub-module of a banking platform end-to-end — design, code, and on-call — and re-architected it from a failure-prone synchronous flow to an idempotent async pipeline. Moving to a product company to own a user-facing surface end-to-end.

## Experience

### Systems Engineer — Global IT Services Ltd
*Aug 2021 – Present · Bengaluru (banking client)*

- Owned the **refunds sub-module** end-to-end (design, implementation, on-call) for a banking platform processing **~40,000 refund requests/day** at month-end peak.
- Re-architected refunds from a synchronous flow — where a slow downstream bank API blocked the request thread and timed out — to an **idempotent async queue (RabbitMQ)**, lifting refund success rate from **~92% to ~99.5%** and cutting "refund stuck" support tickets by roughly half.
- Made retries safe by adding a **dedup key persisted before enqueue**, so a retry could never issue a double refund — the core correctness guarantee for money movement.
- Added a **dead-letter queue** after a poison-message incident wedged the refund pipeline (Sev-2), so a single bad message can no longer stall processing.
- Built an internal **refund-event replay tool** that lets QA reproduce production refund scenarios in staging; adopted by the ~6-person QA team daily.

### Software Engineer Trainee — Global IT Services Ltd
*Jan 2021 – Jul 2021 · Bengaluru*

- Built internal reporting tools in Java/Spring after an intensive Java/SQL training track.

## Skills

- **Languages:** Java, SQL, JavaScript
- **Backend:** Spring Boot, Hibernate, REST APIs, RabbitMQ, MySQL, Oracle
- **Practices:** Idempotency, async/queue-based design, dead-letter queues, on-call/production support, CI/CD (Jenkins)

## Education

### B.E. Information Science — Visvesvaraya Technological University
*2016 – 2020 · CGPA 8.1*

## Certifications

- Oracle Certified Associate, Java SE 8 · AWS Certified Cloud Practitioner
