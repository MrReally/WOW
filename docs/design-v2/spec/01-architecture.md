# 01. Архитектура встраивания

Опирается на ответы по репозиторию от 2026-12-04 (`apps/web` — React 18 + Vite + TS, react-router 6, обычный CSS с `ui-kit/tokens.css`, React Query 5; `apps/api` — Fastify 4, REST `/api/...`, PostgreSQL 16 schema-per-module, `pg` без ORM; общие типы `@sever/contracts`).

## Ветка и рабочая копия

- Новая ветка от `github/master`: `design-v2/shell`, дальше — по ветке на раздел (`design-v2/resources`, `design-v2/warehouse-docs`, …). Мерж в `master` через PR.
- Рабочую копию `delivery/site-integration` (там незакоммиченная интеграция сайта) **не трогать**. Если нужен её код — ждать, пока владелец её смержит.

## Точка входа и снос старого backoffice (D4)

- Новый интерфейс монтируется по `/backoffice/*`. Доступ — как сейчас, по `backoffice.access` (плюс права на конкретные разделы).
- Пока разделы переносятся, старый backoffice переезжает на `/backoffice-old` (без изменений, ссылка «Старый интерфейс» внизу меню нового), чтобы команда не потеряла функции. Когда все разделы перенесены и проверены — старые экраны (`features/backoffice/*`, `/backoffice-old`, `/backoffice-preview`) удаляются целиком, последним шагом. Переиспользовать из них можно только логику, не раньше чем она перенесена (например, `CableDesigner` → Склад · Кабели).
- `/desktop` и `/desktop/resources` (рабочий стол продакшна, ресурсная матрица) переезжают внутрь нового интерфейса: ресурсная матрица → «Ресурсы», рабочий стол → «Проекты» / «Сегодня». После переноса старые маршруты редиректят на новые.
- Мобильный `AppShell` (< 1200 px) и его маршруты (`/apex`, `/operations`, …) не меняются.

## Маршруты нового интерфейса

| Раздел | Маршрут | Подпункты (query `?tab=`) | Права (существующие) |
|---|---|---|---|
| Сегодня | `/backoffice` | — | `apex.view` |
| Ресурсы | `/backoffice/resources` | — | `projects.view` |
| Проекты | `/backoffice/projects` | `list`, `schedule`, `calendar`, `problems` | `projects.view` |
| Карточка проекта | `/backoffice/projects/:id` | `overview`, `bookings`, `timing`, `crew`, `contractors`, `days`, `estimate`, `proposal`, `print`, `stage` | `projects.view` (+ права вкладок как сейчас) |
| Операции | `/backoffice/operations` | — | `operations.view` |
| Склад | `/backoffice/warehouse` | `overview`, `equipment`, `repair`, `installations`, `cables`, `inventory`, `documents` | `warehouse.view` |
| Документ склада | `/backoffice/warehouse/documents/:id` | — | `warehouse.view` |
| Расходники | `/backoffice/supplies` | `stock`, `buy`, `history`, `thresholds` | `supplies.view` |
| Финансы | `/backoffice/finance` | `summary`, `operations`, `debts`, `accounts`, `payback`, `invoices` | `finance.view` |
| Площадки | `/backoffice/venues` | `places`, `fleet`, `archive` | `venues.*` |
| Подрядчики | `/backoffice/contractors` | `active`, `archive` | как workspace `ctr` |
| Люди | `/backoffice/people` | `people`, `applications`, `deleted` | `people.view` |
| Настройки | `/backoffice/settings/:section` | см. 04-screens | права управления как сейчас |

Вкладка всегда отражается в URL (можно поделиться ссылкой, кнопка «назад» работает). Подсветка подпункта в меню берётся из URL.

## Каркас

- Отдельный компонент `BackofficeShell` (не расширение мобильного `AppShell`): меню 200 px слева, шапка 48 px (заголовок раздела Unbounded 14 px / 500, поиск 340 px, колокольчик, дата-время), контент справа.
- Тема: на корне `data-theme="dark"` и класс `.bo2` — все стили нового интерфейса под этим классом, чтобы не задеть мобильный.
- Меню — из одного массива-описания (id, название, иконка, маршрут, право, подпункты, счётчик-бейдж), фильтруется по `can()` как `workspacesFor`.
- Состояние: React Query для серверных данных (существующий `QueryClient`), локальное — `useState`. Новых глобальных сторов не вводить.
- Плотные реестры (таблицы проектов, операций, документов) — отдельные page-компоненты desktop, не растянутые мобильные sheets.

## Файлы (предлагаемая структура)

```
apps/web/src/backoffice2/
  shell/        BackofficeShell, NavMenu, TopBar, GlobalSearch2
  theme/        tokens-v2.css (из spec/02), fonts (Inter, Unbounded)
  ui/           компоненты из spec/03
  pages/        today, resources, projects, project, operations, warehouse, supplies, finance, venues, contractors, people, settings
  hooks/        обёртки над существующими hooks + новые запросы из spec/05
```

Существующие `features/*/hooks.ts` и `lib/api.ts` переиспользовать, не дублировать запросы.
