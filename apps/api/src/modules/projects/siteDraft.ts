import type { Projects } from "@sever/contracts";
import { one, query, tx, type Sql } from "../../core/db.js";
import { BadRequest, Conflict } from "../../core/errors.js";
import { assertSiteWriteEnvironment, assertSiteWriteDatabase } from "../../core/siteWriteGate.js";

interface ImportedRow { id: string; client_id: string; source_import_client_id: string | null; source_import_digest: string | null; source_import_environment: string | null }
interface IdentityRow { identity_type: "phone" | "instagram"; client_id: string; name: string }

const sameName = (a: string, b: string) => {
  const plain = (value: string) => value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
  return plain(a) === plain(b);
};

/**
 * Reuses a client only when the phone is an exact known identity, the name
 * agrees and no other contact points elsewhere. "ambiguous" writes nothing.
 */
async function matchClient(client: Sql, input: Projects.ImportSiteDraftInput["client"]): Promise<{ id: string } | "new" | "ambiguous"> {
  const known = await query<IdentityRow>(client,
    `SELECT i.identity_type, i.client_id, c.name
       FROM projects.client_contact_identities i JOIN projects.clients c ON c.id=i.client_id
      WHERE (i.identity_type='phone' AND i.normalized_value=$1)
         OR (i.identity_type='instagram' AND i.normalized_value=$2)`,
    [input.phone?.normalizedValue ?? null, input.instagram?.normalizedValue ?? null]);
  if (!known.length) return "new";
  const phone = known.find(row => row.identity_type === "phone");
  if (!phone || known.some(row => row.client_id !== phone.client_id) || !sameName(phone.name, input.name)) return "ambiguous";
  return { id: phone.client_id };
}

async function createClient(client: Sql, input: Projects.ImportSiteDraftInput["client"]): Promise<string> {
  const row = await one<{ id: string }>(client, `INSERT INTO projects.clients (name, contacts, site_origin) VALUES ($1,$2,true) RETURNING id`, [input.name, input.contacts || null]);
  for (const [type, identity] of [["phone", input.phone], ["instagram", input.instagram]] as const) {
    if (identity) await query(client,
      `INSERT INTO projects.client_contact_identities (client_id, identity_type, normalized_value, original_value) VALUES ($1,$2,$3,$4)`,
      [row!.id, type, identity.normalizedValue, identity.originalValue]);
  }
  return row!.id;
}

/**
 * The planned name holds the site's own order ID, which is untrusted text and
 * may contain personal data. It stays in the frozen plan and is never used here.
 */
export const siteDraftName = (sourceImportId: string) => `Заказ с сайта ${sourceImportId.slice(0, 8)}`;

/**
 * One transaction: either the client, identities, draft and all requested
 * equipment exist, or none do. Publishes no events, so importing a site order
 * cannot notify anyone or trigger another module.
 */
export async function importSiteDraft(input: Projects.ImportSiteDraftInput, displayName: string): Promise<Projects.ImportSiteDraftResult> {
  assertSiteWriteEnvironment();
  if (!input.equipment.length) throw BadRequest("site draft requires requested equipment");
  return tx<Projects.ImportSiteDraftResult>(async client => {
    await assertSiteWriteDatabase(client);
    // Bounded well below a worker lease, so an abandoned import cannot linger.
    await query(client, "SET LOCAL lock_timeout='5s'");
    await query(client, "SET LOCAL statement_timeout='10s'");
    await query(client, "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`site-draft:${input.sourceImportId}`]);
    const existing = await one<ImportedRow>(client,
      `SELECT id, client_id, source_import_client_id, source_import_digest, source_import_environment FROM projects.projects WHERE source_import_id=$1`, [input.sourceImportId]);
    if (existing) {
      if (existing.source_import_digest !== input.digest || existing.source_import_environment !== input.environment) {
        throw Conflict("site import already created a draft from different data");
      }
      if (existing.source_import_client_id && existing.source_import_client_id !== existing.client_id) throw Conflict("site draft client changed");
      return { outcome: "existing", projectId: existing.id, clientId: existing.client_id };
    }

    // Two first orders from one contact must not create two clients. Sorted
    // locks keep orders that share several contacts from deadlocking.
    const contacts = [input.client.phone && `phone:${input.client.phone.normalizedValue}`, input.client.instagram && `instagram:${input.client.instagram.normalizedValue}`];
    for (const contact of contacts.filter(value => value !== null).sort()) {
      await query(client, "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`client-contact:${contact}`]);
    }
    const match = await matchClient(client, input.client);
    if (match === "ambiguous") return { outcome: "needs_review", reason: "ambiguous_contact_identity" };
    const clientId = match === "new" ? await createClient(client, input.client) : match.id;

    const project = await one<{ id: string }>(client,
      `INSERT INTO projects.projects
         (name, base_name, client_id, status, starts_at, ends_at, rental_days, service_mode, dry_rental,
          source_import_id, source_import_environment, source_import_digest, source_import_client_id)
       VALUES ($1,$2,$3,'draft',$4,$5,$6,$7,true,$8,$9,$10,$3) RETURNING id`,
      [displayName, siteDraftName(input.sourceImportId), clientId, input.startsAt, input.endsAt, input.rentalDays, input.serviceMode,
        input.sourceImportId, input.environment, input.digest]);
    for (const row of input.equipment) {
      await query(client,
        `INSERT INTO projects.requested_equipment
           (project_id, source_import_id, source_site_line_id, source_mapping_component_key, target_kind, target_id,
            contractor_id, site_quantity, qty_per_site_unit, requested_quantity)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [project!.id, input.sourceImportId, row.siteLineId, row.componentKey, row.targetKind, row.targetId,
          row.contractorId, row.siteQuantity, row.qtyPerSiteUnit, row.requestedQuantity]);
    }
    return { outcome: "created", projectId: project!.id, clientId };
  });
}
