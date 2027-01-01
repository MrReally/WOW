import type { Pool } from "pg";
import type { Projects } from "@sever/contracts";
import {
  normalizePhoneIdentity,
  resolveEuropeBelgradeLocalDateTime,
  type SiteReviewReason,
  type SiteWebhookPayloadDTO,
} from "@sever/contracts/site-integration";
import { APPROVED_SITE_MAPPING_DIGESTS } from "./approvedCatalog.js";
import { STAGED_SITE_MAPPING_DIGESTS } from "./stagedCatalog.js";
import { canonicalDigest } from "./canonicalJson.js";

const DAY_MS = 86_400_000;
const MAX_PRICE_CENTS = 100_000_000; // 1,000,000.00 EUR per unit and day
const MAX_TOTAL_CENTS = 99_999_999_999_999n; // numeric(14,2)

/** The order is readable but a person has to decide; it is never retried automatically. */
export class SiteReviewError extends Error {
  constructor(public readonly reason: SiteReviewReason, public readonly diagnostic: string) { super(diagnostic); }
}

interface MappingComponent {
  componentKey: string;
  targetKind: "own_model" | "contractor_catalog";
  targetId: string;
  contractorId: string | null;
  qtyPerSiteUnit: number;
  countingUnit: "physical_unit" | "catalog_entry";
  representedPhysicalQtyPerCatalogUnit: number | null;
  catalogEntryRepresentsBundle: boolean;
}

export interface PublishedMapping {
  siteProductId: string;
  versionId: string;
  version: number;
  sourceDocument: unknown;
  components: MappingComponent[];
}

type SiteItem = SiteWebhookPayloadDTO["items"][number];

export interface SiteImportPlan {
  draft: Omit<Projects.ImportSiteDraftInput, "sourceImportId" | "digest">;
  /** Projects has no logistics fields yet, so the frozen plan is their only home. */
  delivery: { type: "delivery" | "pickup"; address: string };
  mappings: { siteLineId: string; versionId: string; snapshot: PublishedMapping }[];
  quote: {
    currency: "EUR";
    subtotal: string;
    discountType: "percent" | "none";
    discountValue: string;
    quotedTotal: string;
    lines: { lineId: string; siteProductId: string; name: SiteItem["name"]; quantity: number; unitDailyPrice: string; dailyTotal: string; currency: "EUR" }[];
    rawQuote: unknown;
  };
}

function review(reason: SiteReviewReason, diagnostic: string): never {
  throw new SiteReviewError(reason, diagnostic);
}

/** Exact decimal to integer hundredths; a negative or finer value is not rounded. */
function hundredths(value: number, diagnostic: string): number {
  const match = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!match) return review("invalid_quote", diagnostic);
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

function decimal(cents: bigint | number): string {
  const text = String(cents).padStart(3, "0");
  return `${text.slice(0, -2)}.${text.slice(-2)}`;
}

/** Reads published mappings of the site catalog together with their stored components. */
export async function loadPublishedMappings(db: Pool, siteProductIds: string[]): Promise<Map<string, PublishedMapping>> {
  const found = await db.query<PublishedMapping>(
    `SELECT m.site_product_id AS "siteProductId", v.id::text AS "versionId", v.version,
            v.source_document AS "sourceDocument",
            COALESCE(jsonb_agg(jsonb_build_object(
              'componentKey', c.component_key, 'targetKind', c.target_kind, 'targetId', c.target_id,
              'contractorId', c.contractor_id, 'qtyPerSiteUnit', c.qty_per_site_unit,
              'countingUnit', c.counting_unit,
              'representedPhysicalQtyPerCatalogUnit', c.represented_physical_qty_per_catalog_unit,
              'catalogEntryRepresentsBundle', c.catalog_entry_represents_bundle
            ) ORDER BY c.component_key) FILTER (WHERE c.id IS NOT NULL), '[]'::jsonb) AS components
       FROM site_integration.product_mappings m
       JOIN site_integration.product_mapping_versions v ON v.mapping_id=m.id AND v.status='published'
       LEFT JOIN site_integration.product_mapping_components c ON c.mapping_version_id=v.id
      WHERE m.source='sever-site' AND m.archived_at IS NULL AND m.site_product_id = ANY($1::text[])
      GROUP BY m.site_product_id, v.id`,
    [[...new Set(siteProductIds)]],
  );
  return new Map(found.rows.map(row => [row.siteProductId, row]));
}

