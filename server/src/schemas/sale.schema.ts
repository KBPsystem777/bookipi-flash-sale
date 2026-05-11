import { z } from 'zod';

/**
 * Request validation for the sale endpoints.
 *
 * userId is intentionally a string we accept from the client. In a real
 * production system this would be derived from an authenticated session
 * (signed JWT, cookie, etc.) rather than POST body input — that's the only
 * way to prevent a single attacker from "being" 10k different users. The
 * regex below at least keeps the value URL-safe and key-safe (it ends up in
 * Redis SET members and BullMQ job ids).
 */

export const purchaseBodySchema = z.object({
  userId: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .regex(/^[a-zA-Z0-9:_-]+$/, 'Use letters, numbers, colon, underscore, or dash')
});

export const userParamsSchema = z.object({
  userId: purchaseBodySchema.shape.userId
});

export type PurchaseBody = z.infer<typeof purchaseBodySchema>;
export type UserParams = z.infer<typeof userParamsSchema>;
