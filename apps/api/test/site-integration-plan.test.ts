import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { SiteWebhookPayloadDTO } from "@sever/contracts/site-integration";
import { APPROVED_SITE_MAPPING_DIGESTS } from "../src/modules/siteIntegration/approvedCatalog.js";
import { canonicalDigest } from "../src/modules/siteIntegration/canonicalJson.js";
import { buildSiteImportPlan, SiteReviewError, type PublishedMapping } from "../src/modules/siteIntegration/importPlan.js";

const approved = JSON.parse(readFileSync(new URL("../../../docs/site-integration/source-materials/SEVER_site_mapping_FINAL_52_2026-11-18.json", import.meta.url), "utf8")) as {
  mappings: Array<{ siteProductId: string; components: Array<Record<string, unknown>> }>;
};

/** What loadPublishedMappings returns after the approved loader stored the document. */
function published(): Map<string, PublishedMapping> {
  return new Map(approved.mappings.map(mapping => [mapping.siteProductId, {
    siteProductId: mapping.siteProductId, versionId: `version-${mapping.siteProductId}`, version: 1, sourceDocument: structuredClone(mapping),
    components: mapping.components.map((component, index) => ({
      componentKey: `${index + 1}:${component.targetKind}:${component.targetId}`,
      targetKind: component.targetKind, targetId: component.targetId, contractorId: component.contractorId ?? null,
      qtyPerSiteUnit: component.qtyPerSiteUnit, countingUnit: component.countingUnit,
      representedPhysicalQtyPerCatalogUnit: component.representedPhysicalQtyPerCatalogUnit ?? null,
      catalogEntryRepresentsBundle: component.catalogEntryRepresentsBundle ?? false,
    })) as PublishedMapping["components"],
  }]));
}

const item = (id: string, qty: number, pricePerDay: number) => ({ id, name: { sr: id, ru: id, en: id }, qty, pricePerDay });
function order(change: (payload: SiteWebhookPayloadDTO) => void = () => undefined): SiteWebhookPayloadDTO {
  const payload: SiteWebhookPayloadDTO = {
    id: "ord_plan", event: "order.created", createdAt: "2026-11-08T12:00:00Z", source: "test", lang: "ru",
    items: [item("behringer-x32", 1, 50), item("shure-sm58", 2, 7)],
    rental: { start: "2026-11-20", end: "2026-11-22", pickupTime: "10:00", returnTime: "10:00", days: 2, discountPercent: 0 },
    totals: { perDay: 64, total: 128, currency: "EUR" },
    delivery: { type: "delivery", address: "Knez Mihailova 1, Beograd" },
    customer: { name: "Иван", telegram: "@ivan", phone: "+381 60 1234567", instagram: "@Ivan.Events", other: "", preferred: ["whatsapp"] },
  };
  change(payload);
  return payload;
}
function reviewOf(change: (payload: SiteWebhookPayloadDTO) => void, mappings = published()) {
  try { buildSiteImportPlan(order(change), mappings); }
  catch (error) {
    if (error instanceof SiteReviewError) return [error.reason, error.diagnostic];
    throw error;
  }
  return null;
}

