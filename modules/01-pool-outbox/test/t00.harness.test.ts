// T0 · Harness: checks the environment and proves the legacy bug exists. Must be green from day one.
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { startFakeProvider, type FakeProvider } from '@emp/fake-providers';
import type { Pool } from 'pg';
import { createApp } from '../src/app';
import { legacyCreateBooking } from '../src/bookings/legacyCreateBooking';
import { cleanData, count, endPool, freshSchema, sampleInput, sleep, testPool } from './helpers';

let pool: Pool;
let provider: FakeProvider;

beforeAll(async () => {
  pool = testPool(2);
  await freshSchema(pool);
  provider = await startFakeProvider();
});
beforeEach(async () => {
  provider.reset();
  await cleanData(pool);
});
afterAll(async () => {
  await provider.close();
  await endPool(pool);
});

describe('T0 · харнесс: окружение живо и баг воспроизводится', () => {
  test('legacy-бронь держит соединение, пока ждёт провайдера → чужой запрос стоит в очереди', async () => {
    provider.setFaults({ latencyMs: 800 });
    const inFlight = [legacyCreateBooking(pool, provider.url, sampleInput()), legacyCreateBooking(pool, provider.url, sampleInput())];
    await sleep(200);
    expect(pool.totalCount - pool.idleCount).toBe(2);

    const started = Date.now();
    await pool.query('SELECT 1');
    expect(Date.now() - started).toBeGreaterThan(400);
    await Promise.all(inFlight);
  });

  test('legacy-ретраи без ключа: ответы теряются → деньги списаны трижды, а брони нет', async () => {
    provider.setFaults({ ackLossEvery: 1 });
    await expect(legacyCreateBooking(pool, provider.url, sampleInput())).rejects.toThrow(/504/);
    expect(provider.stats().charges).toBe(3);
    expect(await count(pool, 'bookings')).toBe(0);
  });

  test('приложение поднимается и отдаёт /doctors', async () => {
    const server: Server = await new Promise((resolve) => {
      const s = createApp({ pool, providerUrl: provider.url, flow: 'legacy' }).listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/doctors`);
      expect(res.status).toBe(200);
      expect(await res.json()).toHaveLength(20);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});
