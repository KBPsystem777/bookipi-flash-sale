import http from 'k6/http';
import { check } from 'k6';
import { Counter } from 'k6/metrics';

const successCount = new Counter('purchase_success');
const soldOutCount = new Counter('purchase_sold_out');
const dupeCount = new Counter('purchase_already_purchased');

export const options = {
  scenarios: {
    flash_sale: {
      executor: 'ramping-arrival-rate',
      startRate: 100,
      timeUnit: '1s',
      preAllocatedVUs: 500,
      maxVUs: 5000,
      stages: [
        { target: 2000, duration: '15s' },
        { target: 5000, duration: '15s' },
        { target: 0, duration: '5s' }
      ]
    }
  },
  thresholds: {
    http_req_duration: ['p(95)<200', 'p(99)<500'],
    http_req_failed: ['rate<0.01']
  }
};

export default function () {
  const userId = `vu_${__VU}_iter_${__ITER}`;
  const res = http.post('http://localhost:3000/api/sale/purchase', JSON.stringify({ userId }), {
    headers: { 'Content-Type': 'application/json' }
  });

  const body = res.json();
  if (res.status === 200) successCount.add(1);
  else if (body.code === 'SOLD_OUT') soldOutCount.add(1);
  else if (body.code === 'ALREADY_PURCHASED') dupeCount.add(1);

  check(res, {
    'no 5xx': (r) => r.status < 500,
    'response under 500ms': (r) => r.timings.duration < 500
  });
}
