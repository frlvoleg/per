import type { Pool, PoolClient } from 'pg';
import { TodoError } from '../errors';

// TODO(T4): run `work` inside one transaction on one connection. Contract: TASKS.md → T4.
export async function withTransaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  throw new TodoError('T4', 'withTransaction');
}
