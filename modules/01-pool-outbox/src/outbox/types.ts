export type JobKind = 'charge' | 'sms';
export type JobStatus = 'pending' | 'processing' | 'done' | 'dead';

export interface OutboxJob {
  id: number;
  kind: JobKind;
  bookingId: number;
  payload: Record<string, unknown>;
  status: JobStatus;
  attempts: number;
  availableAt: Date;
  lockedBy: string | null;
  lockedUntil: Date | null;
  leaseToken: string | null;
  lastError: string | null;
}

/** A row of outbox_jobs exactly as `pg` returns it (bigint columns arrive as strings). */
export interface OutboxJobRow {
  id: string;
  kind: JobKind;
  booking_id: string;
  payload: Record<string, unknown>;
  status: JobStatus;
  attempts: number;
  available_at: Date;
  locked_by: string | null;
  locked_until: Date | null;
  lease_token: string | null;
  last_error: string | null;
}

export function mapJobRow(row: OutboxJobRow): OutboxJob {
  return {
    id: Number(row.id),
    kind: row.kind,
    bookingId: Number(row.booking_id),
    payload: row.payload,
    status: row.status,
    attempts: row.attempts,
    availableAt: row.available_at,
    lockedBy: row.locked_by,
    lockedUntil: row.locked_until,
    leaseToken: row.lease_token,
    lastError: row.last_error,
  };
}

/** Does the external work for one job. Throws if the provider failed or the outcome is unknown. */
export type JobHandler = (job: OutboxJob) => Promise<void>;
export type JobHandlers = Record<JobKind, JobHandler>;

export interface RetryOptions {
  maxAttempts: number;
  baseMs: number;
  capMs: number;
  /** Injected for deterministic tests; defaults to Math.random. */
  random?: () => number;
}
