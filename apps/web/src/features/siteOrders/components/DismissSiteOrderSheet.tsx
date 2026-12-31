import { useState } from "react";
import { Button, Field, Sheet, Textarea } from "../../../ui-kit/index.ts";

/** The server's own limits, so the button is only active when the request can succeed. */
const MIN_REASON = 3, MAX_REASON = 1_000;

/** Mount it only while it is open, so that a reason never carries over to another order. */
export function DismissSiteOrderSheet({ busy, onConfirm, onClose }: { busy: boolean; onConfirm: (reason: string) => void; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const value = reason.trim();
  return <Sheet open title="Отклонить заявку?" onClose={onClose}>
    <div className="stack">
      <p>Отклонённую заявку нельзя вернуть в работу. Клиент сообщения не получит.</p>
      <Field label="Причина"><Textarea autoFocus maxLength={MAX_REASON} value={reason} onChange={event => setReason(event.target.value)} /></Field>
      <div className="row">
        <Button variant="danger" disabled={busy || value.length < MIN_REASON} onClick={() => onConfirm(value)}>Отклонить заявку</Button>
        <Button variant="secondary" disabled={busy} onClick={onClose}>Отмена</Button>
      </div>
    </div>
  </Sheet>;
}
