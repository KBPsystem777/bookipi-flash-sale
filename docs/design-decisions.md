# Design Decisions

## Redis Lua on the Purchase Path

The reservation decision happens inside one Redis Lua script. Redis executes scripts atomically on its single-threaded command loop, so the sale window check, duplicate-user check, stock check, decrement, and user-set insert cannot interleave with another purchase attempt.

This is the part of the system that prevents overselling. PostgreSQL records the durable result later, but the user-facing sale state is Redis during the sale window.

## Fastify Instead of Express

Fastify gives strong throughput, structured logging, lifecycle hooks, and schema-oriented route design without much ceremony. For a stateless API under flash-sale traffic, the lower overhead matters.

## BullMQ for Durability Decoupling

Successful reservations enqueue an order job. The API returns after the Redis reservation and queue write, while the worker performs idempotent PostgreSQL inserts with `on conflict do nothing`.

This keeps PostgreSQL from becoming the bottleneck during the spike. If PostgreSQL is slow or temporarily unavailable, BullMQ absorbs the backlog and retries.

## PostgreSQL as Durable Audit Store

Redis is the hot-path state machine; PostgreSQL is the durable order ledger. The schema enforces one order per `(user_id, sale_id)` so repeated queue delivery is safe.

## Accepted Tradeoffs

- Redis and BullMQ add operational complexity compared with a single database.
- The order table is eventually consistent with Redis during the sale window.
- If an API process dies after reservation but before queue acknowledgement, a reconciliation job should rebuild missing orders from the Redis purchased-user set or append a reservation stream in the Lua script. For a production version, that reconciliation would run continuously.
