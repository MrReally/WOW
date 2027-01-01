import { SITE_CLIENT_LABEL, type Projects } from "@sever/contracts";
import { one, query, type Sql } from "../../core/db.js";

// Access to records that came from a site order. Projects and clients created
// inside SEVER never match these conditions and keep their existing behaviour.

interface ClientRow { id: string; name: string; contacts: string | null; created_at: Date; site_origin: boolean }
interface RequestedRow {
  id: string; source_site_line_id: string; target_kind: "own_model" | "contractor_catalog"; target_id: string;
  contractor_id: string | null; site_quantity: number; requested_quantity: string;
}

const owner = (table: string) => `SELECT project_id FROM projects.${table} WHERE id=$1`;
const RECORD_PROJECT: Record<Projects.ProjectRecordKind, string> = {
  reservation: owner("reservations"), kitReservation: owner("kit_reservations"), timing: owner("timings"), task: owner("project_tasks"),
  checklistItem: owner("project_checklist"), role: owner("project_roles"), assignment: owner("assignments"), reminder: owner("project_reminders"),
  contractorItem: owner("contractor_items"), contractorOrder: owner("contractor_orders"),
  problem: `SELECT COALESCE(p.refs->>'projectId', (SELECT r.project_id::text FROM projects.reservations r WHERE r.id::text=p.refs->>'reservationId')) AS project_id
              FROM projects.problems p WHERE p.id=$1`,
};

/** True for a project imported from the site, or any project of a site-created client. */
const SITE_PROJECT = `(p.source_import_id IS NOT NULL OR EXISTS (SELECT 1 FROM projects.clients sc WHERE sc.id=p.client_id AND sc.site_origin))`;
const assigned = (userParam: string) =>
  `EXISTS (SELECT 1 FROM projects.assignments sa WHERE sa.project_id=p.id AND sa.user_id=${userParam} AND sa.status IN ('added','accepted'))`;

const seesEverySiteProject = (viewer: Projects.ProjectViewer) => viewer.siteOrders && viewer.seesAll;
// Conversion alone leaves a hidden draft. Once the manager separately confirms it,
// global operational roles get a neutral project and masked site-origin customer.
// A renamed base may contain manually entered PII, so it remains restricted.
const OPERABLE_SITE = `(p.source_import_id IS NOT NULL AND p.status NOT IN ('draft','cancelled')
  AND p.base_name = 'Заказ с сайта ' || left(p.source_import_id::text,8)
  AND EXISTS (SELECT 1 FROM projects.requested_equipment r WHERE r.project_id=p.id AND r.review_status='converted')
  AND NOT EXISTS (SELECT 1 FROM projects.requested_equipment r WHERE r.project_id=p.id AND r.review_status<>'converted'))`;

/** Condition for "alias p is visible"; null when the viewer sees every site project. */
export function visibleSiteProjectSql(viewer: Projects.ProjectViewer, userParam: string): string | null {
  return seesEverySiteProject(viewer) ? null : `(NOT ${SITE_PROJECT} OR ${assigned(userParam)}${viewer.seesAll ? ` OR ${OPERABLE_SITE}` : ""})`;
}

const dto = (row: ClientRow, masked: boolean): Projects.ClientDTO => ({
  id: row.id, name: masked ? SITE_CLIENT_LABEL : row.name, contacts: masked ? null : row.contacts, createdAt: row.created_at.toISOString(),
});

/** Client name allowed in a project title, which reaches exports, calendars and messages. */
export function titleClientName(client: { name: string; site_origin: boolean } | null, siteProject = false): string {
  return siteProject || client?.site_origin ? SITE_CLIENT_LABEL : client?.name ?? "";
}

