import { useEffect } from "react";

/** Closes a dialog or popup with Esc while it is mounted (checklist: «Esc закрывает попапы»). */
export function useEscape(onClose: () => void, active = true) {
  useEffect(() => {
    if (!active) return;
    const handle = (event: KeyboardEvent) => { if (event.key === "Escape" && !event.defaultPrevented) onClose(); };
    document.addEventListener("keydown", handle);
    return () => document.removeEventListener("keydown", handle);
  }, [onClose, active]);
}