/** Components as the approved document defines them, in the loader's storage shape. */
function approvedComponents(document: unknown): MappingComponent[] {
  const { components } = document as { components: Array<Partial<MappingComponent> & Pick<MappingComponent, "targetKind" | "targetId" | "qtyPerSiteUnit" | "countingUnit">> };
  return components.map((component, index) => ({
    componentKey: `${index + 1}:${component.targetKind}:${component.targetId}`,
    targetKind: component.targetKind,
    targetId: component.targetId,
    contractorId: component.contractorId ?? null,
    qtyPerSiteUnit: component.qtyPerSiteUnit,
    countingUnit: component.countingUnit,
    representedPhysicalQtyPerCatalogUnit: component.representedPhysicalQtyPerCatalogUnit ?? null,
    catalogEntryRepresentsBundle: component.catalogEntryRepresentsBundle ?? false,
  }));
}

function assertApprovedMappings(items: SiteItem[], mappings: Map<string, PublishedMapping>, testSource: boolean): void {
  for (const { id } of items) {
    const mapping = mappings.get(id);
    // A proposed v2 is intentionally exercisable only in guarded tests; no live approval.
    const approved = mapping?.version === 2 && testSource && process.env.NODE_ENV === "test"
      ? STAGED_SITE_MAPPING_DIGESTS.get(id)
      : mapping?.version === 1 ? APPROVED_SITE_MAPPING_DIGESTS.get(id) : undefined;
    if (!approved || !mapping) return review("unknown_product", "unknown_product_mapping");
    // Both the approved document and the rows derived from it must be untouched.
    if (canonicalDigest(mapping.sourceDocument) !== approved
      || canonicalDigest(mapping.components) !== canonicalDigest(approvedComponents(mapping.sourceDocument))) {
      review("ambiguous_product_mapping", "mapping_differs_from_approved");
    }
  }
  if (new Set(items.map(item => item.id)).size !== items.length) review("manual_review_required", "repeated_product_line");
}

/** The webhook has no line IDs; position plus product is stable because the signed body is. */
export const lineId = (index: number, siteProductId: string) => `${index + 1}:${siteProductId}`;

function planQuote({ items, rental, totals, quoteRule, source }: SiteWebhookPayloadDTO): SiteImportPlan["quote"] {
  if (!Number.isInteger(rental.days) || rental.days < 1 || rental.days > 3_650) review("invalid_quote", "invalid_rental_days");
  let perDay = 0n;
  const lines = items.map((item, index) => {
    if (!Number.isInteger(item.qty) || item.qty < 1 || item.qty > 99) review("invalid_quote", "invalid_quantity");
    const cents = hundredths(item.pricePerDay, "invalid_unit_price");
    if (cents > MAX_PRICE_CENTS) review("invalid_quote", "invalid_unit_price");
    const daily = BigInt(cents) * BigInt(item.qty);
    perDay += daily;
    return { lineId: lineId(index, item.id), siteProductId: item.id, name: item.name, quantity: item.qty, unitDailyPrice: decimal(cents), dailyTotal: decimal(daily), currency: "EUR" as const };
  });
  if (BigInt(hundredths(totals.perDay, "invalid_daily_total")) !== perDay) review("invalid_quote", "daily_total_mismatch");
  const discount = hundredths(rental.discountPercent, "invalid_discount");
  if (discount > 10_000) review("invalid_quote", "invalid_discount");
  const subtotal = perDay * BigInt(rental.days);
  if (subtotal > MAX_TOTAL_CENTS) review("invalid_quote", "quote_out_of_range");
  const quoted = BigInt(hundredths(totals.total, "invalid_total"));
  // Legacy signed rule remains exact percent rounded half-up to one cent.
  // The observed website checkout has a distinct, signed staging-only rule:
  // 7..27 days * 6/7 (advertised 14%), 28+ * 3/4, then nearest EUR.
  let expected: bigint;
  if (quoteRule === undefined) expected = (subtotal * BigInt(10_000 - discount) + 5_000n) / 10_000n;
  else if (quoteRule === "sever_checkout_v1" && source === "test" && process.env.NODE_ENV === "test") {
    const declared = rental.days >= 28 ? 2500 : rental.days >= 7 ? 1400 : 0;
    if (discount !== declared) review("invalid_quote", "discount_rule_mismatch");
    const [num, den] = rental.days >= 28 ? [3n, 4n] : rental.days >= 7 ? [6n, 7n] : [1n, 1n];
    expected = ((subtotal * num + den * 50n) / (den * 100n)) * 100n;
    // The existing conversion accepts nonnegative discounts, not a markup from rounding.
    if (expected > subtotal) review("invalid_quote", "rounded_total_exceeds_subtotal");
  } else return review("invalid_quote", "unsupported_quote_rule");
  if (expected !== quoted) review("invalid_quote", "total_mismatch");
  return {
    currency: "EUR",
    subtotal: decimal(subtotal),
    discountType: discount === 0 ? "none" : "percent",
    discountValue: decimal(discount),
    quotedTotal: decimal(quoted),
    lines,
    rawQuote: { items, rental, totals, ...(quoteRule === undefined ? {} : { quoteRule }) },
  };
}

