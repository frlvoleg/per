import fs from 'node:fs';
import path from 'node:path';
import type { Pool } from 'pg';
import { assertIdentifier } from './pool';

const SCHEMA_SQL = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');

const SEED_DOCTORS = `
  INSERT INTO doctors (full_name, specialty)
  SELECT 'Dr. ' || (ARRAY['Nowak','Kowalski','Wiśniewska','Wójcik','Kamińska'])[1 + (i % 5)] || ' #' || i,
         (ARRAY['cardiology','dermatology','pediatrics','neurology'])[1 + (i % 4)]
  FROM generate_series(1, 20) AS i`;

/** Drops and recreates the module schema with seed data. */
export async function resetSchema(pool: Pool, schema: string): Promise<void> {
  const name = assertIdentifier(schema);
  const client = await pool.connect();
  try {
    await client.query(`DROP SCHEMA IF EXISTS ${name} CASCADE`);
    await client.query(`CREATE SCHEMA ${name}`);
    await client.query(`SET search_path TO ${name}`);
    await client.query(SCHEMA_SQL);
    await client.query(SEED_DOCTORS);
    await client.query('RESET search_path');
  } finally {
    client.release();
  }
}

/** Fast cleanup between tests: keeps doctors, wipes everything else. */
export async function truncateData(pool: Pool): Promise<void> {
  await pool.query('TRUNCATE outbox_jobs, idempotency_keys, bookings RESTART IDENTITY CASCADE');
}
