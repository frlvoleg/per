// One-command scenarios for M01:
//   npm run repro        → flow=legacy  scenario=slow    (the STAR 1 incident, code "before")
//   npm run repro:fixed  → flow=outbox  scenario=slow    (your code from TASKS.md, same load)
//   npm run chaos        → flow=outbox  scenario=outage  (provider goes down, backlog must drain, 0 duplicates)
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { startFakeProvider, type ProviderFaults, type ProviderStats } from '@emp/fake-providers';
import { createApp, type Flow } from '../src/app';
import { providerReference } from '../src/bookings/types';
import { DEV_SCHEMA } from '../src/config';
import { resetSchema } from '../src/db/migrate';
import { createPool } from '../src/db/pool';
import { TodoError } from '../src/errors';
import { createHandlers } from '../src/outbox/handlers';
import type { RetryOptions } from '../src/outbox/types';
import { startWorkers } from '../src/outbox/worker';

type ScenarioName = 'slow' | 'outage';

interface ScenarioConfig {
  intro: string[];
  faults: Partial<ProviderFaults>;
  handlerTimeoutMs: number;
  retry: RetryOptions;
  /** Returns how many bookings to send at elapsed time t (called every 100ms). */
  bookingsAt(t: number): number;
  loadEndsAt: number;
  outage?: { from: number; to: number };
  deadlineMs: number;
}

const POOL_MAX = 5;
const POOL_WAIT_MS = 3000;
const PROBE_EVERY_MS = 250;
const APP_NAME = 'emp-m01-app';

const SCENARIOS: Record<ScenarioName, ScenarioConfig> = {
  slow: {
    intro: [
      'Провайдер платежей/SMS отвечает за 2s, а каждый 3-й ответ теряется (504) — уже ПОСЛЕ того, как деньги списаны.',
      `Пул: ${POOL_MAX} соединений, ждать свободное — не дольше ${POOL_WAIT_MS / 1000}s.`,
      'Нагрузка: 10 броней разом, потом по 2 в секунду до 8-й секунды.',
      `Фоном GET /doctors каждые ${PROBE_EVERY_MS}ms — этот эндпоинт с платежами вообще не связан.`,
    ],
    faults: { latencyMs: 2000, ackLossEvery: 3 },
    handlerTimeoutMs: 3000,
    retry: { maxAttempts: 10, baseMs: 200, capMs: 2000 },
    bookingsAt: (t) => (t === 500 ? 10 : t > 500 && t <= 8000 && t % 500 === 0 ? 1 : 0),
    loadEndsAt: 8100,
    deadlineMs: 60_000,
  },
  outage: {
    intro: [
      'Поток: 10 броней/с в течение 12s. Провайдер быстрый (30ms), каждый 7-й ответ теряется после списания.',
      'С 3-й по 8-ю секунду провайдер ЛЕЖИТ (503). Бронирования должны продолжать приниматься,',
      'очередь — расти, а после восстановления — рассосаться без единого дубля и потерянного SMS.',
    ],
    faults: { latencyMs: 30, ackLossEvery: 7 },
    handlerTimeoutMs: 1000,
    retry: { maxAttempts: 25, baseMs: 100, capMs: 2000 },
    bookingsAt: (t) => (t < 12_000 ? 1 : 0),
    loadEndsAt: 12_000,
    outage: { from: 3000, to: 8000 },
    deadlineMs: 60_000,
  },
};

