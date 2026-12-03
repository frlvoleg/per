import { startFakeProvider, type FakeProvider } from '../src';

let provider: FakeProvider;

beforeAll(async () => {
  provider = await startFakeProvider();
});
afterEach(() => provider.reset());
afterAll(() => provider.close());

const charge = (body: object, key?: string) =>
  fetch(`${provider.url}/v1/charges`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}) },
    body: JSON.stringify(body),
  });

const valid = { amount_minor: 15000, currency: 'PLN', reference: 'booking-1' };

describe('fake provider (harness)', () => {
  test('without Idempotency-Key every request is a new charge', async () => {
    await charge(valid);
    await charge(valid);
    expect(provider.stats().chargesByReference['booking-1']).toBe(2);
  });

  test('same Idempotency-Key replays the original charge', async () => {
    const first = await (await charge(valid, 'k1')).json();
    const res = await charge(valid, 'k1');
    expect(res.headers.get('idempotent-replayed')).toBe('true');
    expect(await res.json()).toEqual(first);
    expect(provider.stats().charges).toBe(1);
  });

  test('same key with different parameters is rejected', async () => {
    await charge(valid, 'k2');
    const res = await charge({ ...valid, amount_minor: 1 }, 'k2');
    expect(res.status).toBe(422);
    expect(provider.stats().charges).toBe(1);
  });

  test('down: 503 and no side effect', async () => {
    provider.setFaults({ down: true });
    expect((await charge(valid)).status).toBe(503);
    expect(provider.stats().charges).toBe(0);
  });

  test('dropReplyNext: effect happens, caller gets a network error', async () => {
    provider.setFaults({ dropReplyNext: 1 });
    await expect(charge(valid)).rejects.toThrow();
    expect(provider.stats().charges).toBe(1);
    expect((await charge(valid)).status).toBe(200);
  });

  test('ackLossEvery: every Nth reply is 504 although the charge happened', async () => {
    provider.setFaults({ ackLossEvery: 2 });
    expect((await charge(valid)).status).toBe(200);
    expect((await charge(valid)).status).toBe(504);
    expect(provider.stats().charges).toBe(2);
  });

  test('latency delays the reply', async () => {
    provider.setFaults({ latencyMs: 150 });
    const started = Date.now();
    await charge(valid);
    expect(Date.now() - started).toBeGreaterThanOrEqual(140);
  });

  test('validates payload', async () => {
    expect((await charge({ ...valid, amount_minor: 10.5 })).status).toBe(400);
  });
});
