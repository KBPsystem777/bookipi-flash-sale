import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, ShieldCheck } from 'lucide-react';
import {
  getSaleStatus,
  getUserStatus,
  purchase,
  type PurchaseFailure,
  type PurchaseSuccess,
  type SaleStatus as SaleStatusModel
} from './api/client';
import { BuyButton } from './components/BuyButton';
import { SaleStatus } from './components/SaleStatus';
import { DynamicBackground } from './components/DynamicBackground';

type Result = PurchaseSuccess | PurchaseFailure | null;

/**
 * Flash Sale UI.
 *
 * Three pieces of state drive the screen:
 *   - `status`         The latest sale snapshot from /api/sale/status, polled every 2s.
 *   - `hasPurchased`   Whether the entered userId already owns an item (debounced lookup).
 *   - `result`         The outcome of the most recent purchase attempt.
 *
 * The status poll is intentionally light (one GET per 2s) — the source of
 * truth lives on the server. The optimistic update in handlePurchase() just
 * keeps the UI responsive between polls.
 */
export function App() {
  const [status, setStatus] = useState<SaleStatusModel | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [userId, setUserId] = useState('demo_user');
  const [hasPurchased, setHasPurchased] = useState(false);
  const [result, setResult] = useState<Result>(null);
  const [submitting, setSubmitting] = useState(false);

  // Poll the sale status every 2 seconds. The `alive` flag guards against
  // setState on an unmounted component if a fetch resolves after cleanup.
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const nextStatus = await getSaleStatus();
        if (!alive) return;
        setStatus(nextStatus);
        setStatusError(null);
      } catch (error) {
        if (!alive) return;
        setStatusError(error instanceof Error ? error.message : 'Could not fetch sale status.');
      } finally {
        if (alive) setLoadingStatus(false);
      }
    };

    void load();
    const interval = window.setInterval(load, 2000);
    return () => {
      alive = false;
      window.clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    const normalized = userId.trim();
    if (!normalized) {
      setHasPurchased(false);
      return;
    }

    let alive = true;
    const timeout = window.setTimeout(async () => {
      try {
        const user = await getUserStatus(normalized);
        if (alive) setHasPurchased(user.purchased);
      } catch {
        if (alive) setHasPurchased(false);
      }
    }, 250);

    return () => {
      alive = false;
      window.clearTimeout(timeout);
    };
  }, [userId, result]);

  const disabledReason = useMemo(() => {
    if (!userId.trim()) return 'Enter a user ID to reserve an item.';
    if (!status?.active) return 'The sale window is not active.';
    if (status.stock <= 0) return 'The sale is sold out.';
    if (hasPurchased) return 'This user has already purchased.';
    return null;
  }, [hasPurchased, status, userId]);

  // On success the response carries the authoritative remaining stock from
  // Redis; we splice it into local state for an immediate UI update instead
  // of waiting for the next 2s poll. On failure the API returns a typed
  // PurchaseFailure body which we render verbatim.
  async function handlePurchase() {
    setSubmitting(true);
    setResult(null);
    try {
      const response = await purchase(userId.trim());
      setResult(response);
      setHasPurchased(true);
      setStatus((current) =>
        current
          ? {
              ...current,
              stock: response.remaining,
              purchasedCount: current.purchasedCount + 1
            }
          : current
      );
    } catch (error) {
      setResult(error as PurchaseFailure);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <DynamicBackground />
      <main className="shell">
        <section className="intro">
          <div>
            <h1>Flash Sale Control Room</h1>
            <p className="lede">Atomic reservations, one purchase per user, and async durable order persistence.</p>
          </div>
          <div className="trust-badge" aria-label="System guarantee">
            <ShieldCheck size={18} />
            No oversell path
          </div>
        </section>

        <SaleStatus status={status} loading={loadingStatus} error={statusError} />

        <section className="purchase-layout">
          <div className="panel purchase-panel">
            <label htmlFor="userId">User ID</label>
            <div className="purchase-row">
              <input
                id="userId"
                value={userId}
                maxLength={128}
                onChange={(event) => setUserId(event.target.value)}
                placeholder="user_123"
                autoComplete="off"
              />
              <BuyButton disabled={Boolean(disabledReason)} loading={submitting} onClick={handlePurchase} />
            </div>
            <p className="helper">{disabledReason ?? 'Ready to reserve against the live stock counter.'}</p>
          </div>

          <ResultPanel result={result} />
        </section>
      </main>
    </>
  );
}

function ResultPanel({ result }: { result: Result }) {
  if (!result) {
    return (
      <section className="panel result-panel idle" aria-live="polite">
        <AlertCircle size={20} aria-hidden="true" />
        <div>
          <strong>No attempt yet</strong>
          <span>Submit a user ID to reserve stock through the API.</span>
        </div>
      </section>
    );
  }

  if (result.code === 'RESERVED') {
    return (
      <section className="panel result-panel success" aria-live="polite">
        <CheckCircle2 size={20} aria-hidden="true" />
        <div>
          <strong>Reservation confirmed</strong>
          <span>
            {result.userId} reserved an item. Remaining stock: {result.remaining}.
          </span>
        </div>
      </section>
    );
  }

  return (
    <section className="panel result-panel rejected" aria-live="polite">
      <AlertCircle size={20} aria-hidden="true" />
      <div>
        <strong>{labelForCode(result.code)}</strong>
        <span>{result.message}</span>
      </div>
    </section>
  );
}

function labelForCode(code: PurchaseFailure['code']): string {
  switch (code) {
    case 'NOT_CONFIGURED':
      return 'Sale not configured';
    case 'NOT_STARTED':
      return 'Sale not started';
    case 'ENDED':
      return 'Sale ended';
    case 'ALREADY_PURCHASED':
      return 'Already purchased';
    case 'SOLD_OUT':
      return 'Sold out';
    case 'VALIDATION_ERROR':
      return 'Invalid user ID';
  }
}
