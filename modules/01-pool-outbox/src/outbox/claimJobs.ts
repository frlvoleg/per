import type { Pool } from 'pg';
import { TodoError } from '../errors';
import type { OutboxJob } from './types';

export interface ClaimOptions {
  workerId: string;
  limit: number;
  leaseMs: number;
}

// TODO(T6): atomically take up to `limit` ready jobs so that two workers never get the same one. Contract: TASKS.md → T6.
export async function claimJobs(pool: Pool, opts: ClaimOptions): Promise<OutboxJob[]> {
  throw new TodoError('T6', 'claimJobs');
}
