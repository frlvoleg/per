-- M01 schema. Applied by resetSchema() into a dedicated schema (m01 for scripts, m01_test for tests).

CREATE TABLE doctors (
  id         serial PRIMARY KEY,
  full_name  text NOT NULL,
  specialty  text NOT NULL
);

CREATE TABLE bookings (
  id              bigserial PRIMARY KEY,
  doctor_id       int NOT NULL REFERENCES doctors (id),
  patient_name    text NOT NULL,
  patient_phone   text NOT NULL,
  starts_at       timestamptz NOT NULL,
  amount_minor    int NOT NULL CHECK (amount_minor > 0),   -- money in minor units (grosz/cents), never float
  currency        char(3) NOT NULL,
  payment_status  text NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending', 'paid')),
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- Transactional Outbox: "what must happen outside", written in the SAME transaction as the booking.
CREATE TABLE outbox_jobs (
  id            bigserial PRIMARY KEY,
  kind          text NOT NULL CHECK (kind IN ('charge', 'sms')),
  booking_id    bigint NOT NULL REFERENCES bookings (id),
  payload       jsonb NOT NULL,
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'done', 'dead')),
  attempts      int NOT NULL DEFAULT 0,
  available_at  timestamptz NOT NULL DEFAULT now(),   -- not earlier than this (backoff)
  locked_by     text,                                 -- which worker holds the lease
  locked_until  timestamptz,                          -- lease expiry: after it, another worker may take the job
  lease_token   uuid,                                 -- proof of ownership for the final UPDATE
  last_error    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  done_at       timestamptz
);

-- Partial indexes: only the rows a worker actually searches for.
CREATE INDEX outbox_jobs_ready_idx ON outbox_jobs (available_at, id) WHERE status = 'pending';
CREATE INDEX outbox_jobs_expired_lease_idx ON outbox_jobs (locked_until) WHERE status = 'processing';

-- API-level idempotency (T10): one client intent → one booking, even if the request is repeated.
CREATE TABLE idempotency_keys (
  key           text PRIMARY KEY,
  request_hash  text NOT NULL,
  response      jsonb,
  created_at    timestamptz NOT NULL DEFAULT now()
);
