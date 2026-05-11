# Running and Testing the Flash Sale System

This guide is written for interviewers and reviewers who want to spin up the system, exercise the UI, and validate the concurrency guarantees — start to finish, no prior context required.

---

## Architecture Overview

The system is a high-throughput flash sale application. Four processes collaborate to serve a purchase:

| Process | Role |
|---|---|
| **Frontend** (React + Vite) | Polls `/api/sale/status` every 2 s and lets users reserve items |
| **API Server** (Fastify) | Thin HTTP layer; delegates all concurrency logic to a Redis Lua script |
| **Order Worker** (BullMQ) | Drains the job queue and writes confirmed reservations to PostgreSQL |
| **Infrastructure** | Redis 7 (stock counter + Lua atomics), PostgreSQL 16 (durable order ledger) |

The critical insight: **Redis does all the hard work**. A single Lua script (`server/src/lua/reserve.lua`) runs atomically in Redis's single-threaded command loop, so no two purchases can interleave — even under thousands of concurrent requests. The database is never in the hot path.

```
Browser → Fastify → reserve.lua (Redis) → BullMQ job → Worker → PostgreSQL
               ↑ responds in <5 ms          (async, durable)
```

---

## Prerequisites

| Tool | Minimum version | Check |
|---|---|---|
| Node.js | 22.0.0 | `node -v` |
| pnpm | 10.0.0 | `pnpm -v` |
| Docker & Docker Compose | any recent | `docker compose version` |
| k6 | any | `k6 version` *(stress tests only)* |

---

## Setup Instructions

### 1. Install Dependencies

Run once from the repository root:

```bash
pnpm install
```

This installs dependencies for the root workspace, `server/`, and `frontend/` in a single pass.

### 2. Configure Environment Variables

The server ships with developer-friendly defaults (see `server/src/config.ts`) so **no `.env` file is required for a local demo**. The defaults are:

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | API listen port |
| `REDIS_URL` | `redis://localhost:6379` | Redis connection |
| `DATABASE_URL` | `postgres://flash:flash@localhost:5432/flash_sale` | PostgreSQL connection |
| `SALE_ID` | `flash1` | Logical sale identifier used as a Redis key namespace |
| `SALE_INITIAL_STOCK` | `1000` | Units seeded into Redis at startup |
| `SALE_START_OFFSET_SECONDS` | `-60` | Negative → sale is already active when the server boots |
| `SALE_DURATION_SECONDS` | `3600` | Sale stays open for 1 hour |

If you need to override anything (e.g. reduce stock to 10 to watch it sell out quickly), create `server/.env`:

```bash
cp .env.example server/.env
# Then edit server/.env
```

### 3. Start Infrastructure

```bash
docker compose up -d
```

Both containers run health checks. Wait until both are `healthy` before starting the server:

```bash
docker compose ps
```

Expected output:
```
NAME        STATUS
redis       Up (healthy)
postgres    Up (healthy)
```

---

## Running the Application

You need **three processes** running simultaneously for the full system: the API server, the order worker, and the frontend. Open three terminal tabs.

### Terminal 1 — API Server

```bash
cd server
pnpm dev
```

Expected output:
```
[INFO] Database migrated successfully
[INFO] Sale seeded: flash1 | stock=1000 | window=[<start> → <end>]
[INFO] Server listening at http://0.0.0.0:3000
```

> The migration (`migrations/001_init.sql`) runs automatically on every boot and is idempotent — safe to restart repeatedly.

### Terminal 2 — Order Worker

```bash
cd server
pnpm worker
```

Expected output:
```
[INFO] Order worker started, listening for jobs...
```

The worker processes BullMQ jobs from Redis and writes each confirmed reservation into PostgreSQL. **Without this process, the UI will appear to work, but orders will not persist to the database.**

### Terminal 3 — Frontend

```bash
cd frontend
pnpm dev
```

Expected output:
```
VITE v6.x.x  ready in XXX ms
➜  Local:   http://localhost:5173/
```

Open **http://localhost:5173** in your browser.

---

## Navigating the UI

The UI is intentionally minimal — it surfaces the system's real-time state rather than mocking it.

### Status Panel (top)

Four live metrics polled from `/api/sale/status` every 2 seconds:

| Metric | Meaning |
|---|---|
| **State** | `Live` (sale is within its time window) or `Closed` |
| **Remaining** | Units left in the Redis stock counter |
| **Reserved** | Total purchases committed so far |
| **Window** | Sale open/close time formatted in local time |

The panel renders skeleton placeholders on first load and an `API unavailable` error if the server is unreachable.

### Purchase Panel (middle-left)

