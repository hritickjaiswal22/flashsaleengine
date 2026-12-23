## The Project

A backend system where many concurrent buyers compete for limited-stock inventory during a timed flash sale. Core guarantee: **zero overselling, no duplicate orders, no lost holds — even when workers crash, payments time out, or 10k requests land on the same SKU in the same second.**

This isn't "build a checkout flow." It's "prove — with a load test — that your concurrency model doesn't lie."

---

## Phase 1 — MVP: Core Correctness

**Thesis:** the system is _correct_ under concurrency. No resilience, no polish — just "can this never oversell."

| Area                  | Feature                                                                                                                                       |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| **Auth**              | JWT auth (reuse LedgerLite's pattern — don't rebuild this)                                                                                    |
| **Sale setup**        | Admin/seed endpoint: create a Sale (SKUs, stock qty, start/end time)                                                                          |
| **Multi-tenancy**     | Multiple concurrent sales, multiple SKUs per sale, **from day 1** — Redis keys namespaced `inventory:{saleId}:{skuId}`                        |
| **Reservation**       | `POST /sales/:saleId/items/:skuId/reserve` — Lua script: atomic check-and-decrement, returns `reservation_id` + expiry                        |
| **Hold + expiry**     | Reservation TTL (e.g. 5 min) in Redis; delayed job (BullMQ or cron) auto-releases stock if not confirmed in time                              |
| **Simulated payment** | `POST /reservations/:id/confirm` — fake payment (success/fail toggle for testing failure paths)                                               |
| **Order commit**      | On payment success, write `Order` row to Postgres — **this is your safety net**, not the primary defense. `UNIQUE(reservation_id)` constraint |
| **Order history**     | `GET /orders` — cursor pagination (reuse LedgerLite pattern)                                                                                  |
| **Basic throttle**    | Simple per-user rate limit on `/reserve` (prevents naive spam scripts, not real bot pressure)                                                 |
| **Error contracts**   | Sold-out, sale-not-started, sale-ended, invalid-SKU, already-reserved — explicit response shapes                                              |
| **Proof artifact**    | Load test script: N concurrent fake buyers vs. M stock → assert `orders.count === M`, zero oversell, zero duplicate                           |

**Explicitly excluded from v1:** idempotency keys, DLQ, notifications, waiting room, analytics, WebSockets. If you're tempted to add any of these before the load test passes cleanly, that's scope creep — stop.

**MVP is done when:** you can kill your own server mid-load-test, restart it, and the stock count is still mathematically correct.

---

## Phase 2 — Failure Resilience (nice-to-have, only after MVP proven)

**Thesis:** the system survives _partial failure_ — workers dying, payments timing out, clients retrying blindly.

| Area                       | Feature                                                                                                                                  |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **Idempotency**            | Client-supplied idempotency key on `/confirm` — dedup via Redis `SETNX` or a unique constraint table; retried confirm calls are safe     |
| **Async decoupling**       | Move order finalization off the request path — `/confirm` returns `202 Accepted`, a BullMQ worker does the actual DB write               |
| **Retry policy**           | Exponential backoff on the payment/order worker, capped attempts                                                                         |
| **Dead-letter queue**      | Jobs exceeding max retries land in a DLQ; expose a way to list/inspect them                                                              |
| **Crash recovery**         | Explicitly test: `kill -9` a worker mid-job → confirm BullMQ's stalled-job detection reclaims it, no lost or double-processed job        |
| **Reconciliation job**     | Periodic job comparing Redis stock counter vs. Postgres committed orders vs. issued-reservations count — catches silent drift            |
| **Reliable notifications** | Order-confirmed/failed email or webhook, itself in a retried async job (not fire-and-forget)                                             |
| **Audit trail**            | Every reservation state transition logged (`reserved → confirmed / expired / failed`) — this is what you'll screen-share in an interview |

**Phase 2 is done when:** you can kill a worker mid-payment-processing and prove — with logs — that no customer was double-charged and no stock was silently lost.

---

## Phase 3 — Impressive Layer (project-complete bar)

**Thesis:** this is what separates "correct CRUD with Redis" from "I understand production flash-sale systems."

| Area                            | Feature                                                                                                                                                                                    |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Virtual waiting room**        | Redis sorted set, score = arrival timestamp; admits users to the reservation stage at a controlled rate — protects the whole system from thundering herd                                   |
| **Real rate limiting**          | Token bucket / GCRA per-user _and_ per-IP in Redis — actual bot/scalper defense, not the naive v1 throttle                                                                                 |
| **Live stock countdown**        | WebSocket or SSE push of remaining stock to connected clients                                                                                                                              |
| **Post-sale analytics**         | Parameterized reporting endpoint: sell-through rate, time-to-sellout, funnel (waiting-room entries → reservations → confirmed orders) — reuse LedgerLite's parameterized reporting pattern |
| **Admin dashboard**             | Live queue depth, DLQ size, conversion funnel, sale controls                                                                                                                               |
| **Documented load test report** | Sustained req/sec, p99 latency, zero-oversell proof — a written artifact, not just "trust me"                                                                                              |
| **ADR-style write-up**          | 1-pager per major decision: Lua-DECR vs. `FOR UPDATE`, Redis-first vs. DB-first, waiting-room design — **this is the actual interview weapon**, more than the code itself                  |
| **Stretch: chaos test**         | Kill Redis or a worker mid-sale intentionally, document recovery behavior                                                                                                                  |

