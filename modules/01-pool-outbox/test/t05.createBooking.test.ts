import type { Pool } from 'pg';
import { createBooking, insertBookingWithJobs } from '../src/bookings/createBooking';
import { cleanData, count, endPool, freshSchema, sampleInput, testPool } from './helpers';

let pool: Pool;
beforeAll(async () => {
  pool = testPool(5);
  await freshSchema(pool);
});
beforeEach(() => cleanData(pool));
afterAll(() => endPool(pool));

describe('T5 · createBooking — короткая транзакция: бронь + outbox, никакой сети', () => {
  test('возвращает { id: number, paymentStatus: "pending" }', async () => {
    const booking = await createBooking(pool, sampleInput());
    expect(booking).toEqual({ id: expect.any(Number), paymentStatus: 'pending' });
  });

  test('в БД: бронь с данными из запроса и ровно 2 задачи outbox — charge и sms', async () => {
    const input = sampleInput({ amountMinor: 23000, patientPhone: '+48600700800' });
    const { id } = await createBooking(pool, input);

    const booking = await pool.query('SELECT doctor_id, patient_name, amount_minor, currency, payment_status FROM bookings WHERE id = $1', [id]);
    expect(booking.rows[0]).toEqual({ doctor_id: 1, patient_name: 'Anna Kowalska', amount_minor: 23000, currency: 'PLN', payment_status: 'pending' });

    const jobs = await pool.query('SELECT kind, booking_id::int AS booking_id, status, attempts, payload FROM outbox_jobs ORDER BY kind');
    expect(jobs.rows).toEqual([
      { kind: 'charge', booking_id: id, status: 'pending', attempts: 0, payload: { amount_minor: 23000, currency: 'PLN' } },
      { kind: 'sms', booking_id: id, status: 'pending', attempts: 0, payload: { to: '+48600700800', text: expect.any(String) } },
    ]);
    expect((jobs.rows[1].payload.text as string).length).toBeGreaterThan(0);
  });

  test('атомарность: если запись в outbox упала — брони тоже нет (всё или ничего)', async () => {
    await pool.query(`ALTER TABLE outbox_jobs ADD CONSTRAINT t05_break_sms CHECK (kind <> 'sms') NOT VALID`);
    try {
      await expect(createBooking(pool, sampleInput())).rejects.toThrow(/t05_break_sms/);
      expect(await count(pool, 'bookings')).toBe(0);
      expect(await count(pool, 'outbox_jobs')).toBe(0);
    } finally {
      await pool.query('ALTER TABLE outbox_jobs DROP CONSTRAINT t05_break_sms');
    }
  });

  test('insertBookingWithJobs работает внутри ЧУЖОЙ транзакции и сам ничего не коммитит', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const booking = await insertBookingWithJobs(client, sampleInput());
      expect(booking.id).toEqual(expect.any(Number));
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
    expect(await count(pool, 'bookings')).toBe(0);
  });

  test('50 броней через пул из 2 соединений: всё создано, соединения не утекли', async () => {
    const small = testPool(2);
    try {
      await Promise.all(Array.from({ length: 50 }, (_, i) => createBooking(small, sampleInput({ patientName: `Patient ${i}` }))));
      expect(small.totalCount).toBe(small.idleCount);
    } finally {
      await endPool(small);
    }
    expect(await count(pool, 'bookings')).toBe(50);
    expect(await count(pool, 'outbox_jobs')).toBe(100);
  });
});
