# Экран 52 — Финансы · Долги

Viewport: 1440×900. Общая оболочка: sidebar 200 px, topbar 48 px, рабочая область с отступом 16 px.

## Дерево блоков

- `main` рабочей области финансов
  - action row: «Экспорт CSV», «+ Операция»
  - card «Долги клиентов»
    - header: название + итог `10 863 €`
    - column header: проект / выставлено / оплачено / долг / срок / действие
    - 4 project rows; secondary line is client name
  - card «Наши обязательства: подрядчики и команда»
    - header + итог `2 627 €`
    - 4 payable rows with kind pill, due date, amount, action

## Data mapping

Demo values are in `apps/web/src/backoffice2/fixtures/52-finance-debts.json`. Real client totals come from `/api/billing/client-debts`, contractor totals from `/api/contractor-debts`; project/client and contractor labels are resolved through existing read-only directory APIs. Missing due dates/details in the current DTO are rendered as `—` rather than invented.

The repeated horizontal finance tabs from the reference are intentionally omitted because the v2 sidebar already provides the same navigation.
