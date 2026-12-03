import type { Pool } from 'pg';
import { TodoError } from '../errors';
import type { JobHandlers, OutboxJob, RetryOptions } from './types';

export interface WorkerDeps {
  workerId: string;
  handlers: JobHandlers;
  limit: number;
  leaseMs: number;
  retry: RetryOptions;
}

export interface RunSummary {
  claimed: number;
  done: number;
  retried: number;
  dead: number;
  lostLease: number;
}

// TODO(T7): mark the job done — but only if we still own its lease. Contract: TASKS.md → T7.
export async function completeJob(pool: Pool, job: OutboxJob): Promise<boolean> {
  throw new TodoError('T7', 'completeJob');
}

// TODO(T7): claim → run handlers outside any transaction → complete or fail. Contract: TASKS.md → T7.
export async function runWorkerOnce(pool: Pool, deps: WorkerDeps): Promise<RunSummary> {
  throw new TodoError('T7', 'runWorkerOnce');
}

// ---------------------------------------------------------------------------
// Given: the background loop that calls your runWorkerOnce again and again.
// ---------------------------------------------------------------------------

export interface StartWorkersOptions extends Omit<WorkerDeps, 'workerId'> {
  /** Parallel loops; each has its own workerId (that is where SKIP LOCKED matters). */
  count: number;
  /** Pause when the queue is empty. */
  idleMs: number;
  onError?: (err: unknown) => void;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function startWorkers(pool: Pool, opts: StartWorkersOptions): { stop(): Promise<void> } {
  let running = true;

  async function loop(workerId: string) {
    while (running) {
      let claimed = 0;
      try {
        const summary = await runWorkerOnce(pool, { workerId, handlers: opts.handlers, limit: opts.limit, leaseMs: opts.leaseMs, retry: opts.retry });
        claimed = summary.claimed;
      } catch (err) {
        opts.onError?.(err);
      }
      if (claimed === 0) await sleep(opts.idleMs);
    }
  }

  const loops = Array.from({ length: opts.count }, (_, i) => loop(`worker-${process.pid}-${i + 1}`));
  return {
    stop: async () => {
      running = false;
      await Promise.all(loops);
    },
  };
}
