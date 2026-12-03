import type { Pool } from 'pg';
import { claimJobs } from '../src/outbox/claimJobs';
import { cleanData, endPool, freshSchema, getJob, insertBookingRow, insertJob, insertJobs, sleep, testPool, UUID_RE } from './helpers';

let pool: Pool;
let bookingId: number;
beforeAll(async () => {
  pool = testPool(8);
  await freshSchema(pool);
});
beforeEach(async () => {
  await cleanData(pool);
  bookingId = await insertBookingRow(pool);
});
afterAll(() => endPool(pool));

const opts = (o: Partial<{ workerId: string; limit: number; leaseMs: number }> = {}) => ({ workerId: 'w1', limit: 10, leaseMs: 30_000, ...o });

describe('T6 · claimJobs — забрать задачи без драки', () => {
  test('берёт не больше limit, самые старые первыми; ставит processing, аренду, токен и attempts + 1', async () => {
    const ids = await insertJobs(pool, bookingId, 5);
    const before = Date.now();
    const jobs = await claimJobs(pool, opts({ limit: 3 }));

    expect(jobs.map((j) => j.id)).toEqual(ids.slice(0, 3));
    for (const job of jobs) {
      expect(job).toMatchObject({ status: 'processing', lockedBy: 'w1', attempts: 1, bookingId, kind: 'charge' });
      expect(job.leaseToken).toMatch(UUID_RE);
      expect(job.lockedUntil!.getTime()).toBeGreaterThan(before + 25_000);
    }
    expect(new Set(jobs.map((j) => j.leaseToken)).size).toBe(3);
    expect((await getJob(pool, ids[3]!)).status).toBe('pending');
  });

  test('не трогает задачи из будущего (backoff), done и dead', async () => {
    await insertJob(pool, { bookingId, availableInSec: 60 });
    await insertJob(pool, { bookingId, status: 'done' });
    await insertJob(pool, { bookingId, status: 'dead' });
    expect(await claimJobs(pool, opts())).toEqual([]);
  });

  test('аренда ещё жива → задачу не трогаем (её обрабатывает другой воркер)', async () => {
    await insertJob(pool, { bookingId, status: 'processing', lockedUntilInSec: 30, leaseToken: '11111111-1111-1111-1111-111111111111', attempts: 1 });
    expect(await claimJobs(pool, opts())).toEqual([]);
  });

  test('аренда истекла (воркер умер) → задачу забирают снова с НОВЫМ токеном', async () => {
    const oldToken = '22222222-2222-2222-2222-222222222222';
    const id = await insertJob(pool, { bookingId, status: 'processing', lockedUntilInSec: -5, leaseToken: oldToken, attempts: 1 });
    const [job] = await claimJobs(pool, opts({ workerId: 'w2' }));
    expect(job).toMatchObject({ id, status: 'processing', lockedBy: 'w2', attempts: 2 });
    expect(job!.leaseToken).not.toBe(oldToken);
  });

  test('SKIP LOCKED: не ждёт строки, которые прямо сейчас заблокированы другой транзакцией', async () => {
    const ids = await insertJobs(pool, bookingId, 6);
    const locker = await pool.connect();
    let claim: Promise<unknown> | undefined;
    try {
      await locker.query('BEGIN');
      await locker.query('SELECT id FROM outbox_jobs WHERE id = ANY($1) FOR UPDATE', [ids.slice(0, 3)]);

      claim = claimJobs(pool, opts({ limit: 3 }));
      const winner = await Promise.race([claim, sleep(2000).then(() => 'blocked' as const)]);
      expect(winner).not.toBe('blocked');
      expect((winner as { id: number }[]).map((j) => j.id)).toEqual(ids.slice(3));
    } finally {
      await locker.query('ROLLBACK');
      locker.release();
      await claim?.catch(() => undefined);
    }
  });

  test('5 воркеров параллельно: каждую из 60 задач получил ровно один', async () => {
    await insertJobs(pool, bookingId, 60);
    const seen: number[] = [];
    await Promise.all(
      Array.from({ length: 5 }, async (_, w) => {
        for (;;) {
          const jobs = await claimJobs(pool, opts({ workerId: `w${w}`, limit: 7 }));
          if (!jobs.length) return;
          seen.push(...jobs.map((j) => j.id));
        }
      }),
    );
    expect(seen).toHaveLength(60);
    expect(new Set(seen).size).toBe(60);
  });
});
