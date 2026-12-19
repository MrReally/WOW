export const plansMigration = `
CREATE SCHEMA IF NOT EXISTS plans;

-- Each row is a version of a project's technical plan; one is current.
CREATE TABLE IF NOT EXISTS plans.plans (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,            -- opaque
  venue_id   uuid,                     -- opaque
  name       text NOT NULL,
  version    integer NOT NULL DEFAULT 1,
  is_current boolean NOT NULL DEFAULT true,
  stage_w    integer NOT NULL DEFAULT 400,
  stage_h    integer NOT NULL DEFAULT 560,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS plans_project_idx ON plans.plans(project_id);
-- Keep version/current selection deterministic even under concurrent requests.
WITH ranked AS (
  SELECT id,row_number() OVER (PARTITION BY project_id ORDER BY version,created_at,id) AS next_version
  FROM plans.plans
)
UPDATE plans.plans p SET version=ranked.next_version FROM ranked WHERE p.id=ranked.id AND p.version<>ranked.next_version;
WITH ranked AS (
  SELECT id,row_number() OVER (PARTITION BY project_id ORDER BY is_current DESC,version DESC,created_at DESC,id DESC) AS priority
  FROM plans.plans
)
UPDATE plans.plans p SET is_current=false FROM ranked WHERE p.id=ranked.id AND ranked.priority>1 AND p.is_current=true;
CREATE UNIQUE INDEX IF NOT EXISTS plans_project_version_idx ON plans.plans(project_id, version);
CREATE UNIQUE INDEX IF NOT EXISTS plans_one_current_idx ON plans.plans(project_id) WHERE is_current=true;

CREATE TABLE IF NOT EXISTS plans.elements (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id    uuid NOT NULL REFERENCES plans.plans(id) ON DELETE CASCADE,
  layer      text NOT NULL,
  kind       text NOT NULL,
  label      text NOT NULL DEFAULT '',
  x          numeric(9,2) NOT NULL,
  y          numeric(9,2) NOT NULL,
  rotation   numeric(7,2) NOT NULL DEFAULT 0,
  w          numeric(9,2),
  h          numeric(9,2),
  model_id   uuid,                     -- opaque equipment id
  unit_id    uuid,                     -- opaque equipment id
  attrs      jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS elements_plan_idx ON plans.elements(plan_id);

-- Cable endpoints: a 'cable' element links two other elements on the same plan.
ALTER TABLE plans.elements ADD COLUMN IF NOT EXISTS from_id uuid;
ALTER TABLE plans.elements ADD COLUMN IF NOT EXISTS to_id   uuid;
CREATE INDEX IF NOT EXISTS elements_from_idx ON plans.elements(from_id) WHERE from_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS elements_to_idx ON plans.elements(to_id) WHERE to_id IS NOT NULL;
ALTER TABLE plans.elements ADD COLUMN IF NOT EXISTS mounted boolean NOT NULL DEFAULT false;
ALTER TABLE plans.plans ADD COLUMN IF NOT EXISTS base_version integer;
ALTER TABLE plans.elements ADD COLUMN IF NOT EXISTS locked boolean NOT NULL DEFAULT false;
ALTER TABLE plans.elements ADD COLUMN IF NOT EXISTS floor_id text;
CREATE TABLE IF NOT EXISTS plans.venue_versions (
  version serial PRIMARY KEY, venue_id uuid NOT NULL, file jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS venue_history ON plans.venue_versions(venue_id, version DESC);

CREATE TABLE IF NOT EXISTS plans.zones (
  plan_id uuid NOT NULL REFERENCES plans.plans(id) ON DELETE CASCADE,
  id text NOT NULL, position integer NOT NULL,
  name text NOT NULL, stage_w integer NOT NULL CHECK(stage_w>0),
  stage_h integer NOT NULL CHECK(stage_h>0), base_version integer,
  PRIMARY KEY(plan_id,id)
);
-- The original tables remain a complete single-canvas projection for older binaries.
-- Main metadata lives on plans.plans; only additional zones need rows.
CREATE TABLE IF NOT EXISTS plans.zone_elements (
  LIKE plans.elements INCLUDING DEFAULTS INCLUDING INDEXES,
  zone_id text NOT NULL CHECK(zone_id <> 'main'),
  FOREIGN KEY(plan_id,zone_id) REFERENCES plans.zones(plan_id,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS zone_elements_owner ON plans.zone_elements(plan_id,zone_id);
CREATE OR REPLACE VIEW plans.all_elements AS
  SELECT e.*, 'main'::text AS zone_id FROM plans.elements e
  UNION ALL SELECT * FROM plans.zone_elements;
ALTER TABLE plans.venue_versions ADD COLUMN IF NOT EXISTS extra jsonb NOT NULL DEFAULT '[]';
ALTER TABLE plans.venue_versions ADD COLUMN IF NOT EXISTS is_default boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS venue_default ON plans.venue_versions(venue_id) WHERE is_default;
UPDATE plans.venue_versions SET is_default=true WHERE version IN (
  SELECT max(version) FROM plans.venue_versions GROUP BY venue_id HAVING NOT bool_or(is_default)
);
`;
