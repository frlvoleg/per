// `npm run dev`: fake provider + API + background workers, for poking with curl.
import { startFakeProvider } from '@emp/fake-providers';
import { createApp, type Flow } from './app';
import { DEV_SCHEMA } from './config';
import { resetSchema } from './db/migrate';
import { createPool } from './db/pool';
import { createHandlers } from './outbox/handlers';
import { startWorkers } from './outbox/worker';

async function main() {
  const port = Number(process.env.PORT ?? 3001);
  const flow: Flow = process.env.FLOW === 'legacy' ? 'legacy' : 'outbox';
  const provider = await startFakeProvider({ faults: { latencyMs: Number(process.env.PROVIDER_LATENCY_MS ?? 300) } });
  const pool = createPool({ schema: DEV_SCHEMA, max: 5, connectionTimeoutMillis: 3000, applicationName: 'emp-m01-app' });
  await resetSchema(pool, DEV_SCHEMA);

  const app = createApp({ pool, providerUrl: provider.url, flow });
  app.listen(port, '127.0.0.1');

  if (flow === 'outbox') {
    const handlers = createHandlers({ pool, providerUrl: provider.url, timeoutMs: 3000 });
    startWorkers(pool, {
      count: 2,
      idleMs: 200,
      limit: 10,
      leaseMs: 15_000,
      handlers,
      retry: { maxAttempts: 8, baseMs: 200, capMs: 5000 },
      onError: (err) => console.error('[worker]', err instanceof Error ? err.message : err),
    });
  }

  console.log(`M01 API (flow=${flow}) on http://127.0.0.1:${port}  · fake provider ${provider.url}`);
  console.log(`  curl http://127.0.0.1:${port}/doctors`);
  console.log(`  curl http://127.0.0.1:${port}/debug/pool`);
  console.log(
    `  curl -X POST http://127.0.0.1:${port}/bookings -H "content-type: application/json" ` +
      `-d '{"doctorId":1,"patientName":"Anna","patientPhone":"+48500100200","startsAt":"2026-12-10T09:00:00Z","amountMinor":15000,"currency":"PLN"}'`,
  );
  console.log('Stop: Ctrl+C');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
