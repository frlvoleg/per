import type { Pool } from 'pg';
import { TodoError } from '../errors';

export interface PoolStats {
  /** Pool size limit (the `max` setting). */
  max: number;
  /** Connections open right now: busy + idle. */
  total: number;
  /** Open but free, waiting for someone to borrow them. */
  idle: number;
  /** Borrowed and not returned yet. */
  busy: number;
  /** Callers standing in the queue for a connection. */
  waiting: number;
}

// TODO(T1): return the pool counters. Contract: TASKS.md → T1.
export function getPoolStats(pool: Pool): PoolStats {
  throw new TodoError('T1', 'getPoolStats');
}