1. **User ID field** — Pre-filled with `demo_user`. This is the identity that gets recorded in Redis and PostgreSQL. Change it to try different users.
2. **Buy now button** — Disabled with a descriptive hint when the action is blocked:
   - `Enter a user ID to reserve an item.` — field is empty
   - `The sale window is not active.` — sale is closed or not yet started
   - `The sale is sold out.` — stock counter reached 0
   - `This user has already purchased.` — the entered user ID is in the Redis purchased-users set (checked debounced, 250 ms after you stop typing)
3. Clicking **Buy now** fires `POST /api/sale/purchase` and disables the button with a spinner while the request is in flight.

### Result Panel (middle-right)

Shows the outcome of the most recent purchase attempt:

| State | What you see |
|---|---|
| No attempt yet | Neutral idle panel |
| **Success** | Green panel: `<userId> reserved an item. Remaining stock: <N>.` |
| **Failure** | Red panel with the rejection reason (e.g. `Sold out`, `Already purchased`, `Sale ended`) |

On success the stock counter in the Status Panel updates immediately (optimistic update) without waiting for the next 2-second poll.

### Demonstrating Key Behaviors to Interviewers

**1. One purchase per user (duplicate rejection)**
- Enter any user ID and click **Buy now** → succeeds.
- Click **Buy now** again with the same user ID → red panel: `Already purchased`.
- The check is atomic inside the Lua script — no race window.

**2. Real-time stock countdown**
- Open the UI in two browser tabs side by side.
- Click **Buy now** in one tab (with a unique user ID each time).
- The **Remaining** counter in the Status Panel of both tabs updates within 2 seconds.

**3. Sell-out behavior**
- Set `SALE_INITIAL_STOCK=5` in `server/.env`, restart the API, and make 5 purchases with 5 different user IDs.
- The 6th attempt (any user ID) returns the red `Sold out` panel. The button also becomes permanently disabled once the counter hits 0.

**4. API endpoints directly**
You can hit the API without the UI to verify behaviour independently:

```bash
# Sale status
curl http://localhost:3000/api/sale/status | jq

# Attempt a purchase
curl -X POST http://localhost:3000/api/sale/purchase \
  -H "Content-Type: application/json" \
  -d '{"userId":"interviewer_1"}' | jq

# Check if a user has purchased
curl http://localhost:3000/api/sale/me/interviewer_1 | jq

# Health check
curl http://localhost:3000/api/health
```

---

## Testing

### Unit and Integration Tests

The server test suite uses **Vitest** and covers three layers:

| Suite | File | What it tests |
|---|---|---|
| Unit | `tests/unit/sale.service.spec.ts` | Service logic with stub Redis / queue fakes |
| Integration: purchase flow | `tests/integration/purchase.flow.spec.ts` | Full HTTP → Redis → BullMQ flow against real Redis |
| Integration: concurrency | `tests/integration/concurrency.spec.ts` | Fires many simultaneous requests; asserts exactly N reservations are accepted, zero oversold |

Run all tests:

```bash
pnpm test
```

Or run only the server tests:

```bash
cd server
pnpm test
```

The concurrency test is the most important one to observe during a review — it directly validates the oversell-prevention guarantee that the Redis Lua script provides.

### End-to-End Stress Testing (k6)

The k6 script ramps to **5,000 virtual users** to simulate a flash sale spike.

**Prerequisites**: API server and worker must be running. k6 must be installed.

```bash
k6 run stress/k6.purchase.js
```

What to watch:
- `http_req_duration` — p95 latency should stay well under 100 ms
- `http_req_failed` — should be near 0% (4xx rejections like `SOLD_OUT` are expected and counted separately)
- After the run, query PostgreSQL to confirm exactly `SALE_INITIAL_STOCK` rows in the `orders` table and zero duplicates

```bash
docker compose exec postgres psql -U flash -d flash_sale \
  -c "SELECT COUNT(*), COUNT(DISTINCT user_id) FROM orders;"
```

Both counts must be equal and must equal the stock that was configured.

---

## Common Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| `ECONNREFUSED` on startup | Redis or PostgreSQL not running | `docker compose up -d && docker compose ps` |
| Status panel shows `API unavailable` | API server not running | Start Terminal 1 |
| Purchase succeeds in UI but no row in DB | Worker not running | Start Terminal 2 |
| Button stuck on `Reserving` | API server crashed | Check Terminal 1 logs |
| `Sale not configured` error | Redis was flushed or sale not seeded | Restart the API server |
| Port conflicts | Another process on 3000/5173/5432/6379 | Kill the conflicting process or change the port via env vars |
