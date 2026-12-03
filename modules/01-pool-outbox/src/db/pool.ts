import { Pool } from 'pg';
import { DATABASE_URL } from '../config';

export interface CreatePoolOptions {
  /** Postgres schema to work in (search_path). */
  schema: string;
  /** Max simultaneous connections. */
  max?: number;
  /** How long a caller may wait in the queue for a free connection. */
  connectionTimeoutMillis?: number;
  /** Visible in pg_stat_activity.application_name. */
  applicationName?: string;
}

export function assertIdentifier(name: string): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`Unsafe SQL identifier: ${name}`);
  return name;
}

export function createPool({ schema, max = 10, connectionTimeoutMillis = 5000, applicationName = 'emp-m01' }: CreatePoolOptions): Pool {
  const pool = new Pool({
    connectionString: DATABASE_URL,
    max,
    connectionTimeoutMillis,
    application_name: applicationName,
    options: `-c search_path=${assertIdentifier(schema)}`,
  });
  // an idle connection may die (DB restart); without a listener Node would crash the process
  pool.on('error', (err) => console.error('[pool] idle client error:', err.message));
  return pool;
}
