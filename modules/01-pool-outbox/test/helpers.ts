// Given test helpers. They use plain SQL on purpose, so later steps do not depend on earlier ones.
import type { Pool } from 'pg';
import type { BookingInput } from '../src/bookings/types';
import { resetSchema, truncateData } from '../src/db/migrate';
import { createPool } from '../src/db/pool';
import { mapJobRow, type JobKind, type OutboxJob, type OutboxJobRow } from '../src/outbox/types';

export const TEST_SCHEMA = 'm01_test';

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function testPool(max = 5): Pool {
  return createPool({ schema: TEST_SCHEMA, max, connectionTimeoutMillis: 5000, applicationName: 'emp-m01-test' });
}

/** Unfinished learner code may leak connections; that must not hang the whole test run. */
export async function endPool(pool: Pool): Promise<void> {
  await Promise.race([pool.end().catch(() => undefined), sleep(1000)]);
}

export const freshSchema = (pool: Pool) => resetSchema(pool, TEST_SCHEMA);
export const cleanData = (pool: Pool) => truncateData(pool);

export function sampleInput(overrides: Partial<BookingInput> = {}): BookingInput {
  return {
    doctorId: 1,
    patientName: 'Anna Kowalska',
    patientPhone: '+48500100200',
    startsAt: '2026-12-10T09:00:00.000Z',
    amountMinor: 15000,
    currency: 'PLN',
    ...overrides,
  };
}

export async function insertBookingRow(pool: Pool, input: BookingInput = sampleInput()): Promise<number> {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO bookings (doctor_id, patient_name, patient_phone, starts_at, amount_minor, currency)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [input.doctorId, input.patientName, input.patientPhone, input.startsAt, input.amountMinor, input.currency],
  );
  return Number(rows[0].id);
}

export interface JobSeed {
  bookingId: number;
  kind?: JobKind;
  payload?: Record<string, unknown>;
  status?: 'pending' | 'processing' | 'done' | 'dead';
  /** seconds relative to now(); negative = in the past */
  availableInSec?: number;
  lockedUntilInSec?: number | null;
  leaseToken?: string | null;
  attempts?: number;
}

export async function insertJob(pool: Pool, seed: JobSeed): Promise<number> {
  const kind = seed.kind ?? 'charge';
  const payload = seed.payload ?? (kind === 'charge' ? { amount_minor: 15000, currency: 'PLN' } : { to: '+48500100200', text: 'Visit booked' });
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO outbox_jobs (kind, booking_id, payload, status, attempts, available_at, locked_until, lease_token, locked_by)
     VALUES ($1, $2, $3, $4, $5,
             now() + make_interval(secs => $6::float8),
             CASE WHEN $7::float8 IS NULL THEN NULL ELSE now() + make_interval(secs => $7::float8) END,
             $8::uuid,
             CASE WHEN $4 = 'processing' THEN 'someone-else' END)
     RETURNING id`,
    [kind, seed.bookingId, payload, seed.status ?? 'pending', seed.attempts ?? 0, seed.availableInSec ?? -1, seed.lockedUntilInSec ?? null, seed.leaseToken ?? null],
  );
  return Number(rows[0].id);
}

export async function insertJobs(pool: Pool, bookingId: number, count: number): Promise<number[]> {
  const ids: number[] = [];
  for (let i = 0; i < count; i++) ids.push(await insertJob(pool, { bookingId }));
  return ids;
}

export async function getJob(pool: Pool, id: number): Promise<OutboxJob> {
  const { rows } = await pool.query<OutboxJobRow>('SELECT * FROM outbox_jobs WHERE id = $1', [id]);
  return mapJobRow(rows[0]);
}

export async function count(pool: Pool, table: 'bookings' | 'outbox_jobs' | 'idempotency_keys'): Promise<number> {
  const { rows } = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`);
  return rows[0].n;
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
