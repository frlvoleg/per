# CASE_MAP — карта кейсов и границ фактов

Компактная выжимка из [docs/sources](sources/README.md). Нужна для двух вещей: (1) привязать каждый учебный модуль к реальному кейсу; (2) не дать никому — ни агенту, ни мне на интервью — **выдумать** цифру или приписать себе чужую работу.

**Незыблемые факты:** Docplanner (Feb 2023–Present), Binance (Mar 2021–Feb 2023), Mews (May 2018–Mar 2021), всё remote; BSc CS, KPI (2014–2018); говорить «8+ years».

**Общие правила метрик (из скриптов):** каждая метрика — это «какие часы мерили + каким инструментом + при каких условиях». Конверсия — результат *совместного* релиза команды. Доставка — at-least-once, а один бизнес-эффект обеспечивают уникальные ключи. Не знаешь API наизусть — говоришь об инварианте и как проверишь контракт, а не сочиняешь историю.

## Docplanner — Full-Stack & Applied AI (ядро платформы)

| ID | Кейс | Метрика (граница факта) | Механизмы | Модуль |
|---|---|---|---|---|
| DC1 | Поиск врача → бронь | 1.4s → 300ms при 2,000 RPS (k6 open-loop + server spans); +14% search→booking — **относительный** рост, совместный релиз, вклад SSR отдельно не изолирован | Next.js SSR, NestJS GraphQL BFF, batched availability (DataLoader), cursor вместо OFFSET, Redis только для чтения, бронь проверяет primary | M04 |
| DC2 | Бронирование и перенос | 1.2s → 450ms при 100 booking commands/s; 0 double-bookings; старый визит сохраняется при неудачном переносе | `command_request` unique (tenant, actor, operation, key) + request hash, row lock `resource_calendar`, GiST exclusion по `[start,end)` (`btree_gist`), перенос в одной транзакции, lock ordering | M02 |
| DC3 | Платежи и уведомления при сбое провайдера | 300 jobs/s новых, 600 jobs/s recovery; 10-мин outage = 180k jobs, backlog уходит за ~10 мин (180k / 300 = 600s); 0 дублей списаний и потерянных подтверждений в тестах | Transactional Outbox, `FOR UPDATE SKIP LOCKED`, lease 30s, HTTP timeout 10s, backoff + jitter, webhook inbox, подпись по raw bytes, ключ платёжной операции | **M01**, M03 |
| DC4 | Noa Notes: аудио → черновик | −60% времени документации (включая review), Finish→draft 15s; 20.5x — это **сравнение input-работы** (820 vs 40 chunk-units), не весь счёт | chunked upload + manifest, Whisper STT инкрементально, одна финальная Structured Outputs генерация, generation key, защита правок версиями | M11 |
| DC5 | Patient summaries + Medical RAG | retrieval < 1s на корпусе (server spans, отдельно от генерации) | PostgreSQL FTS + `pgvector`, фильтры tenant/access **до** модели, модель выбирает source ID из выданных, сервер проверяет цитату, retrieved text = untrusted | M12 |
| DC6 | Голосовая запись | 1.5s от конца речи до первого аудио ответа (вкл. ASR/TTS); 0 invalid slot bookings в acceptance-тестах | 6 tools: searchServices, getAvailability, prepareBooking, confirmBooking, getOperationStatus, requestHandoff; подтверждение, barge-in, handoff, изоляция нагрузки, canary gates | M13 |

## Binance — High-Load Frontend & Platform (выделенный real-time контур)

