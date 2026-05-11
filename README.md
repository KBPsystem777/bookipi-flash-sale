# Flash Sale System

A high-throughput, race-condition-proof flash sale platform built with Node.js, TypeScript, Fastify, Redis (Lua), PostgreSQL, BullMQ, React, Vitest, and k6.

The system guarantees three properties:

1. **No overselling** — `successful_purchases <= initial_stock`, always.
2. **One item per user** — even under thousands of simultaneous attempts.
3. **Fast hot path** — the user-facing request never waits on PostgreSQL.

---

## Quick Start

```bash
docker compose up -d                 # Redis + PostgreSQL
pnpm install
pnpm --filter server migrate         # apply DB schema
pnpm --filter server dev             # API on :3000
pnpm --filter server worker          # order persistence worker (separate terminal)
pnpm --filter frontend dev           # UI on :5173
```

Open `http://localhost:5173` and click **Buy now** to reserve an item.

A more detailed walkthrough lives in [`RUNNING_AND_TESTING.md`](./RUNNING_AND_TESTING.md).

---

## Architecture

```mermaid
flowchart TD
  Client["React SPA<br/>Vite + TypeScript"] -->|HTTPS JSON| API["Fastify API<br/>stateless routes"]
  API -->|EVALSHA reserve.lua| Redis["Redis<br/>stock counter · users set · sale config"]
  API -->|enqueue successful reserve| Queue["BullMQ<br/>(Redis-backed)"]
  Queue --> Worker["Order Worker"]
  Worker --> Postgres["PostgreSQL<br/>orders · sale_config · audit_log"]
  API -->|status & user state| Redis
```

### Hot path (user-facing)

```
Client → Fastify → Redis Lua script → JSON response
```

The Lua script (`server/src/lua/reserve.lua`) atomically:

1. Reads the sale window from Redis's own clock (no host-clock skew).
2. Rejects requests outside the window (`NOT_STARTED` / `ENDED`).
3. Rejects duplicate users via `SISMEMBER` on the purchased-users set.
4. Rejects when stock is zero (`SOLD_OUT`).
5. Decrements the stock counter and inserts the user into the set.

Because Redis runs scripts on its single command loop, **all five steps happen with zero interleaving** — no application lock, no DB transaction, no race window.

### Cold path (durable persistence)

```
Successful reserve → BullMQ job → PostgreSQL insert
```

The worker performs an idempotent `INSERT … ON CONFLICT DO NOTHING` keyed on `(user_id, sale_id)`. Combined with deterministic BullMQ job ids (`saleId:userId`), this makes the whole persistence path **safe against retries, redeliveries, and worker restarts**.

---

## Why this design

### Redis Lua for atomic reservation

A PostgreSQL `UPDATE … WHERE stock > 0` would also be correct, but it forces the entire spike through the database — every contended row needs locking, and connection pools saturate fast. Redis keeps the sale decision in-memory and decides it in one round trip.

### Fastify over Express

Lower per-request overhead, structured Pino logging, and a route model that pairs cleanly with Zod input validation. The API stays stateless and horizontally scalable.

### BullMQ for async durability

Order persistence is important, but it's **not part of the user-facing race**. BullMQ decouples the spike from PostgreSQL and retries failed inserts with exponential backoff if the DB hiccups.

### TypeScript strict + Zod

