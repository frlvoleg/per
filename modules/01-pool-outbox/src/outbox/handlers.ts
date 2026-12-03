import type { Pool } from 'pg';
import { providerReference } from '../bookings/types';
import { ProviderError } from '../errors';
import { fetchWithTimeout } from '../http/fetchWithTimeout';
import type { JobHandlers, OutboxJob } from './types';

export interface HandlerDeps {
  pool: Pool;
  providerUrl: string;
  timeoutMs: number;
}

/** Given: what each job kind does in the outside world. Called by your runWorkerOnce. */
export function createHandlers({ pool, providerUrl, timeoutMs }: HandlerDeps): JobHandlers {
  return {
    async charge(job: OutboxJob) {
      const body = { amount_minor: job.payload.amount_minor, currency: job.payload.currency, reference: providerReference(job.bookingId) };
      // TODO(T9): a retry of this call must not charge the patient twice. Contract: TASKS.md → T9.
      const headers: Record<string, string> = {};
      await postJson(`${providerUrl}/v1/charges`, body, headers, timeoutMs);
      await pool.query(`UPDATE bookings SET payment_status = 'paid' WHERE id = $1`, [job.bookingId]);
    },

    async sms(job: OutboxJob) {
      const body = { to: job.payload.to, text: job.payload.text, reference: providerReference(job.bookingId) };
      // TODO(T9): same rule for SMS — one booking, one confirmation message.
      const headers: Record<string, string> = {};
      await postJson(`${providerUrl}/v1/messages`, body, headers, timeoutMs);
    },
  };
}

async function postJson(url: string, body: object, headers: Record<string, string>, timeoutMs: number): Promise<void> {
  const res = await fetchWithTimeout(
    url,
    { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) },
    timeoutMs,
  );
  const text = await res.text();
  if (!res.ok) throw new ProviderError(res.status, text);
}
