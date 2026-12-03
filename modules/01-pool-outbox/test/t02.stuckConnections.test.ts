import type { Pool, PoolClient } from 'pg';
import { findStuckConnections } from '../src/db/stuckConnections';
import { endPool, sleep, testPool } from './helpers';

let pool: Pool;
beforeAll(() => {
  pool = testPool(5);
});
afterAll(() => endPool(pool));

async function pidOf(client: PoolClient): Promise<number> {
  const { rows } = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
  return rows[0].pid;
}

describe('T2 · findStuckConnections — кто держит соединение и ничего не делает', () => {
  test('находит соединение, которое висит в открытой транзакции', async () => {
    const stuck = await pool.connect();
    try {
      const pid = await pidOf(stuck);
      await stuck.query('BEGIN');
      await stuck.query("SELECT 'waiting for provider' AS note");
      await sleep(1200);

      const found = await findStuckConnections(pool, 1);
      const me = found.find((c) => c.pid === pid);
      expect(me).toBeDefined();
      expect(me!.state).toBe('idle in transaction');
      expect(typeof me!.seconds).toBe('number');
      expect(me!.seconds).toBeGreaterThanOrEqual(1);
      expect(me!.query).toContain('waiting for provider');
    } finally {
      await stuck.query('ROLLBACK');
      stuck.release();
    }
  });

  test('не показывает обычные простаивающие соединения и слишком свежие транзакции', async () => {
    const idle = await pool.connect();
    const fresh = await pool.connect();
    try {
      const idlePid = await pidOf(idle);
      const freshPid = await pidOf(fresh);
      await fresh.query('BEGIN');
      await sleep(300);

      const pids = (await findStuckConnections(pool, 1)).map((c) => c.pid);
      expect(pids).not.toContain(idlePid);
      expect(pids).not.toContain(freshPid);
    } finally {
      await fresh.query('ROLLBACK');
      idle.release();
      fresh.release();
    }
  });

  test('сортирует: дольше всех висящее — первым', async () => {
    const older = await pool.connect();
    const newer = await pool.connect();
    try {
      const olderPid = await pidOf(older);
      const newerPid = await pidOf(newer);
      await older.query('BEGIN');
      await sleep(700);
      await newer.query('BEGIN');
      await newer.query('SELECT 1');
      await sleep(700);

      const pids = (await findStuckConnections(pool, 0.5)).map((c) => c.pid).filter((p) => p === olderPid || p === newerPid);
      expect(pids).toEqual([olderPid, newerPid]);
    } finally {
      await older.query('ROLLBACK');
      await newer.query('ROLLBACK');
      older.release();
      newer.release();
    }
  });

  test('после COMMIT соединение больше не считается зависшим', async () => {
    const client = await pool.connect();
    try {
      const pid = await pidOf(client);
      await client.query('BEGIN');
      await sleep(1100);
      await client.query('COMMIT');
      const pids = (await findStuckConnections(pool, 1)).map((c) => c.pid);
      expect(pids).not.toContain(pid);
    } finally {
      client.release();
    }
  });
});
