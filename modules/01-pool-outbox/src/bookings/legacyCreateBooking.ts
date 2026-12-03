import type { Pool } from 'pg';
import { ProviderError } from '../errors';
import { providerReference, type BookingInput, type CreatedBooking } from './types';

/*
 * THE BUG MUSEUM (STAR 1). This is how the code looked "before". Do not fix this file:
 * `npm run repro` uses it to show the incident. Your new flow lives in createBooking.ts.
 */
export async function legacyCreateBooking(pool: Pool, providerUrl: string, input: BookingInput): Promise<CreatedBooking> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO bookings (doctor_id, patient_name, patient_phone, starts_at, amount_minor, currency)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [input.doctorId, input.patientName, input.patientPhone, input.startsAt, input.amountMinor, input.currency],
    );
    const id = Number(rows[0].id);
    const reference = providerReference(id);

    // SIN #1: network calls while the transaction is open — the connection is busy the whole time the provider "thinks".
    // SIN #2: no timeout — we wait as long as the provider wants.
    // SIN #3: synchronous retries without an idempotency key — every retry may charge the patient again.
    await postWithRetries(`${providerUrl}/v1/charges`, { amount_minor: input.amountMinor, currency: input.currency, reference });
    await postWithRetries(`${providerUrl}/v1/messages`, { to: input.patientPhone, text: `Visit booked: ${input.startsAt}`, reference });

    await client.query(`UPDATE bookings SET payment_status = 'paid' WHERE id = $1`, [id]);
    await client.query('COMMIT');
    return { id, paymentStatus: 'paid' };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

async function postWithRetries(url: string, body: object, attempts = 3): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const text = await res.text();
    if (res.ok) return;
    if (attempt >= attempts || res.status < 500) throw new ProviderError(res.status, text);
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
}
