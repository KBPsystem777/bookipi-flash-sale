# Stress Testing

Run the API and worker first:

```bash
docker compose up -d
pnpm install
pnpm --filter server migrate
pnpm --filter server dev
pnpm --filter server worker
```

Then run:

```bash
k6 run stress/k6.purchase.js
```

Report these in the main README after a real run:

| Metric | Why it matters |
|---|---|
| `purchase_success` | Must equal configured stock exactly. |
| `purchase_sold_out` | Expected once stock reaches zero. |
| `http_req_duration p(95)/p(99)` | Shows hot-path latency under spike load. |
| `http_req_failed` | Should stay under 1%; 409 business rejections are acceptable. |

The important invariant is correctness first: successful purchases must never exceed stock, even if latency rises under load.