interface Sample {
  doneAt: number;
  ms: number;
  ok: boolean;
  status: number;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const fmtMs = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`);
const pct = (values: number[], p: number) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? 0;
};
const bar = (busy: number, max: number) => `[${'#'.repeat(busy)}${'.'.repeat(Math.max(0, max - busy))}]`;

function parseArgs() {
  const args = new Map(
    process.argv.slice(2).map((a) => {
      const [k, v] = a.replace(/^--/, '').split('=');
      return [k, v ?? ''] as const;
    }),
  );
  const flow: Flow = args.get('flow') === 'outbox' ? 'outbox' : 'legacy';
  const scenario: ScenarioName = args.get('scenario') === 'outage' ? 'outage' : 'slow';
  return { flow, scenario };
}

function bookingBody(i: number) {
  return {
    doctorId: 1 + (i % 20),
    patientName: `Patient ${i}`,
    patientPhone: `+48500${String(100000 + i)}`,
    startsAt: new Date(Date.UTC(2026, 11, 10, 8) + i * 15 * 60_000).toISOString(),
    amountMinor: 15000,
    currency: 'PLN',
  };
}

function listen(app: ReturnType<typeof createApp>): Promise<Server> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function countEffects(byRef: Record<string, number>, ids: number[]) {
  const known = new Set(ids.map(providerReference));
  let duplicates = 0;
  let missing = 0;
  for (const id of ids) {
    const n = byRef[providerReference(id)] ?? 0;
    if (n === 0) missing += 1;
    if (n > 1) duplicates += n - 1;
  }
  const orphans = Object.entries(byRef)
    .filter(([ref]) => !known.has(ref))
    .reduce((sum, [, n]) => sum + n, 0);
  return { duplicates, missing, orphans };
}

async function main() {
  const { flow, scenario } = parseArgs();
  const cfg = SCENARIOS[scenario];

  console.log(`\nM01 · сценарий "${scenario}" · flow=${flow} ${flow === 'legacy' ? '(код «до», STAR 1)' : '(твой код из TASKS.md)'}`);
  for (const line of cfg.intro) console.log(`  ${line}`);
  console.log('');

  const monitor = createPool({ schema: DEV_SCHEMA, max: 1, applicationName: 'emp-m01-monitor' });
  try {
    await monitor.query('SELECT 1');
  } catch (err) {
    console.error(`PostgreSQL не отвечает (${(err as Error).message}).\nЗапусти базу из корня репозитория: npm run db:start   (или docker compose up -d)\n`);
    await monitor.end();
    process.exit(1);
  }
  await resetSchema(monitor, DEV_SCHEMA);

  const appPool = createPool({ schema: DEV_SCHEMA, max: POOL_MAX, connectionTimeoutMillis: POOL_WAIT_MS, applicationName: APP_NAME });
  const provider = await startFakeProvider({ faults: cfg.faults });
  const server = await listen(createApp({ pool: appPool, providerUrl: provider.url, flow }));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const missingSteps = new Set<string>();
  let lastWorkerError = '';
  const workers =
    flow === 'outbox'
      ? startWorkers(appPool, {
          count: 3,
          idleMs: 100,
          limit: 10,
          leaseMs: 10_000,
          retry: cfg.retry,
          handlers: createHandlers({ pool: appPool, providerUrl: provider.url, timeoutMs: cfg.handlerTimeoutMs }),
          onError: (err) => {
            if (err instanceof TodoError) missingSteps.add(err.step);
            else lastWorkerError = err instanceof Error ? err.message : String(err);
          },
        })
      : null;

  const t0 = Date.now();
  const elapsed = () => Date.now() - t0;
  const probes: Sample[] = [];
  const bookings: Sample[] = [];
  let sent = 0;
  let inFlight = 0;
  let probesInFlight = 0;
  let apiTodo: string | null = null;

  const probeTimer = setInterval(() => {
    const started = Date.now();
    probesInFlight += 1;
    fetch(`${base}/doctors`, { signal: AbortSignal.timeout(15_000) })
      .then(async (res) => {
        await res.arrayBuffer();
        probes.push({ doneAt: elapsed(), ms: Date.now() - started, ok: res.ok, status: res.status });
      })
      .catch(() => probes.push({ doneAt: elapsed(), ms: Date.now() - started, ok: false, status: 0 }))
      .finally(() => {
        probesInFlight -= 1;
      });
  }, PROBE_EVERY_MS);

  async function book(i: number) {
    sent += 1;
    inFlight += 1;
    const started = Date.now();
    try {
      const res = await fetch(`${base}/bookings`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(bookingBody(i)) });
      const body = (await res.json().catch(() => ({}))) as { step?: string };
      if (res.status === 501 && body.step) apiTodo = body.step;
      bookings.push({ doneAt: elapsed(), ms: Date.now() - started, ok: res.status < 300, status: res.status });
    } catch {
      bookings.push({ doneAt: elapsed(), ms: Date.now() - started, ok: false, status: 0 });
    } finally {
      inFlight -= 1;
    }
  }

  let loadTick = 0;
  const loadTimer = setInterval(() => {
    const t = loadTick * 100;
    loadTick += 1;
    if (cfg.outage && t === cfg.outage.from) provider.setFaults({ down: true });
    if (cfg.outage && t === cfg.outage.to) provider.setFaults({ down: false });
    for (let k = 0; k < cfg.bookingsAt(t); k++) void book(sent);
  }, 100);

  const peaks = { busy: 0, waiting: 0, idleInTx: 0, active: 0, queue: 0 };
  let lastTickAt = 0;
  let stalledTicks = 0;
  let prevQueue = -1;
  let drainedAt: number | null = null;
  let finalQueue = { queued: 0, done: 0, dead: 0 };
  let stopReason = '';

  console.log(' время | пул приложения           | соединения в БД         | GET /doctors (не связан с платежами)    | POST /bookings               ' + (flow === 'outbox' ? '| outbox' : ''));
  for (;;) {
    await sleep(1000);
    const now = elapsed();
    const busy = appPool.totalCount - appPool.idleCount;
    const waiting = appPool.waitingCount;
    const db = await monitor.query<{ idle_in_tx: number; active: number }>(
      `SELECT count(*) FILTER (WHERE state LIKE 'idle in transaction%')::int AS idle_in_tx,
              count(*) FILTER (WHERE state = 'active')::int AS active
       FROM pg_stat_activity WHERE datname = current_database() AND application_name = $1`,
      [APP_NAME],
    );
    const { idle_in_tx: idleInTx, active } = db.rows[0]!;
    const winProbes = probes.filter((p) => p.doneAt > lastTickAt && p.doneAt <= now);
    const winBookings = bookings.filter((b) => b.doneAt > lastTickAt && b.doneAt <= now);
    lastTickAt = now;

    let outboxCol = '';
    if (flow === 'outbox') {
      const q = await monitor.query<{ queued: number; done: number; dead: number; oldest: number }>(
        `SELECT count(*) FILTER (WHERE status IN ('pending', 'processing'))::int AS queued,
                count(*) FILTER (WHERE status = 'done')::int AS done,
                count(*) FILTER (WHERE status = 'dead')::int AS dead,
                COALESCE(EXTRACT(EPOCH FROM now() - min(created_at) FILTER (WHERE status IN ('pending', 'processing'))), 0)::float8 AS oldest
         FROM outbox_jobs`,
      );
      finalQueue = q.rows[0]!;
      peaks.queue = Math.max(peaks.queue, finalQueue.queued);
      const providerState = cfg.outage ? (provider.faults().down ? ' провайдер DOWN' : ' провайдер up') : '';
      outboxCol = `| в очереди ${String(finalQueue.queued).padStart(3)} (старейшей ${fmtMs(q.rows[0]!.oldest * 1000)}) готово ${finalQueue.done} dead ${finalQueue.dead}${providerState}`;
      // "backlog cleared" = queue back to about one second of normal arrivals (10 bookings/s × 2 jobs)
      if (cfg.outage && now > cfg.outage.to && finalQueue.queued <= 20 && drainedAt === null) drainedAt = now;
    }

    peaks.busy = Math.max(peaks.busy, busy);
    peaks.waiting = Math.max(peaks.waiting, waiting);
    peaks.idleInTx = Math.max(peaks.idleInTx, idleInTx);
    peaks.active = Math.max(peaks.active, active);

    const probeOk = winProbes.filter((p) => p.ok).length;
    const probeWorst = winProbes.reduce((m, p) => Math.max(m, p.ms), 0);
    console.log(
      `${String(Math.round(now / 1000)).padStart(4)}s  | ${bar(busy, POOL_MAX)} занято ${busy} ждут ${String(waiting).padStart(2)} ` +
        `| idle-in-tx ${idleInTx} active ${active}   ` +
        `| ok ${String(probeOk).padStart(2)} ошибок ${String(winProbes.length - probeOk).padStart(2)} ждут ${String(probesInFlight).padStart(2)} худш. ${fmtMs(probeWorst).padStart(6)} ` +
        `| ok ${String(winBookings.filter((b) => b.ok).length).padStart(2)} ошибок ${String(winBookings.filter((b) => !b.ok).length).padStart(2)} в пути ${String(inFlight).padStart(2)} ` +
        outboxCol,
    );

    const loadDone = now >= cfg.loadEndsAt && inFlight === 0;
    if (apiTodo) {
      stopReason = 'api_todo';
      break;
    }
    if (loadDone && flow === 'legacy') break;
    if (loadDone && flow === 'outbox') {
      if (finalQueue.queued === 0) break;
      stalledTicks = finalQueue.queued >= prevQueue && prevQueue >= 0 ? stalledTicks + 1 : 0;
      prevQueue = finalQueue.queued;
      if (stalledTicks >= 6) {
        stopReason = 'stalled';
        break;
      }
    }
    if (now > cfg.deadlineMs) {
      stopReason = 'deadline';
      break;
    }
  }

  clearInterval(loadTimer);
  clearInterval(probeTimer);
  await workers?.stop();

  const ids = (await monitor.query<{ id: number }>('SELECT id::int AS id FROM bookings ORDER BY id')).rows.map((r) => r.id);
  const stats: ProviderStats = provider.stats();
  const charges = countEffects(stats.chargesByReference, ids);
  const sms = countEffects(stats.messagesByReference, ids);
  const probeFails = probes.filter((p) => !p.ok).length;
  const probeWorst = probes.reduce((m, p) => Math.max(m, p.ms), 0);
  const bookingOk = bookings.filter((b) => b.ok);
  const bookingP95 = pct(bookings.map((b) => b.ms), 95);

  console.log(`\nИТОГ · flow=${flow} · сценарий ${scenario}`);
  console.log(`  POST /bookings : отправлено ${sent} → принято ${bookingOk.length}, упало ${sent - bookingOk.length} · p95 ${fmtMs(bookingP95)}`);
  console.log(`  GET /doctors   : проверок ${probes.length} → ошибок ${probeFails} · худшее время ${fmtMs(probeWorst)}`);
  console.log(`  Пул            : в пике занято ${peaks.busy}/${POOL_MAX}, в очереди за соединением ${peaks.waiting}`);
  console.log(`  PostgreSQL     : в пике ${peaks.idleInTx} соединений "idle in transaction" и ${peaks.active} "active"`);
  console.log(`  Провайдер      : списаний ${stats.charges} на ${ids.length} броней → дублей ${charges.duplicates}, без брони ${charges.orphans}, не списано ${charges.missing}`);
  console.log(`                   SMS ${stats.messages} → дублей ${sms.duplicates}, без брони ${sms.orphans}, не отправлено ${sms.missing}`);
  if (flow === 'outbox') console.log(`  Outbox         : в очереди осталось ${finalQueue.queued}, dead ${finalQueue.dead}, пик очереди ${peaks.queue}`);
  console.log('');

  const check = (ok: boolean, text: string, hint = '') => console.log(`  ${ok ? '[OK]  ' : '[FAIL]'} ${text}${!ok && hint ? `  → ${hint}` : ''}`);

  if (flow === 'legacy') {
    check(probeFails === 0, `Несвязанный GET /doctors не пострадал (ошибок: ${probeFails}, худшее ${fmtMs(probeWorst)})`, 'пул съели транзакции, которые ждут сеть');
    check(peaks.idleInTx === 0, `Соединения не простаивали внутри транзакций (в пике idle-in-tx: ${peaks.idleInTx}, active: ${peaks.active})`, 'база свободна — соединения ждут провайдера');
    check(charges.duplicates + charges.orphans === 0, `Никому не списали деньги дважды (дублей ${charges.duplicates}, без брони ${charges.orphans})`, 'синхронные ретраи без ключа идемпотентности');
    console.log('\n  Это и есть инцидент из STAR 1. Дальше: LECTURE.md → TASKS.md (T1). Сравнить «после»: npm run repro:fixed\n');
  } else if (stopReason === 'api_todo') {
    console.log(`  POST /bookings ответил 501: шаг ${apiTodo} ещё не готов. repro:fixed запускает ТВОЙ новый поток — нужны минимум T4 и T5.`);
    console.log('  Посмотреть на инцидент «до»: npm run repro\n');
  } else {
    const dead = finalQueue.dead;
    check(probeFails === 0 && probeWorst < 500, `Несвязанный GET /doctors не пострадал (ошибок ${probeFails}, худшее ${fmtMs(probeWorst)})`);
    check(bookingOk.length === sent && bookingP95 < 500, `Брони принимаются быстро, даже когда провайдер тормозит (p95 ${fmtMs(bookingP95)})`, 'T5: в запросе не должно быть сети');
    check(finalQueue.queued === 0 && dead === 0, `Очередь outbox разобрана (осталось ${finalQueue.queued}, dead ${dead})`, 'T6–T8: claim → обработка → done/retry');
    check(charges.duplicates + charges.orphans === 0, `Никому не списали дважды (дублей ${charges.duplicates})`, 'T9: ключ идемпотентности у провайдера');
    check(charges.missing === 0, `Каждая бронь оплачена (не списано: ${charges.missing})`, 'T6–T8: задачи должны дойти до провайдера');
    check(sms.duplicates === 0 && sms.missing === 0, `Каждое подтверждение SMS ровно одно (дублей ${sms.duplicates}, потеряно ${sms.missing})`, 'T9 / T6–T8');
    if (cfg.outage) {
      const drain = drainedAt !== null ? fmtMs(drainedAt - cfg.outage.to) : 'не успела';
      check(drainedAt !== null, `После восстановления провайдера бэклог (пик ${peaks.queue} задач) разобран за ${drain}, пока новые брони продолжали приходить`);
    }
    if (missingSteps.size) console.log(`\n  Воркер сообщил о незавершённых шагах: ${[...missingSteps].sort().join(', ')} — это нормально, если ты до них ещё не дошёл.`);
    if (lastWorkerError) console.log(`  Последняя ошибка воркера: ${lastWorkerError}`);
    if (stopReason === 'stalled') console.log('  Очередь перестала уменьшаться — остановил прогон досрочно.');
    if (stopReason === 'deadline') console.log('  Сработал общий лимит времени сценария.');
    console.log('');
  }

  server.closeAllConnections();
  server.close();
  await provider.close();
  await appPool.end().catch(() => undefined);
  await monitor.end().catch(() => undefined);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
