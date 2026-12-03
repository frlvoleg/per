import type { Pool } from 'pg';
import { claimJobs } from '../src/outbox/claimJobs';
import type { JobHandlers, OutboxJob } from '../src/outbox/types';
import { completeJob, runWorkerOnce, type WorkerDeps } from '../src/outbox/worker';
import { cleanData, endPool, freshSchema, getJob, insertBookingRow, insertJob, insertJobs, sleep, testPool } from './helpers';

let pool: Pool;
let bookingId: number;
beforeAll(async () => {
  pool = testPool(5);
  await freshSchema(pool);
});
beforeEach(async () => {
  await cleanData(pool);
  bookingId = await insertBookingRow(pool);
});
afterAll(() => endPool(pool));

function recordingHandlers(onRun: (job: OutboxJob) => Promise<void> = async () => undefined) {
  const handled: number[] = [];
  const handlers: JobHandlers = {
    charge: async (job) => {
      handled.push(job.id);
      await onRun(job);
    },
    sms: async (job) => {
      handled.push(job.id);
      await onRun(job);
    },
  };
  return { handlers, handled };
}

const deps = (handlers: JobHandlers, o: Partial<WorkerDeps> = {}): WorkerDeps => ({
  workerId: 'w-test',
  handlers,
  limit: 10,
  leaseMs: 30_000,
  retry: { maxAttempts: 3, baseMs: 10, capMs: 100 },
  ...o,
});

describe('T7 · completeJob + runWorkerOnce — сеть вне транзакции, done только у владельца аренды', () => {
  test('completeJob: done только при совпадении токена аренды, повторно — false', async () => {
    await insertJob(pool, { bookingId });
    const [job] = await claimJobs(pool, { workerId: 'w1', limit: 1, leaseMs: 30_000 });

    expect(await completeJob(pool, { ...job!, leaseToken: '00000000-0000-0000-0000-000000000000' })).toBe(false);
    expect((await getJob(pool, job!.id)).status).toBe('processing');

    expect(await completeJob(pool, job!)).toBe(true);
    const row = await pool.query('SELECT status, done_at FROM outbox_jobs WHERE id = $1', [job!.id]);
    expect(row.rows[0].status).toBe('done');
    expect(row.rows[0].done_at).toBeInstanceOf(Date);

    expect(await completeJob(pool, job!)).toBe(false);
  });

  test('runWorkerOnce: обработчик вызывается для каждой забранной задачи своего типа, все → done', async () => {
    await insertJob(pool, { bookingId, kind: 'charge' });
    await insertJob(pool, { bookingId, kind: 'sms' });
    await insertJob(pool, { bookingId, kind: 'charge' });
    const { handlers, handled } = recordingHandlers();

    const summary = await runWorkerOnce(pool, deps(handlers));
    expect(summary).toEqual({ claimed: 3, done: 3, retried: 0, dead: 0, lostLease: 0 });
    expect(handled.sort()).toEqual([1, 2, 3]);
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM outbox_jobs WHERE status = 'done'`);
    expect(rows[0].n).toBe(3);
  });

  test('пустая очередь: claimed 0, обработчики не вызываются', async () => {
    const { handlers, handled } = recordingHandlers();
    expect(await runWorkerOnce(pool, deps(handlers))).toEqual({ claimed: 0, done: 0, retried: 0, dead: 0, lostLease: 0 });
    expect(handled).toEqual([]);
  });

  test('пока обработчик ждёт сеть, соединение НЕ занято: пул из 2 свободен для других запросов', async () => {
    const small = testPool(2);
    try {
      await insertJobs(pool, bookingId, 6);
      const { handlers } = recordingHandlers(() => sleep(500));
      const run = runWorkerOnce(small, deps(handlers, { limit: 6 }));
      await sleep(150);

      const started = Date.now();
      await small.query('SELECT 1');
      expect(Date.now() - started).toBeLessThan(200);
      expect((await run).done).toBe(6);
    } finally {
      await endPool(small);
    }
  });

  test('аренду перехватили, пока шла обработка → не помечаем done, считаем lostLease', async () => {
    const id = await insertJob(pool, { bookingId });
    const { handlers } = recordingHandlers(async (job) => {
      await pool.query('UPDATE outbox_jobs SET lease_token = gen_random_uuid() WHERE id = $1', [job.id]);
    });

    const summary = await runWorkerOnce(pool, deps(handlers));
    expect(summary).toEqual({ claimed: 1, done: 0, retried: 0, dead: 0, lostLease: 1 });
    expect((await getJob(pool, id)).status).toBe('processing');
  });
});
