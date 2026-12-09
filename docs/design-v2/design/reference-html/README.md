# Эталонные экраны в обычном HTML

Каждый файл здесь — **статичный снимок экрана утверждённого прототипа**: точный DOM и все CSS-правила, как их отрисовал прототип на 1440 × 900. Скриптов нет, файлы открываются в любом браузере двойным щелчком (шрифты Inter / Unbounded / JetBrains Mono подтягиваются с Google Fonts; без интернета будет запасной шрифт).

Это главный эталон. Скриншоты в `../screens/` сделаны с тех же экранов и нужны только для быстрого взгляда.

## Как пользоваться

1. **Смотреть:** открой файл в Chromium в окне 1440 × 900 (или `index.html` — список всех экранов).
2. **Брать значения:** DevTools → выбери элемент → вкладка Computed. Цвета, размеры, отступы, радиусы, тени, шрифты — отсюда, без угадывания по картинке. Многие стили записаны прямо в атрибуте `style` элемента.
3. **Брать разметку:** структура блоков (что во что вложено, порядок, тексты) — образец для React-компонентов. Классы (`.qa`, `.pill`, `.tbl`, `.bk`, …) — те же, что в `design/prototype/*.dc.html`; CSS-правила для них лежат в `<style>` в конце `<head>`. Переносить CSS в `tokens-v2.css` / CSS-модули нового интерфейса можно почти напрямую.
4. **Сверять:** `../tools/visual-diff.mjs` открывает эталон и твой экран рядом, останавливает анимации в конечном кадре, считает долю отличающихся пикселей и список текстов эталона, которых нет на твоём экране. Порядок работы — `../../spec/08-parity-method.md`.

## Что в снимках есть и чего нет

- Есть: раскладка, тексты демо-данных, все цвета и состояния ровно этого момента, анимации (CSS, проигрываются при открытии).
- Нет: поведения. Наведение, клики, календари, попапы не работают — для этого есть отдельные снимки состояний (`01b-…`, `01c-…`, `38-…`) и логика в `design/prototype/*.dc.html` (ищи по тексту кнопки).
- Демо-данные выдуманы. Для сверки экран запускается на фикстурах из `../fixtures/` (режим `?fixture=demo`), где данные совпадают с эталоном. На реальных данных отличаются только числа и названия, не раскладка.
- Служебные атрибуты прототипа (`data-sc-*`, `sc-host`, `dc-root`) переносить не нужно.

## Экраны

| Файл | Маршрут в новом интерфейсе |
|---|---|
| `01-today.html` | `/backoffice` |
| `01b-today-hover-projects.html` | `/backoffice (наведение на «Проекты»)` |
| `01c-today-profit-calendar.html` | `/backoffice (календарь периода прибыли)` |
| `02-resources.html` | `/backoffice/resources` |
| `10-projects-list.html` | `/backoffice/projects?tab=list` |
| `11-projects-schedule.html` | `/backoffice/projects?tab=schedule` |
| `12-projects-calendar.html` | `/backoffice/projects?tab=calendar` |
| `13-projects-problems.html` | `/backoffice/projects?tab=problems` |
| `13b-project-wizard.html` | `/backoffice/projects (мастер нового проекта)` |
| `14-project-overview.html` | `/backoffice/projects/:id?tab=overview` |
| `15-project-bookings.html` | `…?tab=bookings` |
| `16-project-timing.html` | `…?tab=timing` |
| `17-project-crew.html` | `…?tab=crew` |
| `18-project-contractors.html` | `…?tab=contractors` |
| `19a-project-days-zones.html` | `…?tab=days` |
| `19b-project-estimate.html` | `…?tab=estimate` |
| `19c-project-proposal.html` | `…?tab=proposal` |
| `19d-project-print.html` | `…?tab=print` |
| `19e-project-stage-plan.html` | `…?tab=stage` |
| `20-operations.html` | `/backoffice/operations` |
| `30-warehouse-overview.html` | `/backoffice/warehouse?tab=overview` |
| `31-warehouse-equipment.html` | `…?tab=equipment` |
| `32-warehouse-repair.html` | `…?tab=repair` |
| `33-warehouse-installations.html` | `…?tab=installations` |
| `34-warehouse-cables.html` | `…?tab=cables` |
| `35-warehouse-inventory.html` | `…?tab=inventory` |
| `36-warehouse-documents.html` | `…?tab=documents` |
| `37-warehouse-document.html` | `/backoffice/warehouse/documents/:id (черновик ВЫД-0412)` |
| `38-warehouse-document-new-version.html` | `/backoffice/warehouse/documents/:id (новая версия проведённого ВЫД-0405)` |
| `40-supplies.html` | `/backoffice/supplies?tab=stock` |
| `41-supplies-liquid-card.html` | `…?tab=stock + карточка жидкости` |
| `42-supplies-grid-card.html` | `…?tab=stock + карточка штучного расходника` |
| `43-supplies-history.html` | `…?tab=history` |
| `44-supplies-thresholds.html` | `…?tab=thresholds` |
| `50-finance-summary.html` | `/backoffice/finance?tab=summary` |
| `51-finance-operations.html` | `…?tab=operations` |
| `52-finance-debts.html` | `…?tab=debts` |
| `53-finance-accounts.html` | `…?tab=accounts` |
| `54-finance-payback.html` | `…?tab=payback` |
| `55-finance-invoices.html` | `…?tab=invoices` |
| `60-venues.html` | `/backoffice/venues?tab=places` |
| `61-venues-fleet.html` | `…?tab=fleet` |
| `62-contractors.html` | `/backoffice/contractors` |
| `63-contractor-card.html` | `/backoffice/contractors + карточка` |
| `70-people.html` | `/backoffice/people?tab=people` |
| `71-people-applications.html` | `…?tab=applications` |
| `80-settings.html` | `/backoffice/settings/general` |
| `81-settings-roles.html` | `/backoffice/settings/roles` |
| `82-settings-estimate.html` | `/backoffice/settings/estimate` |
| `83-settings-cables.html` | `/backoffice/settings/cables` |