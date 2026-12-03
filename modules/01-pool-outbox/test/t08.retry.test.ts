import type { Pool } from 'pg';
import { claimJobs } from '../src/outbox/claimJobs';
import { computeBackoffMs, failJob } from '../src/outbox/retry';
import type { JobHandlers } from '../src/outbox/types';
import { runWorkerOnce } from '../src/outbox/worker';
import { cleanData, endPool, freshSchema, getJob, insertBookingRow, insertJob, sleep, testPool } from './helpers';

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

const ALMOST_ONE = 0.999999;

async function claimOne() {
  await insertJob(pool, { bookingId });
  const [job] = await claimJobs(pool, { workerId: 'w1', limit: 1, leaseMs: 30_000 });
  return job!;
}

describe('T8 · computeBackoffMs — экспонента + full jitter', () => {
  const opts = { baseMs: 100, capMs: 10_000 };

  test('random = 0 → 0 мс (full jitter допускает мгновенный повтор)', () => {
    expect(computeBackoffMs(1, opts, () => 0)).toBe(0);
    expect(computeBackoffMs(5, opts, () => 0)).toBe(0);
  });

  test('потолок растёт вдвое с каждой попыткой: ~100 → ~200 → ~400 → ~800', () => {
    const ceiling = (attempt: number) => computeBackoffMs(attempt, opts, () => ALMOST_ONE);
    expect(ceiling(1)).toBeGreaterThanOrEqual(99);
    expect(ceiling(1)).toBeLessThanOrEqual(100);
    expect(ceiling(2)).toBeGreaterThanOrEqual(199);
    expect(ceiling(2)).toBeLessThanOrEqual(200);
    expect(ceiling(3)).toBeGreaterThanOrEqual(399);
    expect(ceiling(4)).toBeGreaterThanOrEqual(799);
    expect(ceiling(4)).toBeLessThanOrEqual(800);
  });

  test('никогда не больше capMs — даже на 100-й и 2000-й попытке', () => {
    for (const attempt of [20, 100, 2000]) {
      const v = computeBackoffMs(attempt, { baseMs: 100, capMs: 5000 }, () => ALMOST_ONE);
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBeLessThanOrEqual(5000);
      expect(v).toBeGreaterThan(4900);
    }
  });

  test('jitter размазывает повторы: разные random → разные задержки, всегда целые мс', () => {
    const values = [0.1, 0.5, 0.9].map((r) => computeBackoffMs(3, opts, () => r));
    expect(values).toEqual([40, 200, 360]);
    values.forEach((v) => expect(Number.isInteger(v)).toBe(true));
  });
});

describe('T8 · failJob — повторить позже или сдаться', () => {
  test('попытки ещё есть → pending, available_at сдвинут на backoff, ошибка записана, аренда снята', async () => {
    const job = await claimOne();
    const outcome = await failJob(pool, job, new Error('provider replied 504'), { maxAttempts: 5, baseMs: 1000, capMs: 10_000, random: () => 0.5 });
    expect(outcome).toBe('retry');

    const { rows } = await pool.query(
      `SELECT status, attempts, last_error, lease_token, locked_until,
              (EXTRACT(EPOCH FROM available_at - now()) * 1000)::float8 AS delay_ms
       FROM outbox_jobs WHERE id = $1`,
      [job.id],
    );
    const row = rows[0];
    expect(row).toMatchObject({ status: 'pending', attempts: 1, lease_token: null, locked_until: null });
    expect(row.last_error).toContain('provider replied 504');
    expect(row.delay_ms).toBeGreaterThan(300);
    expect(row.delay_ms).toBeLessThanOrEqual(500);
  });

  test('попытки кончились → dead (больше не берём), ошибка записана', async () => {
    const job = await claimOne();
    const outcome = await failJob(pool, job, new Error('still down'), { maxAttempts: 1, baseMs: 10, capMs: 100 });
    expect(outcome).toBe('dead');
    const row = await getJob(pool, job.id);
    expect(row.status).toBe('dead');
    expect(row.lastError).toContain('still down');
  });

  test('чужой токен аренды → lost_lease, строка не меняется', async () => {
    const job = await claimOne();
    const outcome = await failJob(pool, { ...job, leaseToken: '00000000-0000-0000-0000-000000000000' }, new Error('x'), { maxAttempts: 5, baseMs: 10, capMs: 100 });
    expect(outcome).toBe('lost_lease');
    expect((await getJob(pool, job.id)).status).toBe('processing');
  });

  test('связка с воркером: падающий обработчик → retry → ещё раз → dead', async () => {
    const id = await insertJob(pool, { bookingId });
    const failing = async () => {
      throw new Error('provider replied 503');
    };
    const handlers: JobHandlers = { charge: failing, sms: failing };
    const deps = { workerId: 'w1', handlers, limit: 5, leaseMs: 30_000, retry: { maxAttempts: 2, baseMs: 1, capMs: 1 } };

    expect(await runWorkerOnce(pool, deps)).toEqual({ claimed: 1, done: 0, retried: 1, dead: 0, lostLease: 0 });
    expect(await getJob(pool, id)).toMatchObject({ status: 'pending', attempts: 1 });

    await sleep(20);
    expect(await runWorkerOnce(pool, deps)).toEqual({ claimed: 1, done: 0, retried: 0, dead: 1, lostLease: 0 });
    expect(await getJob(pool, id)).toMatchObject({ status: 'dead', attempts: 2 });
  });
});
