import type { Pool, PoolClient } from 'pg';
import { withTransaction } from '../src/db/withTransaction';
import { cleanData, count, endPool, freshSchema, testPool } from './helpers';

let pool: Pool;
beforeAll(async () => {
  pool = testPool(3);
  await freshSchema(pool);
});
beforeEach(() => cleanData(pool));
afterAll(() => endPool(pool));

const INSERT_BOOKING = `INSERT INTO bookings (doctor_id, patient_name, patient_phone, starts_at, amount_minor, currency)
  VALUES (1, 'Anna', '+48500100200', '2026-12-10T09:00:00Z', 15000, 'PLN') RETURNING id`;

/** A fake pool: records every SQL statement and lets us break ROLLBACK on purpose. */
function fakePool(opts: { failOn?: string } = {}) {
  const calls: string[] = [];
  const releases: unknown[][] = [];
  const client = {
    query: async (sql: string) => {
      calls.push(sql.trim().split(/\s+/)[0]!.toUpperCase());
      if (opts.failOn && sql.toUpperCase().startsWith(opts.failOn)) throw new Error(`${opts.failOn} failed: connection lost`);
      return { rows: [], rowCount: 0 };
    },
    release: (...args: unknown[]) => {
      releases.push(args);
    },
  };
  const pool = { connect: async () => client } as unknown as Pool;
  return { pool, calls, releases };
}

describe('T4 · withTransaction — BEGIN / COMMIT / ROLLBACK без утечек', () => {
  test('успех: COMMIT, функция возвращает результат, данные видны снаружи', async () => {
    const id = await withTransaction(pool, async (client) => Number((await client.query<{ id: string }>(INSERT_BOOKING)).rows[0].id));
    expect(typeof id).toBe('number');
    expect(await count(pool, 'bookings')).toBe(1);
  });

  test('транзакция настоящая: до COMMIT другие соединения изменений не видят', async () => {
    await withTransaction(pool, async (client) => {
      await client.query(INSERT_BOOKING);
      expect(await count(pool, 'bookings')).toBe(0);
    });
    expect(await count(pool, 'bookings')).toBe(1);
  });

  test('ошибка: ROLLBACK и проброс ИСХОДНОЙ ошибки', async () => {
    const boom = new Error('boom');
    await expect(
      withTransaction(pool, async (client) => {
        await client.query(INSERT_BOOKING);
        throw boom;
      }),
    ).rejects.toBe(boom);
    expect(await count(pool, 'bookings')).toBe(0);
  });

  test('соединение всегда возвращается в пул — 10 раз подряд, успехи вперемешку с ошибками', async () => {
    let calls = 0;
    for (let i = 0; i < 10; i++) {
      const work = async (client: PoolClient) => {
        calls += 1;
        await client.query('SELECT 1');
        if (i % 2) throw new Error(`fail ${i}`);
      };
      await withTransaction(pool, work).catch(() => undefined);
    }
    expect(calls).toBe(10);
    expect(pool.totalCount).toBe(pool.idleCount);
  });

  test('порядок команд: BEGIN → работа → COMMIT, release ровно один раз', async () => {
    const fake = fakePool();
    await withTransaction(fake.pool, async (client) => {
      await client.query('SELECT 1');
    });
    expect(fake.calls).toEqual(['BEGIN', 'SELECT', 'COMMIT']);
    expect(fake.releases).toHaveLength(1);
  });

  test('если упал сам ROLLBACK — наружу всё равно летит исходная ошибка, а сломанное соединение выбрасывается: release(err)', async () => {
    const fake = fakePool({ failOn: 'ROLLBACK' });
    const original = new Error('original');
    await expect(
      withTransaction(fake.pool, async () => {
        throw original;
      }),
    ).rejects.toBe(original);
    expect(fake.calls).toEqual(['BEGIN', 'ROLLBACK']);
    expect(fake.releases).toHaveLength(1);
    expect(fake.releases[0]![0]).toBeTruthy();
  });
});
