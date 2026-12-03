import http from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Deterministic stand-in for an external payment + SMS provider (Stripe-like API shape).
 * The side effect happens on receipt; faults only change what the caller gets back.
 */
export interface ProviderFaults {
  /** Delay before the reply. The charge/message is already recorded by then. */
  latencyMs: number;
  /** Provider is down: 503, no side effects. */
  down: boolean;
  /** Every Nth reply: effect recorded, caller gets 504 (reply lost behind a gateway). 0 = off. */
  ackLossEvery: number;
  /** Next N replies: effect recorded, TCP connection dropped without any reply. */
  dropReplyNext: number;
}

export interface ProviderStats {
  requests: number;
  rejectedWhileDown: number;
  charges: number;
  chargesByReference: Record<string, number>;
  messages: number;
  messagesByReference: Record<string, number>;
  idempotentReplays: number;
}

export interface FakeProvider {
  url: string;
  setFaults(patch: Partial<ProviderFaults>): void;
  faults(): ProviderFaults;
  stats(): ProviderStats;
  reset(): void;
  close(): Promise<void>;
}

type Kind = 'charge' | 'message';
type Result = Record<string, unknown>;

const DEFAULT_FAULTS: ProviderFaults = { latencyMs: 0, down: false, ackLossEvery: 0, dropReplyNext: 0 };
const MAX_BODY_BYTES = 64 * 1024;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function emptyStats(): ProviderStats {
  return { requests: 0, rejectedWhileDown: 0, charges: 0, chargesByReference: {}, messages: 0, messagesByReference: {}, idempotentReplays: 0 };
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function send(res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}

function validate(kind: Kind, p: Record<string, unknown>): string | null {
  if (typeof p.reference !== 'string' || !p.reference) return 'reference is required';
  if (kind === 'charge') {
    if (!Number.isInteger(p.amount_minor) || (p.amount_minor as number) <= 0) return 'amount_minor must be a positive integer';
    if (typeof p.currency !== 'string' || !/^[A-Z]{3}$/.test(p.currency)) return 'currency must be ISO 4217, e.g. PLN';
  } else {
    if (typeof p.to !== 'string' || !p.to) return 'to is required';
    if (typeof p.text !== 'string' || !p.text) return 'text is required';
  }
  return null;
}

export async function startFakeProvider(opts: { port?: number; faults?: Partial<ProviderFaults> } = {}): Promise<FakeProvider> {
  let faults: ProviderFaults = { ...DEFAULT_FAULTS, ...opts.faults };
  let stats = emptyStats();
  let replies = 0;
  let seq = 0;
  let idempotency = new Map<string, { fingerprint: string; result: Result }>();

  function perform(kind: Kind, p: Record<string, unknown>): Result {
    const reference = p.reference as string;
    seq += 1;
    if (kind === 'charge') {
      stats.charges += 1;
      stats.chargesByReference[reference] = (stats.chargesByReference[reference] ?? 0) + 1;
      return { id: `ch_${seq}`, object: 'charge', status: 'succeeded', amount_minor: p.amount_minor, currency: p.currency, reference };
    }
    stats.messages += 1;
    stats.messagesByReference[reference] = (stats.messagesByReference[reference] ?? 0) + 1;
    return { id: `msg_${seq}`, object: 'message', status: 'queued', to: p.to, reference };
  }

  async function handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const raw = await readBody(req);
    stats.requests += 1;
    const route = `${req.method} ${req.url}`;
    const kind: Kind | null = route === 'POST /v1/charges' ? 'charge' : route === 'POST /v1/messages' ? 'message' : null;
    if (!kind) return send(res, 404, { error: 'not_found' });

    if (faults.down) {
      stats.rejectedWhileDown += 1;
      await sleep(Math.min(faults.latencyMs, 50));
      return send(res, 503, { error: 'provider_unavailable' });
    }

    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(raw);
    } catch {
      return send(res, 400, { error: 'invalid_json' });
    }
    const invalid = validate(kind, payload);
    if (invalid) return send(res, 400, { error: 'invalid_request', message: invalid });

    const key = req.headers['idempotency-key'];
    let result: Result;
    let replayed = false;
    if (typeof key === 'string' && key.length > 0) {
      const scoped = `${kind}:${key}`;
      const fingerprint = canonical(payload);
      const previous = idempotency.get(scoped);
      if (previous && previous.fingerprint !== fingerprint) {
        return send(res, 422, { error: 'idempotency_key_reused', message: 'Same Idempotency-Key with different parameters' });
      }
      if (previous) {
        replayed = true;
        stats.idempotentReplays += 1;
        result = previous.result;
      } else {
        result = perform(kind, payload);
        idempotency.set(scoped, { fingerprint, result });
      }
    } else {
      result = perform(kind, payload);
    }

    replies += 1;
    await sleep(faults.latencyMs);
    if (faults.dropReplyNext > 0) {
      faults.dropReplyNext -= 1;
      req.socket.destroy();
      return;
    }
    if (faults.ackLossEvery > 0 && replies % faults.ackLossEvery === 0) {
      return send(res, 504, { error: 'gateway_timeout' });
    }
    send(res, 200, result, { 'idempotent-replayed': String(replayed) });
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err: unknown) => send(res, 500, { error: 'internal', message: String(err) }));
  });
  await new Promise<void>((resolve) => server.listen(opts.port ?? 0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    setFaults: (patch) => {
      faults = { ...faults, ...patch };
    },
    faults: () => ({ ...faults }),
    stats: () => structuredClone(stats),
    reset: () => {
      faults = { ...DEFAULT_FAULTS };
      stats = emptyStats();
      replies = 0;
      idempotency = new Map();
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
