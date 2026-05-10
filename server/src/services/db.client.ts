import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Pool } = pg;

export interface Database {
  migrate(): Promise<void>;
  insertOrder(input: { userId: string; saleId: string; reservedAt: Date; status: string }): Promise<void>;
  getOrderCount(saleId: string): Promise<number>;
  close(): Promise<void>;
}

export class PgDatabase implements Database {
  private readonly pool: pg.Pool;

  constructor(databaseUrl: string) {
    this.pool = new Pool({ connectionString: databaseUrl });
  }

  async migrate(): Promise<void> {
    const currentDir = dirname(fileURLToPath(import.meta.url));
    const sql = await readFile(join(currentDir, '..', '..', 'migrations', '001_init.sql'), 'utf8');
    await this.pool.query(sql);
  }

  async insertOrder(input: { userId: string; saleId: string; reservedAt: Date; status: string }): Promise<void> {
    await this.pool.query(
      `
      insert into orders (user_id, sale_id, reserved_at, status)
      values ($1, $2, $3, $4)
      on conflict (user_id, sale_id) do nothing
      `,
      [input.userId, input.saleId, input.reservedAt, input.status]
    );
  }

  async getOrderCount(saleId: string): Promise<number> {
    const result = await this.pool.query<{ count: string }>('select count(*) from orders where sale_id = $1', [saleId]);
    return Number(result.rows[0]?.count ?? 0);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
