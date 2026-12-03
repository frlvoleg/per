# ROADMAP — Engineering Mastery Platform

Одна production-like песочница-монорепо. Каждый модуль воспроизводит реальную подсистему из опыта (Docplanner + Mews — продуктовое ядро, Binance — отдельный high-load real-time контур) и заканчивается защитой этого кейса на интервью. Факты и метрики кейсов — в [docs/CASE_MAP.md](../docs/CASE_MAP.md).

## Принципы (Парето)

- **Порядок:** сначала главный пробел (бэкенд, PostgreSQL), затем измерения (DevOps/наблюдаемость), затем сильная сторона (frontend — быстрые победы), затем Binance-контур, в конце AI — он переиспользует outbox из M01 и booking engine из M02.
- **Каждый модуль:** лекция → «сломанный» старт и repro → 8–10 ступеней руками → финальный сценарий-экзамен → интервью-чек.
- **Руками — только ключевые механизмы.** Обвязку, симуляторы, тесты и инфраструктуру генерирует агент.
- **Размер модуля:** ~8 сессий по 30–45 минут. Плюс ежедневно 15–20 минут [алгоритмов](ALGO_TRACK.md).

## Архитектура песочницы

```
engineering-mastery-platform/
├── packages/
│   ├── fake-providers/   детерминированные провайдеры с управляемыми сбоями:
│   │                     payments+SMS (M01) → webhooks (M03) → exchange feed (M08–M09) → STT/LLM/embeddings (M11–M13)
│   └── ui/               shared UI library, exact decimals (M10)
├── modules/NN-slug/      подсистема = модуль; поздние модули импортируют пакеты ранних
├── tracks/algo/          ежедневный live coding (TypeScript + Jest)
├── infra/                docker compose: PostgreSQL 18 + pgvector, Redis; с M05 — OTel collector, Prometheus, Grafana
└── .github/workflows/    CI: typecheck + harness на PostgreSQL service
```

Продуктовые контуры:
- **Clinic & Hotel core** (Docplanner + Mews): бронирование, платежи, поиск, таймлайн, импорт, AI-пайплайны — M01–M07, M11–M13.
- **Trading contour** (Binance): real-time order book, неизвестные исходы ордеров, кошелёк, P2P, micro-frontends — M08–M10.
- Провайдеры по умолчанию локальные и бесплатные; реальные API (Stripe test mode, OpenAI/Azure OpenAI) — адаптеры за переменными окружения в M03 и M11–M13.

## Карта модулей