| ID | Кейс | Метрика (граница факта) | Механизмы | Модуль |
|---|---|---|---|---|
| BN1 | Order book без блокировки UI | receive→visible 480ms → 45ms при 500 updates/s, стабильные 60 FPS (DevTools, React Profiler, User Timing) | Dedicated Web Worker, snapshot + буфер дельт, sequence (U/u, lastUpdateId), gap → STALE + resync, connection epoch, Canvas, external store. **Matching engine — не моя зона** | M08 |
| BN2 | Отправка ордера и неизвестный исход | 1.1s → 380ms (acknowledgement, не fill) | OrderIntent ≠ order ≠ fill, состояние UNKNOWN + reconciliation, fill раньше ACK, dedup по trade ID, нет регресса статуса | M09 |
| BN3 | Кошелёк и вывод | −55% загрузки портфеля на 500 активах (≈2.2s → ~1.0s) | инкрементальная индексация балансов, generation checks против stale quotes, freeze параметров вывода, сервер перепроверяет | M09 |
| BN4 | P2P escrow и чат | результат = консистентное восстановление, не latency | серверное состояние сделки, client ID + server ID сообщений, overlap при reconnect + dedup, сделка перезагружается отдельно от чата | M09 |
| BN5 | Shell для 3 команд | initial JS 620KB → 295KB (−52%); TTM −30% (issue/release timestamps) | Module Federation, typed mount/unmount, schema version, manifest pinning, Error Boundary + timeout, shared UI lib с exact decimals, contract tests | M10 |

## Mews — Complex UI & Data

| ID | Кейс | Метрика (граница факта) | Механизмы | Модуль |
|---|---|---|---|---|
| ME1 | Таймлайн 250×90 | React commit 485ms → 11.4ms; heap 184MB → 52MB; задача ресепшена 14.2 → 5.8 мин (−59%, 50 броней) | 2D DOM virtualization, normalized Redux + Reselect, утечка detached DOM (моя ошибка, STAR 4), optimistic + `expectedVersion`, GiST overlap | M06 (+M02) |
| ME2 | Checkout и pricing API | 1.42s → 310ms при 80 RPS; оплата 61.8% → 68.2% (+6.4 п.п., совместный релиз) | серверный quote с TTL 15 мин, HELD-резерв, generation ID на клиенте, webhook inbox, поздняя оплата → компенсация, деньги в minor units | M03, M07 |
| ME3 | Импорт 713k строк и отчёты | main thread 1,840ms → 38ms; heap 412MB → 64MB; глубокая страница 1,680ms → 145ms на 100k записей | Web Worker, батчи по 5,000, lazy conversion, чанки с checksum, keyset `(business_date, entry_id)` + составной B-tree | M07, M04 |

## Поведенческие истории (STAR) и дизайн-раунды

| ID | Суть в одну строку | Урок («What I changed») | Модуль |
|---|---|---|---|
| STAR 1 | Провайдер замедлился → транзакции держали соединения → пул лёг, хотя PostgreSQL простаивал | Прежде чем увеличивать пул — смотри, **чего ждут** соединения | **M01** |
| STAR 2 | «Живая» AI-заметка = ~20x повторного input → прототип и логи токенов | Скрытый cost cliff показываю прототипом с цифрами | M11 |
| STAR 3 | RAG + voice к дедлайну без новой vector DB и agent framework | Инфраструктуру можно отложить; проверки доступа, цитат и транзакционность — нет | M12, M13 |
| STAR 4 | Мой drag handler держал detached DOM + тихие перезаписи | Cleanup слушателей и конкурентные правки — проверки дня 1 | M06 |
| STAR 5 | 3 команды приняли общий shell без формальной власти | Живое демо отказа и отката > слайды | M10 |
| STAR 6 | Учить паттерну отказа, а не повторять комментарии | Чеклист должен читаться за 30 секунд | M05, M14 |
| Design A | Бронирование и платежи | Сущности: resource_calendar, booking/occupancy, command_request, payment_operation/inbox, outbox_event/delivery_job | M01–M03, M14 |
| Design B | Real-time торговый терминал | market projection, price level, order intent, order/fill | M08–M09, M14 |
| Design C | Production RAG и voice AI | SourceDocument/EvidenceSpan, PatientSummary, AiJob/ModelRun, ToolOperation, DeletionTombstone | M11–M13, M14 |

## Красные линии на интервью

- Не говорить «exactly once» про сеть. Говорить: attempts at-least-once, эффект один — благодаря уникальным ключам и контракту получателя.
- Не приписывать себе matching engine Binance, общий вклад в конверсию и вклад SSR в +14%.
- 20.5x — про повторную input-работу, не про весь счёт за AI.
- Structured Outputs = структурный контракт, не защита от галлюцинаций.
- Если метрики нет в этой таблице — её нет. Агент не придумывает новые цифры о моём опыте.