**Project is complete when:** you can defend every one of these decisions verbally, unscripted, with the load-test numbers to back it, in under 90 seconds each.

---

## One Thing to Flag

Phase 1 → 2 → 3 is a hard gate, not a soft suggestion — you've flagged your own tendency to run tracks in parallel before finishing one. The waiting room and analytics in Phase 3 are the _fun_ parts and will pull at you before the boring correctness work in Phase 1 is load-tested and proven. Resist that.

---

## Where the plan is thinner than it needs to be

**1. Deployment and CI/CD are missing from the MVP gate.**  
This is the biggest gap. The plan is strong on _correctness_ but silent on _shipping_. Recruiters and hiring managers consistently look for evidence that a project runs outside localhost: a deployed URL, a Dockerfile, a CI pipeline, environment configuration, and logs . A flash-sale backend that only runs via `docker compose up` on your laptop is still a localhost project in the eyes of many screeners. **Add deployment to the Phase 1 or Phase 2 gate** — even a single free-tier instance (Render, Fly.io, or EC2) with a GitHub Actions pipeline that runs tests and deploys on merge. This is not scope creep; it is what makes the project believable.

**2. Observability should not wait for Phase 3.**  
The plan includes an admin dashboard and audit trail, but not system-level observability: structured logs, request metrics, queue depth, Redis memory, DB connection pool usage. Production backends are debugged through logs and metrics, not through a dashboard you built yourself. At minimum, add structured logging and a `/metrics` endpoint (Prometheus format) in Phase 2. The FlashBuy reference project, which is very close to your plan, includes Prometheus/Grafana and a `metrics.py` module precisely because load-test numbers without observability are hard to trust .

**3. Automated tests are under-specified.**  
A load-test script proves the happy-path invariant, but it does not replace unit and integration tests for reservation expiry, idempotency deduplication, worker retry, and DLQ behavior. The FlashBuy project ships with 21 automated tests and a `prove_race_condition.py` script alongside its load test . You do not need a huge suite, but you do need a small suite that would fail if someone broke the atomic decrement or the unique `reservation_id` constraint.

**4. Idempotency is correctly placed in Phase 2, but make sure it actually lands there.**  
Your plan explicitly excludes idempotency keys from v1. That is defensible for the MVP, but idempotency is one of the most common backend interview topics, and many production-grade job descriptions list duplicate requests alongside race conditions . The risk is not that Phase 2 is too late — it is that Phase 2 never gets finished because Phase 3 is more exciting. Treat Phase 2’s idempotency and crash-recovery work as the _real_ completion bar for “production-ready,” not Phase 3’s waiting room.

**5. Flash-sale projects are common; your differentiation must be the rigor.**  
There are public flash-sale projects with waiting rooms, Lua scripts, BullMQ workers, load tests, and engineering journals . That does not make your project less valuable, but it means a recruiter may have seen the pattern before. What they have not seen is _your_ proof, _your_ failure-mode write-up, and _your_ ability to explain why you chose Redis Lua over `SELECT FOR UPDATE`, why you moved order commit off the request path, and what happens when a worker is `kill -9`’d mid-job. The ADR artifacts and the load-test report are what turn a common project into a credible signal.

---

## Should you change the project?

No. The thesis is sound, the scope is appropriately difficult for an internship portfolio, and the phased approach is the right way to build it. The changes I would make are **additive, not structural**:

- **Pull deployment + CI/CD into Phase 1 or early Phase 2.** A project that is only runnable on your machine leaves the most visible production gap unaddressed.
- **Add structured logging and a basic `/metrics` endpoint in Phase 2.** This is what makes the crash-recovery and reconciliation stories observable, not just asserted.
- **Add a small automated test suite alongside the load test.** Unit tests for the Lua reservation logic, integration tests for expiry and idempotency, and a test that deliberately breaks the unique constraint to prove the safety net works.
- **Keep the ADR write-ups public and linked from the README.** This is the highest-leverage artifact you will produce. A one-pager titled “Why Redis Lua instead of Postgres `FOR UPDATE`” with your measured p99 latency under contention is worth more than another endpoint.

**Bottom line:** This is a good project — likely better than what most internship candidates bring — provided you treat deployment, observability, and the Phase 2 resilience work as non-negotiable, and provided you can walk into an interview and defend every decision with numbers. The plan is not too ambitious; it is appropriately ambitious. The risk is not that the project is wrong, but that the fun Phase 3 work will crowd out the boring proof work. You already flagged that tendency yourself. That self-awareness is the best signal in the whole document.