| # | Модуль | Кейсы | Дисциплины | Руками (ключевые механизмы) | Алгоритмы | Статус |
|---|---|---|---|---|---|---|
| M01 | Пул, транзакции и Transactional Outbox | **STAR 1, DC3**, Design A | Node.js, PostgreSQL, надёжность | диагностика пула и `pg_stat_activity`, таймауты, `withTransaction`, outbox, claim `SKIP LOCKED` + аренда, воркер, backoff + jitter, ключи идемпотентности | A01, E01, E02 | ✅ готов |
| M02 | Booking engine: интервалы, конкуренция, перенос | **DC2**, ME1 (backend), Design A | PostgreSQL, NestJS, конкуренция | `tstzrange` + GiST exclusion (`btree_gist`), row lock календаря, порядок блокировок, `command_request` + request hash, перенос в одной транзакции, `expectedVersion`, READ COMMITTED vs SERIALIZABLE | A06, A07, E07 | ⏳ |
| M03 | Платежи: вебхуки, холды, компенсации | **DC3** (inbox), **ME2** | API, платежи, безопасность | HMAC по raw body (constant-time), webhook inbox, `payment_operation`, события не по порядку, HELD 15 мин + expiry, поздняя оплата → компенсация, деньги в minor units | A11, E10 | ⏳ |
| M04 | Read path: SSR + GraphQL BFF + keyset + кэш | **DC1**, ME3 (отчёты) | Next.js, GraphQL, PostgreSQL, Redis | DataLoader (N+1 → 1), cursor/keyset с tie-breaker и составным индексом, `EXPLAIN (ANALYZE, BUFFERS)`, cache-aside с tenant-ключами, generation ID фильтров | A04, E03, E08 | ⏳ (Docker: Redis) |
| M05 | Наблюдаемость, нагрузка, производительность | Level 4 всех кейсов, **STAR 6** | DevOps, testing, profiling | OTel-спаны и метрики (возраст очереди, pool waiting), k6 open vs closed loop и p95, CPU/heap профили Node, `pg_stat_statements`, GitHub Actions + Docker multi-stage | A05, E12 | ⏳ (Docker) |
| M06 | Таймлайн отеля 250×90 | **ME1**, **STAR 4** | React, Redux, память | 2D-виртуализация (окно + overscan), нормализованный Redux + стабильные селекторы, поиск утечки по heap snapshot, cleanup слушателей, optimistic move + `expectedVersion` rollback | A04, A08, E11 | ⏳ |
| M07 | Воркеры и устаревшие ответы | **ME3**, ME2 (front), BN3 (quotes), STAR 6 | Web Workers, формы, upload | парсинг CSV в Dedicated Worker батчами по 5 000, transferables и отмена, возобновляемая загрузка чанков с checksum, generation ID + `AbortController` в формах | E04, E05, E13 | ⏳ |
| M08 | Real-time order book | **BN1**, Design B | WebSocket, Worker, Canvas | snapshot + буфер дельт по sequence, gap → STALE + resync, connection epoch, книга в воркере, публикация в external store, Canvas 60 FPS, ограниченная очередь | A09, E09 | ⏳ |
| M09 | Неизвестные исходы и деньги на клиенте | **BN2, BN3, BN4** | state machines, надёжность UI | OrderIntent с UNKNOWN + reconciliation, fill раньше ACK без регресса, dedup по trade ID, инкрементальный портфель на 500 активов, freeze параметров вывода, чат: client ID + overlap + dedup | E06, E14 | ⏳ |
| M10 | Micro-frontends и shared UI | **BN5**, **STAR 5** | Module Federation, контракты | typed mount/unmount + schema version, manifest pinning, Error Boundary + timeout на remote, UI-библиотека с exact decimals + contract tests, session epoch | A10, E15 | ⏳ |
| M11 | AI-пайплайн Noa Notes | **DC4**, **STAR 2** | Applied AI, стоимость | chunk manifest (session, epoch, sequence) + checksum, инкрементальный STT через outbox M01, одна финальная Structured Outputs генерация + JSON Schema, generation key + защита правок версиями, модель стоимости 820 vs 40 | E16 | ⏳ |
| M12 | RAG и patient summaries | **DC5**, **STAR 3**, Design C | RAG, evals, безопасность | гибридный поиск FTS + `pgvector` + RRF, фильтры доступа до retrieval, проверка цитат сервером, prompt injection, eval-набор (recall@k, citation support, abstention) | A05, E17 | ⏳ (Docker: pgvector) |
| M13 | Голосовой booking-агент | **DC6**, **STAR 3**, Design C | tool calling, evals, latency | 6 детерминированных tools, intent state machine с подтверждением, operation key → booking engine M02, статус после потерянного ACK, barge-in, handoff, latency budget, canary gate | E18 | ⏳ |
| M14 | Capstone: System Design A–C и Staff+/CTO | все | архитектура, продукт, поведенческие | 3 полных дизайн-раунда с ADR, cost model, SLO, rollout/rollback; марафон защиты резюме на EN; STAR 1–6 на EN; live coding с AI | смешанные | ⏳ |

**Быстрый трек**, если интервью скоро: M01 → M02 → M03 → M11 → M12 → M13 → M14, а M04–M10 — только лекция + `INTERVIEW_CHECK.md` (без лабы).

## Уровни, которые проверяет каждый модуль

| Уровень | Что умеешь показать |
|---|---|
| **Senior** | Реализовать механизм руками, объяснить его отказы, покрыть тестами, назвать цифры с методом измерения |
| **Staff** | Выбрать между альтернативами с ценой; эксплуатация (метрики, алерты, runbook); сделать так, чтобы другие команды не наступали на те же грабли |
| **Principal / Architect** | Границы систем и источники правды, модели консистентности, путь эволюции (что сломается при ×10), инварианты между сервисами |
| **CTO** | Бизнес-цена риска и исправления, build vs buy, процесс и организация (blameless post-mortem, стандарты), что отложить ради срока |

## Сквозные треки

- **Алгоритмы и live coding** — [ALGO_TRACK.md](ALGO_TRACK.md): 15–20 минут в день, задачи привязаны к модулям.
- **Английский и поведенческие** — режим C в каждом `INTERVIEW_CHECK.md`; в M14 — полный марафон.
- **Наблюдаемость** — с M01 простые счётчики в repro; в M05 — инструментирование M01/M02/M04 по-взрослому.

## Как добавляется следующий модуль

Агенту: `разверни модуль M02`. Порядок: `lego-lecturer` (LECTURE.md) → `lab-builder-and-reviewer` (код, тесты, repro, TASKS.md, верификация на приватном эталоне) → обновление статуса в этой таблице и в `state/LEARNER_STATE.yaml`.
