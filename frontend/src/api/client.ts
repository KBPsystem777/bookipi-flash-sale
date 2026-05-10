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
  if (!response.ok) {
    throw body;
  }
  return body;
}

export function getSaleStatus(): Promise<SaleStatus> {
  return request<SaleStatus>('/api/sale/status');
}

export function getUserStatus(userId: string): Promise<UserStatus> {
  return request<UserStatus>(`/api/sale/me/${encodeURIComponent(userId)}`);
}

export function purchase(userId: string): Promise<PurchaseSuccess> {
  return request<PurchaseSuccess>('/api/sale/purchase', {
    method: 'POST',
    body: JSON.stringify({ userId })
  });
}
