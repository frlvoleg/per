// `npm run ladder`: runs all M01 tests quietly and prints the step ladder with checkmarks.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const STEPS = [
  { id: 'T1', file: 't01', title: 'Счётчики пула (getPoolStats)', level: '★☆☆' },
  { id: 'T2', file: 't02', title: 'Кто держит соединение (pg_stat_activity)', level: '★☆☆' },
  { id: 'T3', file: 't03', title: 'Таймаут на вызов провайдера', level: '★☆☆' },
  { id: 'T4', file: 't04', title: 'withTransaction без утечек', level: '★☆☆' },
  { id: 'T5', file: 't05', title: 'Короткая транзакция + outbox', level: '★★☆' },
  { id: 'T6', file: 't06', title: 'claimJobs: FOR UPDATE SKIP LOCKED + аренда', level: '★★☆' },
  { id: 'T7', file: 't07', title: 'Воркер: обработка вне транзакции', level: '★★☆' },
  { id: 'T8', file: 't08', title: 'Ретраи: backoff + jitter + dead', level: '★★☆' },
  { id: 'T9', file: 't09', title: 'Ключ идемпотентности у провайдера', level: '★★★' },
  { id: 'T10', file: 't10', title: 'Idempotency-Key на API', level: '★★★' },
];

interface JestReport {
  testResults: { name: string; assertionResults: { status: string }[] }[];
}

const moduleRoot = path.resolve(__dirname, '..');
const out = path.join(os.tmpdir(), `emp-m01-ladder-${process.pid}.json`);
spawnSync(process.execPath, [require.resolve('jest/bin/jest'), '--json', `--outputFile=${out}`, '--silent'], {
  cwd: moduleRoot,
  stdio: 'ignore',
  timeout: 10 * 60_000,
});

if (!fs.existsSync(out)) {
  console.log('\nТесты не запустились. База запущена? Из корня: npm run db:start\n');
  process.exit(1);
}
const report = JSON.parse(fs.readFileSync(out, 'utf8')) as JestReport;
fs.rmSync(out, { force: true });

const harness = report.testResults.find((r) => path.basename(r.name).startsWith('t00'));
const harnessOk = harness?.assertionResults.every((a) => a.status === 'passed') ?? false;

console.log('\nM01 · Пул, транзакции и Transactional Outbox');
let done = 0;
let next: string | null = null;
for (const step of STEPS) {
  const result = report.testResults.find((r) => path.basename(r.name).startsWith(step.file));
  const total = result?.assertionResults.length ?? 0;
  const passed = result?.assertionResults.filter((a) => a.status === 'passed').length ?? 0;
  const ok = total > 0 && passed === total;
  if (ok) done += 1;
  else next ??= step.id;
  const marker = ok ? '[x]' : '[ ]';
  const partial = !ok && passed > 0 ? `  (${passed}/${total} тестов)` : '';
  const pointer = next === step.id && !ok ? `   ← следующий: npm run ${step.id.toLowerCase()}` : '';
  console.log(`  ${marker} ${step.id.padEnd(4)} ${step.title.padEnd(44)} ${step.level}${partial}${pointer}`);
}
console.log(`\n  Готово ${done}/${STEPS.length}.${harnessOk ? '' : '  ВНИМАНИЕ: харнесс (t00) красный — проблема окружения, а не твоего кода.'}`);
if (done === STEPS.length) console.log('  Все ступени зелёные → финальный экзамен: npm run repro:fixed и npm run chaos');
console.log('');