describe("R4 site import plan", () => {
  it("pins exactly the approved 52 mappings and 53 components", () => {
    expect([...APPROVED_SITE_MAPPING_DIGESTS]).toEqual(approved.mappings.map(mapping => [mapping.siteProductId, canonicalDigest(mapping)]));
    expect(APPROVED_SITE_MAPPING_DIGESTS.size).toBe(52);
    expect(approved.mappings.flatMap(mapping => mapping.components)).toHaveLength(53);
  });

  it("plans every approved product with its exact targets and multipliers", () => {
    for (const mapping of approved.mappings) {
      const plan = buildSiteImportPlan(order(payload => { payload.items = [item(mapping.siteProductId, 3, 1)]; payload.totals = { perDay: 3, total: 6, currency: "EUR" }; }), published());
      expect(plan.draft.equipment.map(row => [row.targetKind, row.targetId, row.contractorId, row.requestedQuantity]))
        .toEqual(mapping.components.map(row => [row.targetKind, row.targetId, row.contractorId ?? null, 3 * Number(row.qtyPerSiteUnit)]));
    }
  });

  it("keeps one signed price for a multi-component line and uses the signed price, not the catalog price", () => {
    const plan = buildSiteImportPlan(order(payload => { payload.items = [item("akg-sr40-ht40", 2, 12.35)]; payload.totals = { perDay: 24.7, total: 49.4, currency: "EUR" }; }), published());
    expect(plan.draft.equipment).toHaveLength(2);
    expect(plan.quote.lines).toEqual([expect.objectContaining({ lineId: "1:akg-sr40-ht40", unitDailyPrice: "12.35", dailyTotal: "24.70" })]);
    expect(plan.quote).toMatchObject({ subtotal: "49.40", discountType: "none", discountValue: "0.00", quotedTotal: "49.40" });
    expect(JSON.stringify(plan.draft)).not.toMatch(/price|total/i);
  });

  it("calculates discounts in integer cents and leaves an unexplained signed total to review", () => {
    const week = (total: number) => (payload: SiteWebhookPayloadDTO) => {
      payload.items = [item("behringer-x32", 1, 90)];
      payload.rental = { ...payload.rental, end: "2026-11-27", days: 7, discountPercent: 14 };
      payload.totals = { perDay: 90, total, currency: "EUR" };
    };
    expect(buildSiteImportPlan(order(week(541.8)), published()).quote).toMatchObject({ subtotal: "630.00", discountType: "percent", discountValue: "14.00", quotedTotal: "541.80" });
    expect(reviewOf(week(540))).toEqual(["invalid_quote", "total_mismatch"]);
    // 0.1 + 0.2 style prices must not drift.
    expect(buildSiteImportPlan(order(payload => { payload.items = [item("shure-sm58", 1, 0.1), item("shure-sm57", 1, 0.2)]; payload.totals = { perDay: 0.3, total: 0.6, currency: "EUR" }; }), published()).quote.quotedTotal).toBe("0.60");
  });

  it("accepts quantities 1 and 99 and rejects every other quantity or price shape", () => {
    const priced = (qty: number, price: number) => (payload: SiteWebhookPayloadDTO) => { payload.items = [item("shure-sm58", qty, price)]; payload.totals = { perDay: qty * price, total: qty * price * 2, currency: "EUR" }; };
    for (const qty of [1, 99]) expect(reviewOf(priced(qty, 7))).toBeNull();
    expect(reviewOf(priced(1, 0))).toBeNull();
    for (const qty of [0, -1, 1.5, 100]) expect(reviewOf(priced(qty, 7))).toEqual(["invalid_quote", "invalid_quantity"]);
    for (const price of [-1, 1.005, 1e-7, 1e21, 1_000_001]) expect(reviewOf(priced(1, price))).toEqual(["invalid_quote", "invalid_unit_price"]);
    expect(reviewOf(payload => { payload.totals.perDay = 65; })).toEqual(["invalid_quote", "daily_total_mismatch"]);
    expect(reviewOf(payload => { payload.rental.discountPercent = 101; })).toEqual(["invalid_quote", "invalid_discount"]);
    expect(reviewOf(payload => { payload.rental.days = 0; })).toEqual(["invalid_quote", "invalid_rental_days"]);
  });

  it("resolves Belgrade time, accepts both day counts across DST and reviews impossible times", () => {
    expect(buildSiteImportPlan(order(), published()).draft).toMatchObject({ startsAt: "2026-11-20T09:00:00.000Z", endsAt: "2026-11-22T09:00:00.000Z", rentalDays: 2 });
    // 24-25 October 2026 lasts 25 hours: 1 wall-clock day or 2 started 24-hour periods.
    const autumn = (days: number) => (payload: SiteWebhookPayloadDTO) => { payload.rental = { ...payload.rental, start: "2026-10-24", end: "2026-10-25", days }; payload.totals.total = 64 * days; };
    expect(reviewOf(autumn(1))).toBeNull();
    expect(reviewOf(autumn(2))).toBeNull();
    expect(reviewOf(autumn(3))).toEqual(["invalid_quote", "rental_days_mismatch"]);
    const at = (start: string, pickupTime: string, end: string) => (payload: SiteWebhookPayloadDTO) => { payload.rental = { ...payload.rental, start, pickupTime, end }; };
    expect(reviewOf(at("2026-03-29", "02:30", "2026-03-31"))).toEqual(["invalid_local_datetime", "pickup_time_unresolved"]);
    expect(reviewOf(at("2026-10-25", "02:30", "2026-10-27"))).toEqual(["ambiguous_local_datetime", "pickup_time_unresolved"]);
    expect(reviewOf(at("2026-11-22", "10:00", "2026-11-22"))).toEqual(["invalid_local_datetime", "return_not_after_pickup"]);
  });

  it("reviews unknown, unpublished, altered or repeated products instead of guessing", () => {
    expect(reviewOf(payload => { payload.items[0]!.id = "not-approved"; })).toEqual(["unknown_product", "unknown_product_mapping"]);
    const missing = published(); missing.delete("behringer-x32");
    expect(reviewOf(() => undefined, missing)).toEqual(["unknown_product", "unknown_product_mapping"]);
    // A published row for a product outside the approved file is not enough.
    const extra = published(); extra.set("extra", { ...extra.get("behringer-x32")!, siteProductId: "extra" });
    expect(reviewOf(payload => { payload.items[0]!.id = "extra"; }, extra)).toEqual(["unknown_product", "unknown_product_mapping"]);
    const document = published(); (document.get("behringer-x32")!.sourceDocument as { siteName: string }).siteName = "changed";
    expect(reviewOf(() => undefined, document)).toEqual(["ambiguous_product_mapping", "mapping_differs_from_approved"]);
    const multiplier = published(); multiplier.get("behringer-x32")!.components[0]!.qtyPerSiteUnit = 2;
    expect(reviewOf(() => undefined, multiplier)).toEqual(["ambiguous_product_mapping", "mapping_differs_from_approved"]);
    expect(reviewOf(payload => { payload.items = [item("behringer-x32", 1, 50), item("behringer-x32", 1, 14)]; })).toEqual(["manual_review_required", "repeated_product_line"]);
  });

  it("derives identities only from unambiguous contacts and keeps the rest as text", () => {
    const client = buildSiteImportPlan(order(), published()).draft.client;
    expect(client).toMatchObject({ name: "Иван", phone: { normalizedValue: "+381601234567", originalValue: "+381 60 1234567" }, instagram: { normalizedValue: "ivan.events", originalValue: "@Ivan.Events" } });
    expect(client.contacts).toBe("Телефон: +381 60 1234567; Telegram: @ivan; Instagram: @Ivan.Events; Связь: whatsapp");
    for (const phone of ["060 1234567", "381601234567", "not a phone"]) {
      expect(buildSiteImportPlan(order(payload => { payload.customer.phone = phone; }), published()).draft.client.phone).toBeNull();
    }
    expect(reviewOf(payload => { payload.customer = { ...payload.customer, phone: "", telegram: "", instagram: " ", other: "" }; })).toEqual(["manual_review_required", "missing_contact"]);
    expect(reviewOf(payload => { payload.customer.name = "  "; })).toEqual(["manual_review_required", "invalid_customer_name"]);
  });

  it("maps delivery to the service mode and requires a delivery address", () => {
    expect(buildSiteImportPlan(order(), published())).toMatchObject({ draft: { serviceMode: "dry_rental_delivery" }, delivery: { type: "delivery", address: "Knez Mihailova 1, Beograd" } });
    expect(buildSiteImportPlan(order(payload => { payload.delivery = { type: "pickup", address: "" }; }), published()).draft.serviceMode).toBe("dry_rental_pickup");
    expect(reviewOf(payload => { payload.delivery.address = " "; })).toEqual(["manual_review_required", "missing_delivery_address"]);
  });
});
