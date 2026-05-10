import { z } from 'zod';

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