export function createSiteAccess(db: Sql) {
  return {
    async listClients(): Promise<Projects.ClientDTO[]> {
      // Masked rows are not sorted by the name they hide.
      return (await query<ClientRow>(db, `SELECT * FROM projects.clients ORDER BY site_origin, CASE WHEN site_origin THEN id::text ELSE name END`)).map(row => dto(row, row.site_origin));
    },
    async listClientsForViewer(viewer: Projects.ProjectViewer): Promise<Projects.ClientDTO[]> {
      const rows = await query<ClientRow>(db,
        `SELECT c.* FROM projects.clients c
          WHERE NOT c.site_origin OR $2 OR EXISTS (SELECT 1 FROM projects.projects p WHERE p.client_id=c.id AND (${assigned("$1")}${viewer.seesAll ? ` OR ${OPERABLE_SITE}` : ""}))
          ORDER BY c.site_origin AND NOT $3, CASE WHEN c.site_origin AND NOT $3 THEN c.id::text ELSE c.name END`, [viewer.userId, seesEverySiteProject(viewer), viewer.siteOrders]);
      return rows.map(row => dto(row, row.site_origin && !viewer.siteOrders));
    },
    async hiddenSiteProjectIds(viewer: Projects.ProjectViewer, projectId?: string): Promise<string[]> {
      const visible = visibleSiteProjectSql(viewer, "$1");
      if (!visible) return [];
      return (await query<{ id: string }>(db, `SELECT p.id FROM projects.projects p WHERE ($2::uuid IS NULL OR p.id=$2) AND NOT ${visible}`, [viewer.userId, projectId ?? null])).map(row => row.id);
    },
    async isSiteClientMasked(viewer: Projects.ProjectViewer, projectId: string): Promise<boolean> {
      if (viewer.siteOrders) return false;
      return !!await one(db, `SELECT 1 FROM projects.projects p JOIN projects.clients c ON c.id=p.client_id WHERE p.id=$1 AND c.site_origin`, [projectId]);
    },
    async isSiteClientHidden(viewer: Projects.ProjectViewer, clientId: string): Promise<boolean> {
      if (seesEverySiteProject(viewer)) return false;
      return !!await one(db,
        `SELECT 1 FROM projects.clients c WHERE c.id=$2 AND c.site_origin
            AND NOT EXISTS (SELECT 1 FROM projects.projects p WHERE p.client_id=c.id AND ${assigned("$1")})`, [viewer.userId, clientId]);
    },
    async findRecordProjectId(kind: Projects.ProjectRecordKind, id: string): Promise<string | null> {
      return (await one<{ project_id: string | null }>(db, RECORD_PROJECT[kind], [id]))?.project_id ?? null;
    },
    async hiddenSiteSeries(viewer: Projects.ProjectViewer, seriesId: string): Promise<{ template: boolean; any: boolean }> {
      const visible = visibleSiteProjectSql(viewer, "$1");
      if (!visible) return { template: false, any: false };
      // Series names, baselines and saved previews are history and may quote old
      // titles, so being assigned to the project is not enough to read them.
      const rows = await query<{ template: boolean }>(db,
        `SELECT p.id=s.template_project_id AS template FROM projects.project_series s
           JOIN projects.projects p ON p.series_id=s.id OR p.id=s.template_project_id
          WHERE s.id=$2 AND (NOT ${visible} OR (NOT $3 AND ${SITE_PROJECT}))`, [viewer.userId, seriesId, viewer.siteOrders]);
      return { template: rows.some(row => row.template), any: rows.length > 0 };
    },
    async listRequestedEquipment(projectId: string): Promise<Projects.RequestedEquipmentItemDTO[]> {
      const rows = await query<RequestedRow>(db,
        `SELECT id, source_site_line_id, target_kind, target_id, contractor_id, site_quantity, requested_quantity
           FROM projects.requested_equipment WHERE project_id=$1
          ORDER BY length(split_part(source_site_line_id, ':', 1)), source_site_line_id, source_mapping_component_key`, [projectId]);
      return rows.map(row => ({
        id: row.id, siteLineId: row.source_site_line_id, targetKind: row.target_kind, targetId: row.target_id, contractorId: row.contractor_id,
        siteQuantity: row.site_quantity, requestedQuantity: Number(row.requested_quantity),
      }));
    },
    async siteConvertedProjectIds(ids?: string[]): Promise<string[]> {
      if (ids && !ids.length) return [];
      return (await query<{ project_id: string }>(db, `SELECT DISTINCT project_id FROM projects.requested_equipment WHERE review_status='converted' AND ($1::uuid[] IS NULL OR project_id=ANY($1::uuid[]))`, [ids ?? null])).map(row => row.project_id);
    },
    async siteConvertedContractorItemIds(ids: string[]): Promise<string[]> {
      if (!ids.length) return [];
      return (await query<{ id: string }>(db, "SELECT converted_contractor_item_id AS id FROM projects.requested_equipment WHERE converted_contractor_item_id=ANY($1::uuid[])", [ids])).map(row => row.id);
    },
    async siteConvertedContractorOrderIds(ids: string[]): Promise<string[]> {
      if (!ids.length) return [];
      return (await query<{ id: string }>(db, "SELECT DISTINCT ci.order_id AS id FROM projects.requested_equipment r JOIN projects.contractor_items ci ON ci.id=r.converted_contractor_item_id WHERE ci.order_id=ANY($1::uuid[])", [ids])).map(row => row.id);
    },
    async findProjectIdBySiteImport(sourceImportId: string): Promise<string | null> {
      return (await one<{ id: string }>(db, `SELECT id FROM projects.projects WHERE source_import_id=$1`, [sourceImportId]))?.id ?? null;
    },
  };
}
