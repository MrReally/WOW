import { useEffect, useRef, useState } from "react";
import { Button, Sheet } from "../../ui-kit/index.ts";
import type { ConfirmedReturn } from "./warehouseReturnConfirmation.ts";

// A cancellation is a presentation preference only; no project or warehouse write.
const dismissedInMemory = new Map<string, string>();
const storageKey = (userId: string, projectId: string) => `sever.warehouse-return-prompt.v1:${userId}:${projectId}`;
function wasDismissed(key: string, signature: string) {
  if (dismissedInMemory.get(key) === signature) return true;
  try { return localStorage.getItem(key) === signature; } catch { return false; }
}
function rememberDismissal(key: string, signature: string) {
  dismissedInMemory.set(key, signature);
  try { localStorage.setItem(key, signature); } catch { /* no storage: current session still suppresses it */ }
}

export function WarehouseTurnoverPrompt({ projectId, userId, completion, pending, error, onComplete }: {
  projectId: string;
  userId: string;
  completion: ConfirmedReturn;
  pending: boolean;
  error: unknown;
  onComplete: () => void;
}) {
  const seenIncomplete = useRef(false);
  const [visible, setVisible] = useState<string | null>(null);
  const key = storageKey(userId, projectId);
  useEffect(() => {
    if (completion === null) return;
    if (completion === false) {
      seenIncomplete.current = true;
      setVisible(null);
      return;
    }
    // Do not prompt for an already completed return on entry/reload. Only a newly observed transition counts.
    if (!seenIncomplete.current) return;
    seenIncomplete.current = false;
    if (!wasDismissed(key, completion)) setVisible(completion);
  }, [completion, key]);
  const dismiss = () => {
    if (pending || !visible) return;
    rememberDismissal(key, visible);
    setVisible(null);
  };
  return <Sheet open={visible !== null} title="Всё оборудование возвращено. Завершить складской оборот?" onClose={dismiss}>
    <div className="stack" style={{ padding: "0 var(--space-4) var(--space-4)" }}>
      {!!error && <p role="alert">Не удалось завершить оборот. Повторите попытку.</p>}
      <div className="row">
        <Button block variant="secondary" disabled={pending} onClick={dismiss}>Отмена</Button>
        <Button block disabled={pending || completion !== visible} onClick={onComplete}>Завершить</Button>
      </div>
    </div>
  </Sheet>;
}
