import type { Pool } from 'pg';
import { TodoError } from '../errors';

export interface StuckConnection {
  pid: number;
  state: string;
  /** How long the connection has been in this state. */
  seconds: number;
  /** Last query this connection ran. */
  query: string;
}

// TODO(T2): ask PostgreSQL which connections sit inside an open transaction doing nothing. Contract: TASKS.md → T2.
export async function findStuckConnections(pool: Pool, minSeconds: number): Promise<StuckConnection[]> {
  throw new TodoError('T2', 'findStuckConnections');
}
