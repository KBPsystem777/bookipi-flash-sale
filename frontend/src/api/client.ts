/**
 * Typed HTTP client for the flash-sale API.
 *
 * Vite dev server proxies /api/* to http://localhost:3000 (see vite.config.ts),
 * so the same relative paths work in dev and (with a reverse proxy) in prod.
 *
 * Convention: on any non-2xx response, the parsed JSON body is thrown.
 * That gives the caller a typed PurchaseFailure object instead of an opaque
 * Error, which is how the UI knows whether to render "sold out" vs
 * "already purchased" vs a generic failure.
 */

export interface SaleStatus {
  saleId: string;
  stock: number;
  purchasedCount: number;
  startTime: number | null;
  endTime: number | null;
  now: number;
  active: boolean;
}

export interface UserStatus {
  saleId: string;
  userId: string;
  purchased: boolean;
}

export interface PurchaseSuccess {
  code: 'RESERVED';
  saleId: string;
  userId: string;
  remaining: number;
  reservedAt: string;
}

export interface PurchaseFailure {
  code: 'NOT_CONFIGURED' | 'NOT_STARTED' | 'ENDED' | 'ALREADY_PURCHASED' | 'SOLD_OUT' | 'VALIDATION_ERROR';
  message: string;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...init?.headers },
    ...init
  });
  const body = (await response.json()) as T;
  // Throwing the parsed body (not an Error) preserves the typed failure
  // shape so the UI can switch on `error.code` directly.
  if (!response.ok) {
    throw body;
  }
  return body;
}

/** GET /api/sale/status — current stock, sale window, active flag. */
export function getSaleStatus(): Promise<SaleStatus> {
  return request<SaleStatus>('/api/sale/status');
}

/** GET /api/sale/me/:userId — whether this user has already purchased. */
export function getUserStatus(userId: string): Promise<UserStatus> {
  return request<UserStatus>(`/api/sale/me/${encodeURIComponent(userId)}`);
}

/** POST /api/sale/purchase — atomic reservation; resolves on success, throws PurchaseFailure on 4xx/503. */
export function purchase(userId: string): Promise<PurchaseSuccess> {
  return request<PurchaseSuccess>('/api/sale/purchase', {
    method: 'POST',
    body: JSON.stringify({ userId })
  });
}
