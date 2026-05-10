# Flash Sale System

A high-throughput, race-condition-proof flash sale platform built with Node.js, TypeScript, Fastify, Redis Lua scripts, PostgreSQL, BullMQ, React, Vitest, and k6.

The critical guarantees are simple: no overselling, one item per user, and a fast hot path that does not wait on PostgreSQL writes.

## Quick Start

```bash
docker compose up -d
pnpm install
pnpm --filter server migrate
pnpm --filter server dev
pnpm --filter server worker
pnpm --filter frontend dev
```

API: `http://localhost:3000`  
Frontend: `http://localhost:5173`

## Architecture

```mermaid
flowchart TD
  Client["React SPA<br/>Vite + TypeScript"] -->|HTTPS JSON| API["Fastify API Server<br/>stateless routes"]
  API -->|EVALSHA reserve.lua| Redis["Redis<br/>stock counter<br/>users set<br/>sale config"]
  API -->|enqueue successful reserve| Queue["BullMQ<br/>Redis backed queue"]
  Queue --> Worker["Order Worker"]
  Worker --> Postgres["PostgreSQL<br/>orders<br/>sale_config<br/>audit_log"]
  API -->|status and user state| Redis
```

### Hot Path

Client -> Fastify -> Redis Lua script -> response.

The Lua script checks sale configuration, sale window, duplicate purchase, and available stock before mutating anything. Redis executes the script atomically, so there is no interleaving between competing purchase attempts.

### Cold Path

Successful reserve -> BullMQ job -> PostgreSQL insert.

The worker uses an idempotent `insert ... on conflict do nothing`, so queue retries cannot create duplicate orders.

## Why This Design

### Redis Lua for Atomic Reservation

A naive PostgreSQL decrement can be made correct with locks, but it pushes the spike into the database. This system keeps the sale decision in Redis, where the whole reservation runs in one atomic script and one network round trip.

### Fastify over Express

Fastify has lower overhead, built-in structured logging, and a route model that works cleanly with TypeScript validation. The API remains stateless and horizontally scalable.

### BullMQ for Async Persistence

Order persistence is important, but it is not part of the user-facing race. BullMQ decouples the spike from PostgreSQL and retries failed inserts when the database recovers.

### TypeScript Strict + Zod

Strict TypeScript catches internal contract mistakes. Zod validates external request input before it reaches the service layer.

## Failure Modes Considered

1. **Redis crashes mid sale.** Use Redis AOF and a replica. On recovery, rebuild `users` and stock from PostgreSQL orders: `initial_stock - count(orders)`.
2. **API node crashes after Redis reserve but before durable persistence.** Production hardening should add a reconciliation loop from Redis purchased-user state, or append a Redis stream event inside the Lua script for reservation recovery.
3. **PostgreSQL unreachable.** The hot path stays alive. BullMQ retries order persistence until PostgreSQL recovers.
4. **Clock skew across API nodes.** The Lua script uses Redis `TIME`, so the sale window has one clock source.
5. **Bot abuse.** Add IP/user rate limits, edge WAF rules, captcha or proof-of-humanity, and signed sale-entry tokens.

## Testing

```bash
pnpm --filter server test
```

Coverage includes:

- Service success and each business rejection branch.
- HTTP purchase flow.
- 1000 concurrent distinct users with stock 100: exactly 100 succeed.
- 1000 concurrent attempts by one user: exactly one succeeds.

## Stress Test

```bash
k6 run stress/k6.purchase.js
```

Fill this table after a real run on the target machine:

| Metric | Value |
|---|---|
| Total requests | TBD |
| Successful purchases | Must match configured stock exactly |
| Sold out responses | TBD |
| p50 latency | TBD |
| p95 latency | TBD |
| p99 latency | TBD |
| Error rate | TBD |
| Peak throughput | TBD |

At 10x scale, the next changes are Redis Cluster with sale-key sharding, multiple Fastify replicas behind a load balancer, edge rate limiting, and short-TTL caching for `/api/sale/status`.

## Project Structure

```text
flash-sale/
  server/       Fastify API, Redis Lua client, BullMQ worker, migrations, tests
  frontend/     Vite React TypeScript UI
  stress/       k6 load scenario
  docs/         Architecture and tradeoff notes
```

## Production Additions

- Redis Cluster and replicas.
- Continuous reconciliation for reserved users not yet present in PostgreSQL.
- OpenTelemetry traces and Prometheus metrics.
- Rate limiting per IP and per user.
- WAF and bot detection.
- Waiting room with signed entry tokens.
# bookipi-flash-sale
