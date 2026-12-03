import { useState } from "react";
import { Button, Card, EmptyState, Pill, Segmented, Tabs } from "./index.tsx";
import "../theme/fonts-v2.css";
import "../theme/tokens-v2.css";
import "./kit.css";

const choices = [{ value: "one", label: "Первый" }, { value: "two", label: "Второй" }];
export function KitPage() {
  const [segment, setSegment] = useState("one");
  const [tab, setTab] = useState("one");
  return <main className="bo2 bo2-kit" data-theme="dark">
    <h1>Компоненты design v2</h1>
    <Card><h2>Кнопки</h2><div className="bo2-kit-row"><Button variant="primary">Основная</Button><Button>Обычная</Button><Button variant="ghost">Без фона</Button><Button variant="danger">Удалить</Button><Button small>Малая</Button><Button disabled>Недоступна</Button></div></Card>
    <Card><h2>Выбор</h2><Segmented options={choices} value={segment} onChange={setSegment} /><Tabs options={choices} value={tab} onChange={setTab} /></Card>
    <Card><h2>Статусы</h2><div className="bo2-kit-row"><Pill tone="ok">Норма</Pill><Pill tone="risk">Проблема</Pill><Pill tone="info">Информация</Pill><Pill tone="mute">Нет данных</Pill><Pill tone="warn">Изменено</Pill></div></Card>
    <Card><h2>Пустое состояние</h2><EmptyState>Ничего не найдено</EmptyState></Card>
  </main>;
}
