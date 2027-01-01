import type { ReactNode } from "react";
import type { SiteOrderDetailDTO } from "@sever/contracts/site-integration";
import { Button, Card, Chip, StatusBadge } from "../../../ui-kit/index.ts";
import { configuredDate, configuredDateTime } from "../../../lib/dateFormat.ts";
import { eur, siteContactMethodLabel, siteOrderProblem, siteOrderStateLabel, siteOrderStateTone } from "../../../lib/labels.ts";

export interface BookedLine { id: string; name: string; qty: number; note: string | null }
export interface BookedState { status: "no-project" | "loading" | "error" | "ready"; lines: BookedLine[]; planned?: BookedLine[] }

/** The site sends calendar days without a time zone; noon keeps the day the same everywhere. */
export const siteDay = (value: string) => configuredDate(`${value}T12:00:00`);

function Block({ title, chip, hint, children }: { title: string; chip?: ReactNode; hint: string; children: ReactNode }) {
  return <section className="card site-order__block" aria-label={title}>
    <div className="row row--between"><h2 className="card__title">{title}</h2>{chip}</div>
    <p className="card__subtitle">{hint}</p>
    {children}
  </section>;
}
function Line({ title, detail, value }: { title: string; detail?: string | null; value: string }) {
  return <li className="lrow site-order__line"><div><div className="lrow__title">{title}</div>{detail && <div className="lrow__detail">{detail}</div>}</div><strong>{value}</strong></li>;
}

