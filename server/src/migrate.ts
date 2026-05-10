import { loadConfig } from './config.js';
import { PgDatabase } from './services/db.client.js';

const config = loadConfig();
const db = new PgDatabase(config.DATABASE_URL);

try {
  await db.migrate();
  console.log('migrations applied');
} finally {
  await db.close();
}