function planSchedule({ rental }: SiteWebhookPayloadDTO): { startsAt: string; endsAt: string } {
  const start = resolveEuropeBelgradeLocalDateTime(rental.start, rental.pickupTime);
  const end = resolveEuropeBelgradeLocalDateTime(rental.end, rental.returnTime);
  if (!start.instant) return review(start.reason ?? "invalid_local_datetime", "pickup_time_unresolved");
  if (!end.instant) return review(end.reason ?? "invalid_local_datetime", "return_time_unresolved");
  const elapsed = Date.parse(end.instant) - Date.parse(start.instant);
  if (elapsed <= 0) review("invalid_local_datetime", "return_not_after_pickup");
  // Across a DST change 10:00 to 10:00 lasts 23 or 25 hours, so a day may be
  // counted by elapsed time or by the wall clock. Anything else is a mismatch.
  const wall = Date.parse(`${rental.end}T${rental.returnTime}Z`) - Date.parse(`${rental.start}T${rental.pickupTime}Z`);
  const days = (ms: number) => Math.max(1, Math.ceil(ms / DAY_MS));
  if (rental.days !== days(elapsed) && rental.days !== days(wall)) review("invalid_quote", "rental_days_mismatch");
  return { startsAt: start.instant, endsAt: end.instant };
}

function planClient({ customer }: SiteWebhookPayloadDTO): Projects.ImportSiteDraftInput["client"] {
  const name = customer.name.trim();
  const phone = customer.phone.trim();
  const telegram = customer.telegram.trim();
  const instagram = customer.instagram.trim();
  const other = customer.other.trim();
  if (!name || name.length > 200) review("manual_review_required", "invalid_customer_name");
  if (!phone && !telegram && !instagram && !other) review("manual_review_required", "missing_contact");
  if ([phone, telegram, instagram, other].some(value => value.length > 500)) review("manual_review_required", "contact_too_long");
  // Without an explicit country code a number is contact text, not an identity.
  const normalizedPhone = phone.startsWith("+") ? normalizePhoneIdentity(phone) : null;
  const handle = instagram.replace(/^@/, "").toLowerCase();
  const labelled = [["Телефон", phone], ["Telegram", telegram], ["Instagram", instagram], ["Другое", other], ["Связь", customer.preferred.join(", ")]];
  return {
    name,
    contacts: labelled.filter(([, value]) => value).map(([label, value]) => `${label}: ${value}`).join("; "),
    phone: normalizedPhone ? { normalizedValue: normalizedPhone, originalValue: phone } : null,
    instagram: /^[a-z0-9._]{1,30}$/.test(handle) ? { normalizedValue: handle, originalValue: instagram } : null,
  };
}

/** Pure and deterministic: the same signed order and mappings always give the same plan. */
export function buildSiteImportPlan(payload: SiteWebhookPayloadDTO, mappings: Map<string, PublishedMapping>): SiteImportPlan {
  assertApprovedMappings(payload.items, mappings, payload.source === "test");
  const quote = planQuote(payload);
  const { startsAt, endsAt } = planSchedule(payload);
  const client = planClient(payload);
  const address = payload.delivery.address.trim();
  if (payload.delivery.type === "delivery" && !address) review("manual_review_required", "missing_delivery_address");
  if (address.length > 1_000) review("manual_review_required", "delivery_address_too_long");
  const equipment = payload.items.flatMap((item, index) => mappings.get(item.id)!.components.map(component => {
    const requestedQuantity = item.qty * component.qtyPerSiteUnit;
    if (!Number.isInteger(requestedQuantity)) review("ambiguous_product_mapping", "fractional_requested_quantity");
    return {
      siteLineId: lineId(index, item.id),
      componentKey: component.componentKey,
      targetKind: component.targetKind,
      targetId: component.targetId,
      contractorId: component.contractorId,
      siteQuantity: item.qty,
      qtyPerSiteUnit: component.qtyPerSiteUnit,
      requestedQuantity,
    };
  }));
  return {
    draft: {
      environment: payload.source,
      name: `Заказ с сайта ${payload.id}`,
      client,
      startsAt,
      endsAt,
      rentalDays: payload.rental.days,
      serviceMode: payload.delivery.type === "delivery" ? "dry_rental_delivery" : "dry_rental_pickup",
      equipment,
    },
    delivery: { type: payload.delivery.type, address },
    mappings: payload.items.map((item, index) => {
      const snapshot = mappings.get(item.id)!;
      return { siteLineId: lineId(index, item.id), versionId: snapshot.versionId, snapshot };
    }),
    quote,
  };
}