Strict TS (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`) catches internal contract mistakes at compile time. Zod validates external input at the boundary before it reaches the service layer.

---

## Project structure

```text
flash-sale/
├── server/
│   ├── src/
│   │   ├── app.ts                  Fastify composition root (used by index.ts and tests)
│   │   ├── index.ts                Process entrypoint — wires up real clients and listens
│   │   ├── config.ts               Zod-validated environment configuration
│   │   ├── lua/reserve.lua         Atomic reservation script (the heart of the system)
│   │   ├── routes/
│   │   │   ├── health.routes.ts    GET /api/health
│   │   │   └── sale.routes.ts      GET /api/sale/status · POST /api/sale/purchase · GET /api/sale/me/:userId
│   │   ├── schemas/sale.schema.ts  Zod request schemas
│   │   ├── services/
│   │   │   ├── redis.client.ts     Redis sale state + Lua script loader
│   │   │   ├── order.queue.ts      BullMQ producer
│   │   │   ├── sale.service.ts     Purchase orchestration
│   │   │   └── db.client.ts        PostgreSQL pool + migrations
│   │   ├── workers/order.worker.ts BullMQ consumer (run as a separate process)
│   │   └── lib/errors.ts           Domain error codes + HTTP status mapping
│   ├── tests/
│   │   ├── unit/                   Pure unit tests with stubbed deps
│   │   └── integration/            In-process Fastify tests via app.inject()
│   └── migrations/001_init.sql     orders · sale_config · audit_log
├── frontend/                       Vite + React + TypeScript SPA
│   └── src/
│       ├── App.tsx                 Status polling, purchase flow, result rendering
│       ├── api/client.ts           Typed fetch wrapper (/api/* via Vite proxy)
│       └── components/             BuyButton · SaleStatus · DynamicBackground
├── stress/k6.purchase.js           k6 ramping-arrival-rate scenario (up to 5k VUs)
└── docs/design-decisions.md        Long-form rationale for the major choices
```

---

## API reference

| Method | Path                       | Description                                                 | Success | Failure                                                  |
| ------ | -------------------------- | ----------------------------------------------------------- | ------- | -------------------------------------------------------- |
| GET    | `/api/health`              | Liveness probe                                              | 200     | —                                                        |
| GET    | `/api/sale/status`         | Stock, sale window, active flag                             | 200     | —                                                        |
| POST   | `/api/sale/purchase`       | Atomic reservation. Body: `{ "userId": "..." }`             | 200     | 400 `VALIDATION_ERROR` / 409 sale-state / 503 not-config |
| GET    | `/api/sale/me/:userId`     | Has this user purchased?                                    | 200     | 400 `VALIDATION_ERROR`                                   |

### Error codes (returned in JSON body)

| Code                | HTTP | Meaning                                          |
| ------------------- | ---- | ------------------------------------------------ |
| `NOT_CONFIGURED`    | 503  | No `startTime`/`endTime` set in Redis yet        |
| `NOT_STARTED`       | 409  | Sale window is still in the future               |
| `ENDED`             | 409  | Sale window has closed                           |
| `ALREADY_PURCHASED` | 409  | This `userId` already won an item                |
| `SOLD_OUT`          | 409  | Stock is zero                                    |
| `VALIDATION_ERROR`  | 400  | `userId` failed Zod validation                   |

---

## Failure modes considered

1. **Redis crashes mid-sale.** With Redis AOF + a replica, recovery is automatic; on a full wipe, rebuild `users` and stock from PostgreSQL via `initial_stock - count(orders)`.
2. **API node crashes after a reservation but before the queue enqueue.** Production hardening: append a reservation event to a Redis Stream inside the Lua script and run a continuous reconciler that compares the stream against the `orders` table.
3. **PostgreSQL unreachable.** The hot path stays alive — BullMQ retries with exponential backoff (10 attempts, 250ms base) and `removeOnFail: false` keeps the job for manual inspection.
4. **Clock skew across API nodes.** The Lua script uses Redis `TIME`, so the entire fleet shares one clock source for the window check.
5. **Bot abuse / replay.** Out of scope for the demo; in production add IP + user rate limiting, a WAF, captcha, and signed sale-entry tokens.

---

## Testing

```bash
pnpm --filter server test       # all unit + integration tests (9 tests)
```

Coverage includes:

- **Unit** — `SaleService` enqueues correctly on success and throws the right typed errors for each rejection branch (`tests/unit/sale.service.spec.ts`).
- **Integration / flow** — full purchase → status → duplicate-rejection cycle through Fastify's `inject()` (`tests/integration/purchase.flow.spec.ts`).
- **Integration / concurrency** — the two invariants the system exists to guarantee (`tests/integration/concurrency.spec.ts`):
  - 1000 concurrent distinct users with stock 100 → **exactly 100 succeed, 900 see `SOLD_OUT`**.
  - 1000 concurrent attempts by the **same** user → **exactly 1 succeeds, 999 see `ALREADY_PURCHASED`**.

The integration tests use an in-memory `AtomicSaleFake` (`tests/integration/fakes.ts`) that mirrors the Lua script's behavior under a promise-chain mutex, so the suite runs hermetically — no Redis required.

### Tooling

```bash
pnpm format          # auto-format with Prettier
pnpm format:check    # CI guard — fails on style drift
pnpm --filter server lint    # tsc --noEmit
pnpm --filter frontend lint  # tsc --noEmit
```

---

## Stress test

```bash
k6 run stress/k6.purchase.js
```

Ramps from 100 → 5000 RPS over 35s. Success criteria:

- `purchase_success` ≤ configured stock (and exactly equal if the sale closes during the run).
- `http_req_failed` < 1% (business 4xx don't count as failures).
- `http_req_duration` p95 < 200ms, p99 < 500ms.

Fill this table after running on a target machine:

| Metric              | Value                                       |
| ------------------- | ------------------------------------------- |
| Total requests      | TBD                                         |
| Successful purchases| Must match configured stock exactly         |
| Sold-out responses  | TBD                                         |
| p50 / p95 / p99     | TBD                                         |
| Error rate          | TBD                                         |
| Peak throughput     | TBD                                         |

---

## Scaling beyond a single host

- **Redis Cluster** with hash-tagged sale keys (`sale:{flash1}:stock`) keeps all keys for one sale on one shard, so the Lua script still runs atomically.
- **Multiple Fastify replicas** behind an L7 load balancer; the API is stateless.
- **Edge rate limiting** to absorb pathological traffic before it reaches Redis.
- **Short-TTL CDN caching** for `/api/sale/status` (e.g. 500ms) — it's the highest-volume endpoint and is fine to be slightly stale.

---

## Production additions (not in this demo)

- Redis AOF + replica + automated failover.
- Continuous reservation-to-order reconciliation.
- OpenTelemetry traces + Prometheus metrics.
- Authenticated `userId` (signed cookie / JWT) so a single attacker can't impersonate 10k users.
- Waiting room with signed entry tokens.
- WAF and bot detection.
