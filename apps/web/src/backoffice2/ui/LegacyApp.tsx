import type { ReactNode } from "react";
import { LegacyNavProvider } from "../../lib/legacyNav.tsx";
import "./legacy-app.css";

const BASE = "/backoffice-v2";

/** Where a legacy absolute path lives in v2. Paths without a v2 twin stay under the v2 prefix so nobody leaves the shell. */
export function legacyPath(path: string): string {
  const [pathname = "", search = ""] = path.split("?");
  const suffix = search ? `?${search}` : "";
  const project = /^\/projects\/([^/]+)(?:\/(plan|invoice))?\/?$/.exec(pathname);
  if (project) return `${BASE}/projects/${project[1]}${project[2] === "plan" ? "?tab=stage" : project[2] === "invoice" ? "?tab=proposal" : ""}`;
  if (pathname.startsWith("/warehouse/units/")) return `${BASE}${pathname}`;
  if (pathname.startsWith("/warehouse")) return `${BASE}/warehouse`;
  if (pathname === "/crew") return `${BASE}/people`;
  return `${BASE}${pathname}${suffix}`;
}

/** Hosts finished legacy screens inside the v2 shell: their links are rewritten to v2 URLs. */
export function LegacyApp({ children }: { children: ReactNode }) {
  return <LegacyNavProvider resolve={legacyPath}><div className="sever bo2-legacy" data-theme="dark">{children}</div></LegacyNavProvider>;
}
