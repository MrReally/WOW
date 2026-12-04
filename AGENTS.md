# SEVER App — contributor & agent guide

Read this before changing code. The whole value of this codebase is that any
module or screen can be rewritten without touching the rest — keep it that way.

## Integration API documentation

`docs/site-order-api.md` is the maintained reference for site-to-SEVER order
integration. Any agent changing a route, DTO, authentication rule, permission,
project/client/reservation/estimate behavior, or integration mechanism described
there MUST update that document in the same change. Check its current-state
claims and examples against the implementation; distinguish shipped endpoints
from proposed ones. A change to this mechanism is incomplete while the document
is stale.

## Layout

- `packages/contracts` — the ONLY shared surface between modules and between
  backend/frontend. DTOs, service interfaces, domain events. Change here =
  changing a public contract; treat breaking changes like a real API version.
- `apps/api` — modular monolith. One folder per module under `src/modules/`.
- `apps/web` — `ui-kit` / `features` / `app`.

## Backend rules

- **Schema-per-module.** A module's SQL only touches its own schema. No
  cross-schema JOINs or foreign keys. Reference other modules by opaque ID only.
- **No deep cross-module imports.** A module may import `@sever/contracts` and
  nothing from another module's folder. Wiring happens only in
  `src/registry.ts` (composition root). Enforced by `pnpm boundaries`.
- **Events for side effects across modules** — publish/subscribe on
  `core/eventBus.ts`. Don't reach into another service to cause a side effect.
- **Append-only journal.** Never UPDATE/DELETE `equipment.journal`.
- **FX is frozen.** A transaction stores `fxRateToEUR` + `amountEUR` at creation
  and is never recalculated.
- **Conflicts don't block.** They create a `Problem` (visible in Apex).
- A new module = folder with `migration.ts`, `service.ts`, `routes.ts`,
  `index.ts` (factory returning `SeverModule`), and its types in
  `@sever/contracts`. Register it in `registry.ts`.

## Frontend rules

- **hooks ≠ components.** Data + commands live in `features/<x>/hooks.ts`
  (TanStack Query). Components are presentational and get ready state + callbacks.
- **No business logic in components.**
- **Redesign = tokens + components only.** `ui-kit/tokens.css` and
  `ui-kit/components.css` hold all visual decisions. Don't hardcode colors.
- Russian UI labels map from stable English contract codes in `lib/labels.ts`.
- Platform differences (Telegram vs PWA) live only in `app/platform/`.

## Commands

```bash
pnpm install
bash scripts/dev-setup.sh        # starts Postgres (docker or local), migrates
pnpm api:dev / pnpm web:dev
pnpm -r lint                     # typecheck all
pnpm --filter @sever/api test    # requires isolated TEST_DATABASE_URL and SEVER_TEST_PGDATA
pnpm boundaries                  # module boundary check
```

Application `DATABASE_URL` defaults to `postgres://sever:sever@localhost:5432/sever`.
For Windows tests use `scripts/agent/verify-change.ps1 -Level Full`, which
starts and verifies a separate test cluster and sets both test variables.

## Do / don't

- DO add behavior behind the existing contract; DON'T widen a module's public
  surface unless the neighbor genuinely needs it.
- DO keep migrations idempotent (`IF NOT EXISTS`).
- DON'T introduce an ORM client shared across modules — it would couple schemas.
- DON'T add a cross-schema query to "save a round trip"; call the other module's
  service instead.


## Design v2 (новый десктопный интерфейс)

Работа над новым десктопным интерфейсом идёт по пакету `docs/design-v2/`. Перед любой задачей по design v2 прочитай `docs/design-v2/README.md` и файлы, на которые он ссылается.

Правила:

- Эталон — прототип в `docs/design-v2/design/prototype/` и скриншоты в `docs/design-v2/design/screens/`. Не выдумывай раскладку, цвета, тексты и поведение. Если чего-то нет в эталоне и спецификации — спроси владельца, а не решай сам.
- Решения из `docs/design-v2/spec/00-decisions.md` не пересматривай.
- Все тексты интерфейса — по-русски, как в прототипе, через i18n (`apps/web/src/app/i18n.tsx`), ключи RU обязательны, EN/SR — можно временно равными RU с пометкой TODO.
- Новый интерфейс живёт под `/backoffice` и полностью заменяет старый backoffice. Мобильный интерфейс (< 1200 px) и Telegram Mini App не трогать.
- Данные — только через существующие модули API и `@sever/contracts`. Новые эндпоинты — по `spec/05-backend.md`, с проверкой прав (`requirePermission`) и тестами.
- Границы модулей (`pnpm boundaries`) не нарушать: агрегаты между модулями — через сервисные контракты, без cross-schema JOIN.
- Каждый PR: `pnpm lint`, `pnpm test`, `pnpm build`, Playwright-скриншоты затронутых экранов + сравнение с эталоном (см. `spec/06-plan-and-acceptance.md`). В описании PR — скриншот «эталон / результат» для каждого экрана.
- Ветка: работа от `github/master` (по договорённости с владельцем допускается пуш прямо в `master` после зелёных проверок). Не трогать `delivery/site-integration` и её незакоммиченные изменения.
- Проверка на боевом сервере — только по `spec/07-prod-testing.md`: существующие данные не менять.


Краткое текущее состояние и следующий шаг по design v2 веди в `docs/design-v2/STATUS.md`: прочитай его перед работой и обновляй соответствующие строки после завершённого шага, без накопления истории. Подробности и доказательства остаются в `docs/design-v2/REPORT.md`.
