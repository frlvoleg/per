import { startFakeProvider, type FakeProvider } from '@emp/fake-providers';
import { ProviderTimeoutError, TodoError } from '../src/errors';
import { fetchWithTimeout } from '../src/http/fetchWithTimeout';

let provider: FakeProvider;
beforeAll(async () => {
  provider = await startFakeProvider();
});
afterEach(() => provider.reset());
afterAll(() => provider.close());

const chargeInit = (): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ amount_minor: 15000, currency: 'PLN', reference: 'booking-1' }),
});

describe('T3 · fetchWithTimeout — не ждать провайдера вечно', () => {
  test('быстрый ответ проходит как обычный fetch (метод, заголовки и тело доходят)', async () => {
    const res = await fetchWithTimeout(`${provider.url}/v1/charges`, chargeInit(), 1000);
    expect(res.status).toBe(200);
    expect(provider.stats().charges).toBe(1);
  });

  test('медленный ответ обрывается по таймауту → ProviderTimeoutError', async () => {
    provider.setFaults({ latencyMs: 1500 });
    const started = Date.now();
    await expect(fetchWithTimeout(`${provider.url}/v1/charges`, chargeInit(), 200)).rejects.toBeInstanceOf(ProviderTimeoutError);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  test('ProviderTimeoutError знает url и timeoutMs (пригодится в логах)', async () => {
    provider.setFaults({ latencyMs: 1000 });
    const url = `${provider.url}/v1/charges`;
    const err = await fetchWithTimeout(url, chargeInit(), 100).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderTimeoutError);
    expect(err).toMatchObject({ url, timeoutMs: 100 });
  });

  test('обрыв соединения — это НЕ таймаут: другие ошибки не маскируются', async () => {
    provider.setFaults({ dropReplyNext: 1 });
    const err = await fetchWithTimeout(`${provider.url}/v1/charges`, chargeInit(), 2000).catch((e: unknown) => e);
    // fetch errors come from another JS realm, so check the shape rather than `instanceof Error`
    expect(typeof (err as Error).message).toBe('string');
    expect(err).not.toBeInstanceOf(TodoError);
    expect(err).not.toBeInstanceOf(ProviderTimeoutError);
  });

  test('ответ с ошибкой (503) — это всё ещё ответ: fetchWithTimeout его возвращает, а не бросает', async () => {
    provider.setFaults({ down: true });
    const res = await fetchWithTimeout(`${provider.url}/v1/charges`, chargeInit(), 1000);
    expect(res.status).toBe(503);
  });
});
