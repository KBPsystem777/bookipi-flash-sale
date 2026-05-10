export const reserveFailureCodes = [
  'NOT_CONFIGURED',
  'NOT_STARTED',
  'ENDED',
  'ALREADY_PURCHASED',
  'SOLD_OUT'
] as const;

export type ReserveFailureCode = (typeof reserveFailureCodes)[number];
export type ReserveCode = 'RESERVED' | ReserveFailureCode;

export class AppError extends Error {
  constructor(
    public readonly code: ReserveFailureCode | 'VALIDATION_ERROR' | 'INTERNAL_ERROR',
    message: string,
    public readonly statusCode: number
  ) {
    super(message);
  }
}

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
