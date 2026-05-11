import 'dotenv/config';
import { z } from 'zod';

/**
 * Environment configuration.
 *
 * Zod validates and coerces process.env once at startup so the rest of the
 * code can rely on a fully-typed AppConfig and never re-parse strings.
 * Every variable has a development-friendly default so the demo runs with
 * `pnpm dev` and no .env file at all.
 *
 *   SALE_INITIAL_STOCK            How many units exist for this sale.
 *   SALE_START_OFFSET_SECONDS     Offset from boot time when the sale opens.
 *                                 Negative values mean "already started", useful
 *                                 for the demo where you want to buy immediately.
 *   SALE_DURATION_SECONDS         How long the sale window stays open.
 */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default('0.0.0.0'),
  REDIS_URL: z.string().url().default('redis://localhost:6379'),
  DATABASE_URL: z.string().min(1).default('postgres://flash:flash@localhost:5432/flash_sale'),
  SALE_ID: z.string().min(1).default('flash1'),
  SALE_INITIAL_STOCK: z.coerce.number().int().nonnegative().default(1000),
  SALE_START_OFFSET_SECONDS: z.coerce.number().int().default(-60),
  SALE_DURATION_SECONDS: z.coerce.number().int().positive().default(3600)
});

export type AppConfig = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return envSchema.parse(env);
}
