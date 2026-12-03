// Local PostgreSQL without Docker: real PostgreSQL binaries from the `embedded-postgres` npm package,
// started detached via pg_ctl. Same URL as docker compose: postgres://emp:emp@127.0.0.1:54329/emp
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = path.join(ROOT, '.data', 'pg');
const LOG_FILE = path.join(ROOT, '.data', 'pg.log');
const PORT = 54329;
const USER = 'emp';
const PASSWORD = 'emp';
const DATABASE = 'emp';

function fail(message) {
  console.error(`\n[db] ${message}\n`);
  process.exit(1);
}

async function binaries() {
  const platform = process.platform === 'win32' ? 'windows' : process.platform;
  const pkg = `@embedded-postgres/${platform}-${process.arch}`;
  try {
    return await import(pkg);
  } catch {
    fail(`Не найден пакет ${pkg} с бинарниками PostgreSQL. Запусти "npm install" или используй Docker: docker compose up -d`);
  }
}

// detached: the server outlives pg_ctl and would keep inherited pipes open forever, so give it none
function run(bin, args, { allowFail = false, detached = false } = {}) {
  const res = spawnSync(bin, args, { stdio: detached ? 'ignore' : 'pipe', encoding: 'utf8', windowsHide: true });
  if (res.status !== 0 && !allowFail) {
    const tail = fs.existsSync(LOG_FILE) ? fs.readFileSync(LOG_FILE, 'utf8').split('\n').slice(-15).join('\n') : '';
    fail(`Команда упала: ${path.basename(bin)} ${args.join(' ')}\n${res.stderr || res.stdout}\n${tail}`);
  }
  return res;
}

function isRunning(pgCtl) {
  return run(pgCtl, ['-D', DATA_DIR, 'status'], { allowFail: true }).status === 0;
}

async function ensureDatabase() {
  const client = new pg.Client({ host: '127.0.0.1', port: PORT, user: USER, password: PASSWORD, database: 'postgres' });
  await client.connect();
  const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [DATABASE]);
  if (!rowCount) await client.query(`CREATE DATABASE ${DATABASE}`);
  await client.end();
}

async function start() {
  const { initdb, pg_ctl } = await binaries();
  if (!fs.existsSync(path.join(DATA_DIR, 'PG_VERSION'))) {
    console.log('[db] Первый запуск: создаю кластер в .data/pg ...');
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const pwFile = path.join(os.tmpdir(), `emp-pg-pw-${process.pid}`);
    fs.writeFileSync(pwFile, PASSWORD);
    try {
      run(initdb, ['-D', DATA_DIR, '-U', USER, `--pwfile=${pwFile}`, '-A', 'scram-sha-256', '-E', 'UTF8', '--locale=C']);
    } finally {
      fs.rmSync(pwFile, { force: true });
    }
  }
  if (isRunning(pg_ctl)) {
    await ensureDatabase();
    console.log(`[db] Уже запущена: postgres://${USER}:${PASSWORD}@127.0.0.1:${PORT}/${DATABASE}`);
    return;
  }
  run(pg_ctl, ['-D', DATA_DIR, '-l', LOG_FILE, '-o', `-p ${PORT} -c listen_addresses=127.0.0.1`, '-w', 'start'], { detached: true });
  await ensureDatabase();
  console.log(`[db] PostgreSQL готова: postgres://${USER}:${PASSWORD}@127.0.0.1:${PORT}/${DATABASE}`);
  console.log('[db] Остановить: npm run db:stop   (лог: .data/pg.log)');
}

async function stop() {
  const { pg_ctl } = await binaries();
  if (!fs.existsSync(DATA_DIR) || !isRunning(pg_ctl)) {
    console.log('[db] Не запущена.');
    return;
  }
  run(pg_ctl, ['-D', DATA_DIR, '-m', 'fast', '-w', 'stop']);
  console.log('[db] Остановлена.');
}

async function status() {
  const client = new pg.Client({ host: '127.0.0.1', port: PORT, user: USER, password: PASSWORD, database: DATABASE, connectionTimeoutMillis: 2000 });
  try {
    await client.connect();
    const { rows } = await client.query('SELECT version()');
    console.log(`[db] OK: ${rows[0].version}`);
  } catch (err) {
    fail(`PostgreSQL на 127.0.0.1:${PORT} не отвечает (${err.message}). Запусти: npm run db:start`);
  } finally {
    await client.end().catch(() => {});
  }
}

async function reset() {
  await stop();
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  fs.rmSync(LOG_FILE, { force: true });
  console.log('[db] Данные удалены (.data/pg). Следующий npm run db:start создаст чистый кластер.');
}

const commands = { start, stop, status, reset };
const command = commands[process.argv[2]];
if (!command) fail('Использование: node scripts/db.mjs <start|stop|status|reset>');
await command();
