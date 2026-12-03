import type { ReactNode } from "react";

const icons: Record<string, ReactNode> = {
  "": <><circle cx="8" cy="8" r="6"/><path d="M8 4.6V8l2.4 1.6"/></>,
  resources: <path d="M2 4h7M5 8h9M2 12h6"/>,
  projects: <><rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M2 6.5h12M6 6.5V13"/></>,
  operations: <path d="M3 4.5l1.5 1.5L7 3.5M3 10.5l1.5 1.5L7 9.5M9 5h4M9 11h4"/>,
  warehouse: <><path d="M2 5.2L8 2l6 3.2v5.6L8 14l-6-3.2z"/><path d="M2 5.2L8 8.4l6-3.2M8 8.4V14"/></>,
  supplies: <path d="M8 2.5C8 2.5 3.5 7.5 3.5 10a4.5 4.5 0 0 0 9 0C12.5 7.5 8 2.5 8 2.5z"/>,
  finance: <><rect x="2" y="3.5" width="12" height="9" rx="1.5"/><path d="M2 6.5h12"/><circle cx="11" cy="9.8" r=".8"/></>,
  venues: <><path d="M8 14s4.5-4.2 4.5-7.5a4.5 4.5 0 0 0-9 0C3.5 9.8 8 14 8 14z"/><circle cx="8" cy="6.5" r="1.6"/></>,
  contractors: <><rect x="2" y="5" width="12" height="8.5" rx="1.5"/><path d="M6 5V3.5h4V5M2 9h12"/></>,
  people: <><circle cx="6" cy="5.5" r="2.3"/><path d="M2 13c0-2.2 1.8-3.8 4-3.8s4 1.6 4 3.8M10.5 3.6a2.2 2.2 0 0 1 0 4.2M12 9.6c1.2.5 2 1.8 2 3.4"/></>,
  settings: <><circle cx="8" cy="8" r="2.2"/><path d="M8 1.8v2M8 12.2v2M1.8 8h2M12.2 8h2M3.6 3.6l1.4 1.4M11 11l1.4 1.4M3.6 12.4L5 11M11 5l1.4-1.4"/></>,
};
export function NavIcon({ id }: { id: string }) {
  return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">{icons[id]}</svg>;
}
