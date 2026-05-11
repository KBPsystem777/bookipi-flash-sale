/**
 * Domain error vocabulary for the sale.
 *
 * Each ReserveFailureCode is a string the Lua script can return and the route
 * layer can translate to a typed HTTP error. Keeping the list in one place
 * makes it easy to add a new rejection (e.g. RATE_LIMITED) and have TypeScript
 * fail the build everywhere that needs an update.
 */
export const reserveFailureCodes = ['NOT_CONFIGURED', 'NOT_STARTED', 'ENDED', 'ALREADY_PURCHASED', 'SOLD_OUT'] as const;

export type ReserveFailureCode = (typeof reserveFailureCodes)[number];
export type ReserveCode = 'RESERVED' | ReserveFailureCode;

/**
 * Single error type the service layer throws. Routes catch it and respond with
 * { code, message } at the matching HTTP status.
 */
export class AppError extends Error {
  constructor(
    public readonly code: ReserveFailureCode | 'VALIDATION_ERROR' | 'INTERNAL_ERROR',
    message: string,
    public readonly statusCode: number
  ) {
    super(message);
  }
}

/**
 * HTTP status mapping for each business rejection:
 *   NOT_CONFIGURED      → 503  (sale infrastructure isn't ready — service unavailable)
 *   NOT_STARTED / ENDED → 409  (request conflicts with the current sale state)
 *   ALREADY_PURCHASED   → 409  (one-per-user invariant)
 *   SOLD_OUT            → 409  (stock is gone — expected normal outcome)
 */
export function statusForReserveCode(code: ReserveFailureCode): number {
  switch (code) {
    case 'NOT_CONFIGURED':
      return 503;
    case 'NOT_STARTED':
    case 'ENDED':
      return 409;
    case 'ALREADY_PURCHASED':
      return 409;
    case 'SOLD_OUT':
      return 409;
  }
}
