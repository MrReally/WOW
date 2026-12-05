import { createContext, useContext, type ReactNode } from "react";
import { useNavigate, type NavigateOptions } from "react-router-dom";

/** Maps a legacy absolute path to where it lives in the host app; identity for the old mobile app. */
const LegacyNavContext = createContext<(path: string) => string>(path => path);

export function LegacyNavProvider({ resolve, children }: { resolve: (path: string) => string; children: ReactNode }) {
  return <LegacyNavContext.Provider value={resolve}>{children}</LegacyNavContext.Provider>;
}

/** Drop-in for `useNavigate` in screens that are shown both in the old app and inside the v2 shell. */
export function useLegacyNavigate() {
  const navigate = useNavigate();
  const resolve = useContext(LegacyNavContext);
  return (to: string | number, options?: NavigateOptions) => typeof to === "number" ? navigate(to) : navigate(resolve(to), options);
}
