# «Сегодня» — дерево экрана и источники данных

Маршрут: `/backoffice-v2` (`BackofficeShell` → `TodayPage`). Режим `?fixture=demo` — только чтение, «сейчас» = 10 июн 2026 10:40 (Europe/Belgrade).

```
BackofficeShell                                   shell/BackofficeShell.tsx, shell.css
├─ aside.bo2-nav                                  логотип, группы «Работа / Учёт / Справочники», бейджи, пользователь
│   └─ бейджи (производные): Сегодня = число непройденных чипов готовности (B1.readiness),
│      Склад = B1.directions.warehouse.count, Люди = B1.directions.people.count,
│      Расходники = число позиций /api/supplies/stock с needsReorder
└─ .bo2-main
   ├─ header.bo2-top   «Сегодня · планёрка» · поиск (⌘K) · колокольчик (счётчик непрочитанных) · «Ср 10 июн · 10:40»
   └─ main.bo2-content.is-flush
      └─ TodayPage                                 pages/TodayPage.tsx, today.css
         ├─ .bo2-today-main (левая колонка)
         │   ├─ section.bo2-hero
         │   │   ├─ .bo2-hero-eyebrow             «SEVER / OPS · СР 10 ИЮН · 10:40»
         │   │   ├─ .bo2-dirs → Direction ×4      B1.directions.{projects,warehouse,people,money}
         │   │   │     клик → ref первого item; hover/focus → всплывающий список items (01b)
         │   │   │     count = 0 или state = ok → галочка ✓ (блок остаётся)
         │   │   ├─ .bo2-hero-next                B1.nextProject.title · when
         │   │   ├─ .bo2-chips → Readiness ×N     B1.readiness (label, value, ok, tip → title)
         │   │   ├─ .bo2-hero-actions             «К окну разгрузки» → nextProject.primaryAction.ref;
         │   │   │                                «Проверить доступность» → /backoffice-v2/resources
         │   │   └─ .bo2-hero-art                 HeroCaseSvg.ts (каркасный кейс, анимация draw/star) + «TECH PROD»
         │   ├─ .bo2-qas → QuickCard ×4           Доступность, Новый проект + B6 (две карточки)
         │   └─ ProfitCard                        B2 GET /api/finance/profit-series (нужно finance.view)
         │       ├─ ‹ › · кнопка периода (календарь 01c) · Д Н М Г П
         │       ├─ «за период» · сумма · «+81% к прошлому месяцу»
         │       └─ .bo2-chart: SVG 900×176, точки, подписи («· идёт» у последней), тултип
         └─ aside.bo2-today-side (420 px)
             ├─ «Ближайшие события» · «10–19 июн»  Event ×N      B1.events; пусто → «Нет событий на 10 дней»
             └─ «Последние действия»               ActivityRow ×N B7 GET /api/activity?limit=10; пусто → «Пока нет действий»
```

## Логика вне компонентов

| Файл | Что |
| --- | --- |
| `hooks/today.ts` | `useTodaySummary` (B1), `useQuickActions` (B6), `useActivity` (B7), `useProfitPeriod` (B2), `todayRefLink` (ref → URL) |
| `hooks/profitPeriod.ts` | период (День/Неделя/Месяц/Год/Произвольный), шаг ‹ ›, корзины, дельта, геометрия графика, месяц календаря. Тесты: `profitPeriod.test.ts` |
| `lib/fixtureMode.ts` | `?fixture=demo`: ответы из `fixtures/today.json`; B2 считается из `fixtures/profit-daily.json` той же функцией `buildProfitSeries` (`@sever/contracts`), что и на сервере |

## Бэкенд (`apps/api/src/modules/apex/today.ts`, `finance/service.ts`)

| Эндпоинт | Ответ |
| --- | --- |
| B1 `GET /api/today` | `directions`, `nextProject`, `readiness`, `events` (10 дней) |
| B2 `GET /api/finance/profit-series` | `points`, `total`, `previousTotal`; корзины день/неделя/месяц по суткам Europe/Belgrade |
| B6 `GET /api/today/quick-actions` | до двух карточек по правилам из spec/05 |
| B7 `GET /api/activity` | журнал действий, `actor` и `kind` |