export function SiteOrderView({ order, booked, busy, notice, onRetry, onDismiss, onOpenProject, onPrepare }: {
  order: SiteOrderDetailDTO;
  booked: BookedState;
  busy: boolean;
  notice: string | null;
  onRetry: () => void;
  onDismiss: () => void;
  onPrepare?: () => void;
  /** Absent on the project's own page. */
  onOpenProject?: () => void;
}) {
  const { source, quote, review } = order;
  const contacts = source ? [["Телефон", source.customer.phone], ["Telegram", source.customer.telegram], ["Instagram", source.customer.instagram], ["Другое", source.customer.other]].filter(([, value]) => value) : [];
  return <div className="stack site-order">
    {notice && <p className="card site-order__notice" role="alert">{notice}</p>}
    <Card>
      <div className="row row--between site-order__head">
        <div><p className="card__title">{source?.customer.name || "Данные заявки недоступны"}</p><p className="card__subtitle">Заявка {order.externalOrderId} · получена {configuredDateTime(order.receivedAt)}</p></div>
        <StatusBadge tone={siteOrderStateTone[order.state]}>{siteOrderStateLabel[order.state]}</StatusBadge>
      </div>
      {order.conversion?.converted && <p className="card__subtitle">Перенесено в брони и планы подрядчиков</p>}
      {review.code && <p className="site-order__problem">{siteOrderProblem(review.code)}</p>}
      {(review.canRetry || review.canDismiss || onPrepare || (onOpenProject && order.projectId)) && <div className="row site-order__actions">
        {review.canRetry && <Button disabled={busy} onClick={onRetry}>Повторить проверку</Button>}
        {review.canDismiss && <Button variant="danger" disabled={busy} onClick={onDismiss}>Отклонить</Button>}
        {onPrepare && <Button onClick={onPrepare}>Проверить доступность и перенести</Button>}
        {onOpenProject && order.projectId && <Button variant="secondary" onClick={onOpenProject}>Открыть проект</Button>}
      </div>}
    </Card>

    {source ? <Card>
      <p className="card__title">Клиент и аренда</p>
      <dl className="site-order__facts">
        {contacts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        {source.customer.preferred.length > 0 && <div><dt>Как связаться</dt><dd>{source.customer.preferred.map(method => siteContactMethodLabel[method] ?? method).join(", ")}</dd></div>}
        <div><dt>Получение</dt><dd>{siteDay(source.rental.start)}, {source.rental.pickupTime}</dd></div>
        <div><dt>Возврат</dt><dd>{siteDay(source.rental.end)}, {source.rental.returnTime}</dd></div>
        <div><dt>{source.delivery.type === "delivery" ? "Доставка" : "Самовывоз"}</dt><dd>{source.delivery.address || "—"}</dd></div>
      </dl>
    </Card> : <Card><p className="card__title">Подписанные данные заявки отсутствуют или повреждены</p><p className="card__subtitle">Клиента, состав и суммы показать нельзя: их подлинность не подтверждена.</p></Card>}

    <div className="site-order__blocks">
      <Block title="Расчёт с сайта" hint="Не смета и не счёт" chip={quote && <Chip label={quote.verified ? "Проверен" : "Не проверен"} tone={quote.verified ? "ok" : "warn"} />}>
        {order.quoteHidden ? <p>Нет доступа к суммам</p> : !quote ? <p>Расчёт недоступен</p> : <>
          <ul className="site-order__lines">{quote.lines.map(line => <Line key={line.lineId} title={line.name.ru} detail={`${line.quantity} × ${eur(line.unitDailyPrice)} в день`} value={eur(line.quantity * line.unitDailyPrice)} />)}</ul>
          <dl className="site-order__facts">
            <div><dt>В день</dt><dd>{eur(quote.perDay)}</dd></div>
            <div><dt>Дней аренды</dt><dd>{quote.rentalDays}</dd></div>
            {quote.discountPercent > 0 && <div><dt>Скидка</dt><dd>{quote.discountPercent} %</dd></div>}
            {quote.quoteRule === "sever_checkout_v1" && <div><dt>Правило сайта</dt><dd>{quote.rentalDays >= 28 ? "3/4 стоимости" : quote.rentalDays >= 7 ? "6/7 стоимости (14% в интерфейсе)" : "Полная стоимость"}, округление до евро</dd></div>}
            <div><dt>Итого на сайте</dt><dd><strong>{eur(quote.total)}</strong></dd></div>
          </dl>
        </>}
      </Block>

      <Block title="Запрошено" hint={order.conversion?.converted ? "Исходный состав заявки" : "Пожелание клиента. Оборудование не забронировано"} chip={<Chip label="Не бронь" tone="warn" />}>
        {order.requestedEquipment.length > 0
          ? <ul className="site-order__lines">{order.requestedEquipment.map(item => <Line key={item.id} title={item.name ?? "Позиция недоступна в каталоге"} detail={item.targetKind === "contractor_catalog" ? `Подрядчик: ${item.contractorName ?? "неизвестен"}` : null} value={`${item.requestedQuantity} шт.`} />)}</ul>
          : source ? <ul className="site-order__lines">{source.items.map(item => <Line key={item.lineId} title={item.name.ru} detail="Название с сайта, ещё не сопоставлено с каталогом" value={`${item.quantity} шт.`} />)}</ul>
          : <p>Состав недоступен</p>}
      </Block>

      <Block title="Забронировано" hint="Брони проекта. Заявка сама ничего не бронирует">
        {booked.status === "no-project" ? <p>Проекта ещё нет</p> : booked.status === "loading" ? <p>Загрузка…</p> : booked.status === "error" ? <p>Не удалось загрузить брони</p>
          : booked.lines.length === 0 ? <p>Броней нет</p>
          : <ul className="site-order__lines">{booked.lines.map(line => <Line key={line.id} title={line.name} detail={line.note} value={`${line.qty} шт.`} />)}</ul>}

      </Block>
      {!!booked.planned?.length && <Block title="План подрядчиков" hint="Бронирование у подрядчика не подтверждено"><ul className="site-order__lines">{booked.planned.map(line => <Line key={line.id} title={line.name} value={`${line.qty} шт.`} />)}</ul></Block>}
    </div>

    {order.history.length > 0 && <Card>
      <p className="card__title">История решений</p>
      <ul className="site-order__lines">{order.history.map((entry, index) => <Line key={index} title={entry.action === "retry" ? "Повторная проверка" : "Отклонена"} detail={entry.reason} value={configuredDateTime(entry.at)} />)}</ul>
    </Card>}
  </div>;
}
