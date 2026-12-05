import { SuppliesPage as SuppliesScreen } from "../../features/supplies/SuppliesPage.tsx";
import { LegacyApp } from "../ui/LegacyApp.tsx";

/** Stock, reorder list, movements and settings of consumables hosted in the v2 shell. */
export function SuppliesPage() {
  return <LegacyApp><SuppliesScreen /></LegacyApp>;
}
