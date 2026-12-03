import type { Pool } from 'pg';
import { TodoError } from '../errors';
import type { OutboxJob, RetryOptions } from './types';

// TODO(T8): exponential backoff with full jitter. Contract: TASKS.md → T8.
export function computeBackoffMs(attempt: number, opts: { baseMs: number; capMs: number }, random: () => number = Math.random): number {
  throw new TodoError('T8', 'computeBackoffMs');
}

export type FailOutcome = 'retry' | 'dead' | 'lost_lease';

// TODO(T8): schedule a retry later or give up. Contract: TASKS.md → T8.
export async function failJob(pool: Pool, job: OutboxJob, error: unknown, opts: RetryOptions): Promise<FailOutcome> {
  throw new TodoError('T8', 'failJob');
}
