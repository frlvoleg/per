# Engineering Mastery Platform

Одна production-like песочница-монорепо для прокачки от Junior до Senior / Staff / Principal / CTO на **собственных** кейсах: Docplanner (booking, payments, Applied AI), Binance (high-load real-time frontend), Mews (сложный UI и данные).

Каждый модуль = реальная подсистема: **лекция** → **сломанный старт, который видно одной командой** → **лестница 8–10 задач руками** → **сценарий-экзамен** → **защита кейса на интервью (RU/EN)**.

## Быстрый старт (Windows / macOS / Linux, Node ≥ 22)

```bash
npm install
npm run db:start                 # PostgreSQL без Docker (или: docker compose up -d)
cd modules/01-pool-outbox
npm run repro                    # увидеть инцидент STAR 1 своими глазами
npm run ladder                   # лестница задач модуля и следующий шаг
```

## Где что

| Путь | Что это |
|---|---|
| [AGENTS.md](AGENTS.md) | Правила для любого кодинг-агента (ментор, а не решатель) |
| [.agents/skills/](.agents/skills) | Скиллы: `lego-lecturer`, `lab-builder-and-reviewer`, `algo-livecoding-coach`, `interview-bar-raiser` |
| [curriculum/ROADMAP.md](curriculum/ROADMAP.md) | 14 модулей, привязка к кейсам DC/BN/ME, STAR, Design A–C и уровням |
| [curriculum/ALGO_TRACK.md](curriculum/ALGO_TRACK.md) | Ежедневные алгоритмы и инженерный live coding |
| [state/LEARNER_STATE.yaml](state/LEARNER_STATE.yaml) | Живой трекер: модуль, ступени, слабые места, streak, готовность |
| [docs/CASE_MAP.md](docs/CASE_MAP.md) | Кейсы опыта и границы фактов/метрик |
| [modules/01-pool-outbox](modules/01-pool-outbox) | M01: пул соединений, транзакции, Transactional Outbox |
| [packages/fake-providers](packages/fake-providers) | Локальные детерминированные провайдеры с управляемыми сбоями |
| [tracks/algo](tracks/algo) | Код задач алгоритмического трека (`npm run algo -- a01`) |
