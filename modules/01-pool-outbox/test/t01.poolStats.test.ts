import type { Pool, PoolClient } from 'pg';
import { getPoolStats } from '../src/db/poolStats';
import { endPool, testPool } from './helpers';

let pool: Pool;
beforeAll(() => {
  pool = testPool(3);
});
afterAll(() => endPool(pool));

describe('T1 · getPoolStats — счётчики пула', () => {
  test('свежий пул: соединений ещё нет, max = 3', () => {
    expect(getPoolStats(pool)).toEqual({ max: 3, total: 0, idle: 0, busy: 0, waiting: 0 });
  });

  test('занятые и свободные соединения', async () => {
    const a = await pool.connect();
    const b = await pool.connect();
    expect(getPoolStats(pool)).toEqual({ max: 3, total: 2, idle: 0, busy: 2, waiting: 0 });
    a.release();
    expect(getPoolStats(pool)).toEqual({ max: 3, total: 2, idle: 1, busy: 1, waiting: 0 });
    b.release();
    expect(getPoolStats(pool)).toEqual({ max: 3, total: 2, idle: 2, busy: 0, waiting: 0 });
  });

  test('пул исчерпан → появляется очередь ожидания', async () => {
    const taken: PoolClient[] = await Promise.all([pool.connect(), pool.connect(), pool.connect()]);
    const fourth = pool.connect();
    expect(getPoolStats(pool)).toEqual({ max: 3, total: 3, idle: 0, busy: 3, waiting: 1 });

    taken[0].release();
    const got = await fourth;
    expect(getPoolStats(pool).waiting).toBe(0);
    got.release();
    taken[1].release();
    taken[2].release();
  });
});
