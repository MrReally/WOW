// @vitest-environment jsdom
import { render, fireEvent, waitFor } from "@testing-library/react";
import { it, expect, vi } from "vitest";
import { ProjectPrintTab } from "./ProjectPrintTab.tsx";

vi.mock("../../app/i18n.tsx", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock("../../app/session.ts", () => ({ useSession: () => ({ can: () => true }) }));
vi.mock("../../lib/fixtureMode.ts", () => ({ FIXTURE_MODE: false }));
const fixture = vi.hoisted(() => ({ empty: false }));
vi.mock("../../features/finance/hooks.ts", () => ({
  useInvoiceCompanySettings: () => ({}),
  useInvoiceVersions: () => ({ data: [{ number: "TEST", totalEUR: fixture.empty ? 0 : 2058.75, currency: "EUR",
    lines: fixture.empty ? [] : [62.5, 137.5, 218.75, 1640].map((priceEUR, id) => ({ priceEUR, id, name: "Test", count: "1" })) }] }),
}));
vi.mock("../../lib/api.ts", () => ({ authenticatedFetch: vi.fn(async () => new Response("PDF")) }));

it("preserves cents in print preview and starts the download", async () => {
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  URL.createObjectURL = () => "blob:test";
  URL.revokeObjectURL = () => {};
  const { container } = render(<ProjectPrintTab project={{ id: "test" } as never} />);
  for (const value of ["62,5", "137,5", "218,75", "2058,75"]) {
    expect(container.textContent?.replace(/\s/g, "")).toContain(value);
  }
  fireEvent.click(container.querySelector("button")!);
  await waitFor(() => expect(click).toHaveBeenCalled());
});

it("shows the zero total on the single empty sheet", () => {
  fixture.empty = true;
  try {
    const { container } = render(<ProjectPrintTab project={{ id: "test" } as never} />);
    expect(container.querySelector(".bo2-print-total")?.textContent).toBe("Итого: 0 €");
  } finally {
    fixture.empty = false;
  }
});
