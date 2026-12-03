import express, { type NextFunction, type Request, type Response } from 'express';
import type { Pool } from 'pg';
import { createBooking } from './bookings/createBooking';
import { createBookingIdempotent } from './bookings/createBookingIdempotent';
import { legacyCreateBooking } from './bookings/legacyCreateBooking';
import { parseBookingInput } from './bookings/types';
import { getPoolStats } from './db/poolStats';
import { findStuckConnections } from './db/stuckConnections';
import { IdempotencyConflictError, ProviderError, ProviderTimeoutError, TodoError, ValidationError } from './errors';

/** legacy = the incident code (STAR 1); outbox = your new code from TASKS.md. */
export type Flow = 'legacy' | 'outbox';

export interface AppDeps {
  pool: Pool;
  providerUrl: string;
  flow: Flow;
}

export function createApp({ pool, providerUrl, flow }: AppDeps) {
  const app = express();
  app.use(express.json());

  // The "innocent bystander": a cheap read that has nothing to do with payments.
  app.get('/doctors', async (_req, res) => {
    const { rows } = await pool.query('SELECT id, full_name, specialty FROM doctors ORDER BY id LIMIT 20');
    res.json(rows);
  });

  app.post('/bookings', async (req, res) => {
    const input = parseBookingInput(req.body);
    if (flow === 'legacy') {
      res.status(201).json(await legacyCreateBooking(pool, providerUrl, input));
      return;
    }
    const key = req.get('idempotency-key');
    if (key) {
      const { replayed, booking } = await createBookingIdempotent(pool, key, input);
      res.status(replayed ? 200 : 202).set('idempotent-replayed', String(replayed)).json(booking);
      return;
    }
    res.status(202).json(await createBooking(pool, input));
  });

  app.get('/bookings/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new ValidationError('id must be a positive integer');
    const { rows } = await pool.query('SELECT id::int AS id, payment_status AS "paymentStatus" FROM bookings WHERE id = $1', [id]);
    if (!rows.length) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    res.json(rows[0]);
  });

  app.get('/debug/pool', (_req, res) => {
    res.json(getPoolStats(pool));
  });

  app.get('/debug/stuck', async (req, res) => {
    res.json(await findStuckConnections(pool, Number(req.query.minSeconds ?? 1)));
  });

  app.use(errorHandler);
  return app;
}

function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof TodoError) return void res.status(501).json({ error: 'todo', step: err.step, message: err.message });
  if (err instanceof ValidationError) return void res.status(400).json({ error: 'validation', message: err.message });
  if (err instanceof IdempotencyConflictError) return void res.status(422).json({ error: 'idempotency_conflict', message: err.message });
  if (err instanceof ProviderError || err instanceof ProviderTimeoutError) return void res.status(502).json({ error: 'provider', message: err.message });
  const message = err instanceof Error ? err.message : String(err);
  if (message.includes('timeout exceeded when trying to connect')) {
    return void res.status(503).json({ error: 'db_pool_timeout', message: 'No free DB connection in the pool' });
  }
  if ((err as { type?: string }).type === 'entity.parse.failed') return void res.status(400).json({ error: 'invalid_json' });
  console.error('[app] unexpected error:', err);
  res.status(500).json({ error: 'internal' });
}
