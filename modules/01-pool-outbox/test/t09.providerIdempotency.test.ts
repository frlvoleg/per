import { startFakeProvider, type FakeProvider } from '@emp/fake-providers';
import type { Pool } from 'pg';
import { providerReference } from '../src/bookings/types';
import { createHandlers } from '../src/outbox/handlers';
import { runWorkerOnce, type WorkerDeps } from '../src/outbox/worker';
import { cleanData, endPool, freshSchema, insertBookingRow, insertJob, sleep, testPool } from './helpers';

let pool: Pool;
let provider: FakeProvider;
let deps: WorkerDeps;

beforeAll(async () => {
  pool = testPool(5);
  await freshSchema(pool);
  provider = await startFakeProvider();
  deps = {
    workerId: 'w-t9',
    handlers: createHandlers({ pool, providerUrl: provider.url, timeoutMs: 500 }),
    limit: 10,
    leaseMs: 30_000,
    retry: { maxAttempts: 10, baseMs: 1, capMs: 5 },
  };
});
beforeEach(async () => {
  provider.reset();
  await cleanData(pool);
});
afterAll(async () => {
  await provider.close();
  await endPool(pool);
});

async function drain() {
  for (let i = 0; i < 30; i++) {
    await runWorkerOnce(pool, deps);
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM outbox_jobs WHERE status <> 'done'`);
    if (rows[0].n === 0) return;
    await sleep(10);
  }
  throw new Error('outbox did not drain: are T6–T8 green?');
}

const charges = (bookingId: number) => provider.stats().chargesByReference[providerReference(bookingId)] ?? 0;

describe('T9 · ключ идемпотентности у провайдера — повтор не списывает дважды', () => {
  test('ответ потерян ПОСЛЕ списания → воркер повторяет → списание ровно одно, бронь оплачена', async () => {
    const bookingId = await insertBookingRow(pool);
    await insertJob(pool, { bookingId, kind: 'charge' });
    provider.setFaults({ dropReplyNext: 1 });

    await drain();
    expect(charges(bookingId)).toBe(1);
    const { rows } = await pool.query('SELECT payment_status FROM bookings WHERE id = $1', [bookingId]);
    expect(rows[0].payment_status).toBe('paid');
  });

  test('провайдер ответил позже нашего таймаута → повтор → всё равно одно списание', async () => {
    const bookingId = await insertBookingRow(pool);
    await insertJob(pool, { bookingId, kind: 'charge' });
    provider.setFaults({ latencyMs: 800 });
    await runWorkerOnce(pool, deps);
    provider.setFaults({ latencyMs: 0 });

    await drain();
    expect(charges(bookingId)).toBe(1);
  });

  test('в очереди оказалось ДВЕ задачи charge на одну бронь → одно списание', async () => {
    const bookingId = await insertBookingRow(pool);
    await insertJob(pool, { bookingId, kind: 'charge' });
    await insertJob(pool, { bookingId, kind: 'charge' });

    await drain();
    expect(charges(bookingId)).toBe(1);
  });

  test('SMS тоже не дублируется при потерянном ответе', async () => {
    const bookingId = await insertBookingRow(pool);
    await insertJob(pool, { bookingId, kind: 'sms' });
    provider.setFaults({ dropReplyNext: 1 });

    await drain();
    expect(provider.stats().messagesByReference[providerReference(bookingId)]).toBe(1);
  });

  test('разные брони → разные списания (ключ не «один на всех»)', async () => {
    const a = await insertBookingRow(pool);
    const b = await insertBookingRow(pool);
    await insertJob(pool, { bookingId: a, kind: 'charge' });
    await insertJob(pool, { bookingId: b, kind: 'charge' });

    await drain();
    expect([charges(a), charges(b)]).toEqual([1, 1]);
  });
});
