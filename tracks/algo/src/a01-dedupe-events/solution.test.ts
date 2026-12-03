import { dedupeEvents, dedupeEventsWithin, type WebhookEvent } from './solution';

const ev = (id: string, at = 0, type = 'payment.succeeded'): WebhookEvent => ({ id, type, at });
const ids = (events: WebhookEvent[]) => events.map((e) => e.id);

describe('A01 · dedupeEvents', () => {
  test('пустой вход → пустой выход', () => {
    expect(dedupeEvents([])).toEqual([]);
  });

  test('без дублей ничего не меняется', () => {
    expect(ids(dedupeEvents([ev('a'), ev('b'), ev('c')]))).toEqual(['a', 'b', 'c']);
  });

  test('оставляет первое появление и сохраняет порядок', () => {
    expect(ids(dedupeEvents([ev('e1'), ev('e2'), ev('e1'), ev('e3'), ev('e2')]))).toEqual(['e1', 'e2', 'e3']);
  });

  test('возвращает именно первое событие, а не последнее', () => {
    const [first] = dedupeEvents([ev('x', 1), ev('x', 2)]);
    expect(first!.at).toBe(1);
  });

  test('не мутирует входной массив', () => {
    const input = [ev('a'), ev('a')];
    dedupeEvents(input);
    expect(input).toHaveLength(2);
  });

  test('100 000 событий — быстрее 200 мс (подсказка про сложность)', () => {
    const big = Array.from({ length: 100_000 }, (_, i) => ev(`e${i % 50_000}`));
    const started = Date.now();
    expect(dedupeEvents(big)).toHaveLength(50_000);
    expect(Date.now() - started).toBeLessThan(200);
  });
});

describe.skip('A01 follow-up · dedupeEventsWithin', () => {
  test('повтор внутри окна — дубль', () => {
    expect(ids(dedupeEventsWithin([ev('a', 0), ev('a', 500)], 1000))).toEqual(['a']);
  });

  test('повтор после окна — новое событие', () => {
    expect(ids(dedupeEventsWithin([ev('a', 0), ev('a', 1500)], 1000))).toEqual(['a', 'a']);
  });

  test('окно считается от последнего ПРИНЯТОГО события с этим id', () => {
    const out = dedupeEventsWithin([ev('a', 0), ev('a', 900), ev('a', 1100), ev('a', 2050)], 1000);
    expect(out.map((e) => e.at)).toEqual([0, 1100]);
  });
});
