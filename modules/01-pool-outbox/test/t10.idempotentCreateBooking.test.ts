import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Pool } from 'pg';
import { createApp } from '../src/app';
import { createBookingIdempotent } from '../src/bookings/createBookingIdempotent';
import { IdempotencyConflictError } from '../src/errors';
import { cleanData, count, endPool, freshSchema, sampleInput, testPool } from './helpers';

let pool: Pool;
beforeAll(async () => {
  pool = testPool(10);
  await freshSchema(pool);
});
beforeEach(() => cleanData(pool));
afterAll(() => endPool(pool));

describe('T10 · Idempotency-Key на API — повтор клиента не создаёт вторую бронь', () => {
  test('тот же ключ + то же тело → та же бронь, replayed: true; в БД одна бронь и 2 задачи', async () => {
    const first = await createBookingIdempotent(pool, 'key-1', sampleInput());
    const second = await createBookingIdempotent(pool, 'key-1', sampleInput());

    expect(first).toEqual({ replayed: false, booking: { id: expect.any(Number), paymentStatus: 'pending' } });
    expect(second).toEqual({ replayed: true, booking: first.booking });
    expect(await count(pool, 'bookings')).toBe(1);
    expect(await count(pool, 'outbox_jobs')).toBe(2);
  });

  test('тот же ключ + другое тело → IdempotencyConflictError, новых броней нет', async () => {
    await createBookingIdempotent(pool, 'key-2', sampleInput());
    await expect(createBookingIdempotent(pool, 'key-2', sampleInput({ amountMinor: 1 }))).rejects.toBeInstanceOf(IdempotencyConflictError);
    expect(await count(pool, 'bookings')).toBe(1);
  });

  test('разные ключи → разные брони', async () => {
    const a = await createBookingIdempotent(pool, 'key-a', sampleInput());
    const b = await createBookingIdempotent(pool, 'key-b', sampleInput());
    expect(a.booking.id).not.toBe(b.booking.id);
    expect(await count(pool, 'bookings')).toBe(2);
  });

  test('гонка: 10 одновременных запросов с одним ключом → ровно одна бронь', async () => {
    const results = await Promise.all(Array.from({ length: 10 }, () => createBookingIdempotent(pool, 'key-race', sampleInput())));
    expect(new Set(results.map((r) => r.booking.id)).size).toBe(1);
    expect(results.filter((r) => !r.replayed)).toHaveLength(1);
    expect(await count(pool, 'bookings')).toBe(1);
    expect(await count(pool, 'outbox_jobs')).toBe(2);
  });

  test('если создание брони упало — ключ не «сгорает»: тот же ключ потом работает', async () => {
    await expect(createBookingIdempotent(pool, 'key-fail', sampleInput({ doctorId: 9999 }))).rejects.toThrow(/foreign key/);
    expect(await count(pool, 'idempotency_keys')).toBe(0);

    const ok = await createBookingIdempotent(pool, 'key-fail', sampleInput());
    expect(ok.replayed).toBe(false);
    expect(await count(pool, 'bookings')).toBe(1);
  });

  test('HTTP: POST /bookings c Idempotency-Key дважды → 202, затем 200 с тем же id', async () => {
    const server: Server = await new Promise((resolve) => {
      const s = createApp({ pool, providerUrl: 'http://127.0.0.1:9', flow: 'outbox' }).listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/bookings`;
      const send = () => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': 'http-1' }, body: JSON.stringify(sampleInput()) });
      const r1 = await send();
      const r2 = await send();
      expect([r1.status, r2.status]).toEqual([202, 200]);
      const [b1, b2] = (await Promise.all([r1.json(), r2.json()])) as { id: number }[];
      expect(b2!.id).toBe(b1!.id);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});
