export const financeMigration = `
CREATE SCHEMA IF NOT EXISTS finance;

CREATE TABLE IF NOT EXISTS finance.project_debt_writeoffs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,
  amount_eur numeric(14,2) NOT NULL CHECK (amount_eur > 0),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS project_debt_writeoffs_project_idx ON finance.project_debt_writeoffs(project_id);
CREATE UNIQUE INDEX IF NOT EXISTS project_debt_writeoffs_once_idx ON finance.project_debt_writeoffs(project_id);

CREATE TABLE IF NOT EXISTS finance.fx_rates (
  currency    text PRIMARY KEY,
  rate_to_eur numeric(18,8) NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS finance.accounts (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL,
  currency   text NOT NULL,
  balance    numeric(14,2) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Each transaction freezes the FX rate at creation. amount_eur is computed once
-- and never recalculated when rates change later.
CREATE TABLE IF NOT EXISTS finance.transactions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id     uuid NOT NULL REFERENCES finance.accounts(id),
  project_id     uuid,                 -- opaque id
  unit_id        uuid,                 -- opaque id (for per-unit payback)
  kind           text NOT NULL CHECK (kind IN ('income','expense')),
  category       text NOT NULL,
  amount         numeric(14,2) NOT NULL,
  currency       text NOT NULL,
  fx_rate_to_eur numeric(18,8) NOT NULL,
  amount_eur     numeric(14,2) NOT NULL,
  note           text,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tx_project_idx ON finance.transactions(project_id);
CREATE INDEX IF NOT EXISTS tx_created_idx ON finance.transactions(created_at);
CREATE INDEX IF NOT EXISTS tx_unit_idx ON finance.transactions(unit_id);

-- Who recorded the transaction (opaque people id).
ALTER TABLE finance.transactions ADD COLUMN IF NOT EXISTS created_by uuid;
ALTER TABLE finance.transactions ADD COLUMN IF NOT EXISTS assignment_id uuid;
ALTER TABLE finance.transactions ADD COLUMN IF NOT EXISTS contractor_id uuid;
ALTER TABLE finance.transactions ADD COLUMN IF NOT EXISTS updated_by uuid;
ALTER TABLE finance.transactions ADD COLUMN IF NOT EXISTS updated_at timestamptz;
ALTER TABLE finance.transactions ADD COLUMN IF NOT EXISTS voided_by uuid;
ALTER TABLE finance.transactions ADD COLUMN IF NOT EXISTS voided_at timestamptz;
ALTER TABLE finance.transactions ADD COLUMN IF NOT EXISTS replaces_transaction_id uuid REFERENCES finance.transactions(id);
ALTER TABLE finance.transactions ADD COLUMN IF NOT EXISTS request_key uuid;
ALTER TABLE finance.transactions ADD COLUMN IF NOT EXISTS adjustment_balance_after numeric(14,2);
-- Explicit accounting time is distinct from immutable recording/audit time.
ALTER TABLE finance.transactions ADD COLUMN IF NOT EXISTS effective_at timestamptz;
ALTER TABLE finance.transactions ADD COLUMN IF NOT EXISTS date_override boolean NOT NULL DEFAULT false;
ALTER TABLE finance.transactions ADD COLUMN IF NOT EXISTS effective_order_id uuid;
CREATE INDEX IF NOT EXISTS finance_tx_effective_idx ON finance.transactions ((COALESCE(effective_at,created_at)),(COALESCE(effective_order_id,id)),created_at,id);
CREATE INDEX IF NOT EXISTS finance_tx_account_effective_idx ON finance.transactions (account_id,(COALESCE(effective_at,created_at)),(COALESCE(effective_order_id,id)),created_at,id);
CREATE TABLE IF NOT EXISTS finance.transaction_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('income','expense')),
  semantic text NOT NULL DEFAULT 'other',
  active boolean NOT NULL DEFAULT true,
  seed_key text UNIQUE
);
INSERT INTO finance.transaction_categories (name,kind,semantic,seed_key) VALUES
 ('Предоплата','income','prepayment','prepayment'),
 ('Выручка с проекта','income','prepayment','project_income'),
 ('Погашение долга','income','debt_settlement','debt_settlement'),
 ('Прочее поступление','income','prepayment','other_income'),
 ('Закупка','expense','purchase','purchase'),
 ('Ремонт','expense','repair','repair'),
 ('Зарплата','expense','salary','salary'),
 ('Прочий расход','expense','other','other_expense')
 ON CONFLICT (seed_key) DO NOTHING;
ALTER TABLE finance.transactions ADD COLUMN IF NOT EXISTS category_id uuid REFERENCES finance.transaction_categories(id);
ALTER TABLE finance.transactions ADD COLUMN IF NOT EXISTS transfer_id uuid;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='finance.transactions'::regclass AND conname='finance_tx_effective_date_guard') THEN
  ALTER TABLE finance.transactions ADD CONSTRAINT finance_tx_effective_date_guard CHECK ((NOT date_override OR (effective_at IS NOT NULL AND category<>'adjustment' AND transfer_id IS NULL)) AND (effective_order_id IS NULL OR effective_at IS NOT NULL));
 END IF;
END $$;
CREATE INDEX IF NOT EXISTS tx_transfer_idx ON finance.transactions(transfer_id) WHERE transfer_id IS NOT NULL;
UPDATE finance.transactions t SET category_id=c.id
FROM finance.transaction_categories c
WHERE t.category_id IS NULL AND t.transfer_id IS NULL
  AND c.seed_key=CASE WHEN t.category='other' THEN 'other_' || t.kind ELSE t.category END;
CREATE UNIQUE INDEX IF NOT EXISTS tx_request_key_idx ON finance.transactions(request_key) WHERE request_key IS NOT NULL;
ALTER TABLE finance.transactions ADD COLUMN IF NOT EXISTS included_in_estimate boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS finance.transaction_project_history (
  id bigserial PRIMARY KEY,
  transaction_id uuid NOT NULL REFERENCES finance.transactions(id),
  old_project_id uuid, new_project_id uuid,
  old_included boolean NOT NULL, new_included boolean NOT NULL,
  actor_id uuid NOT NULL, changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS tx_replacement_idx ON finance.transactions(replaces_transaction_id) WHERE replaces_transaction_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS tx_assignment_idx ON finance.transactions(assignment_id);
CREATE INDEX IF NOT EXISTS tx_contractor_idx ON finance.transactions(contractor_id);

-- Singleton config row (amortization formula, etc.).
CREATE TABLE IF NOT EXISTS finance.settings (
  id                  integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  projects_to_payback integer NOT NULL DEFAULT 10
);
INSERT INTO finance.settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS finance.invoice_company_settings (
  id         integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  name       text NOT NULL DEFAULT 'SEVER',
  requisites text NOT NULL DEFAULT '',
  phone      text NOT NULL DEFAULT '+381 62 850 8797',
  email      text NOT NULL DEFAULT 'sever.beo.contact@gmail.com',
  telegram   text NOT NULL DEFAULT '@sever_contact',
  website    text NOT NULL DEFAULT 'https://severbeo.rs',
  logo_data_url text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO finance.invoice_company_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
ALTER TABLE finance.invoice_company_settings ADD COLUMN IF NOT EXISTS logo_data_url text;
ALTER TABLE finance.invoice_company_settings ADD COLUMN IF NOT EXISTS website text NOT NULL DEFAULT 'https://severbeo.rs';
ALTER TABLE finance.invoice_company_settings ALTER COLUMN phone SET DEFAULT '+381 62 850 8797';
UPDATE finance.invoice_company_settings SET phone = '+381 62 850 8797' WHERE phone = '+381 62 852 5240';

CREATE TABLE IF NOT EXISTS finance.invoice_versions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id  uuid NOT NULL,
  number      text NOT NULL,
  date        text NOT NULL,
  place       text NOT NULL,
  client_name text NOT NULL,
  total_eur   numeric(14,2) NOT NULL,
  currency    text NOT NULL,
  lang        text NOT NULL,
  lines       jsonb NOT NULL DEFAULT '[]'::jsonb,
  note        text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS invoice_versions_project_idx ON finance.invoice_versions(project_id, created_at DESC);
ALTER TABLE finance.invoice_versions ADD COLUMN IF NOT EXISTS rate_to_eur numeric(18,8);
ALTER TABLE finance.invoice_versions ADD COLUMN IF NOT EXISTS company jsonb;
ALTER TABLE finance.invoice_versions ADD COLUMN IF NOT EXISTS document_title text;
ALTER TABLE finance.invoice_versions ADD COLUMN IF NOT EXISTS rental_period_days integer NOT NULL DEFAULT 1 CHECK (rental_period_days > 0);
ALTER TABLE finance.invoice_versions ADD COLUMN IF NOT EXISTS template_id text NOT NULL DEFAULT 'legacy' CHECK (template_id IN ('legacy','sever_a4'));
ALTER TABLE finance.invoice_versions ADD COLUMN IF NOT EXISTS template_version integer NOT NULL DEFAULT 1 CHECK (template_version > 0);
UPDATE finance.invoice_versions SET document_title = number WHERE document_title IS NULL;
ALTER TABLE finance.invoice_versions ALTER COLUMN document_title SET NOT NULL;

CREATE TABLE IF NOT EXISTS finance.project_estimate_lines (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id    uuid NOT NULL,
  source        text NOT NULL DEFAULT 'manual' CHECK (source IN ('equipment','contractor','labor','manual')),
  source_ref_id uuid,
  section       text NOT NULL,
  name          text NOT NULL,
  qty           numeric(12,2) NOT NULL DEFAULT 1 CHECK (qty > 0),
  price_eur     numeric(14,2) NOT NULL DEFAULT 0,
  cost_eur      numeric(14,2) NOT NULL DEFAULT 0,
  comment       text NOT NULL DEFAULT '',
  sort_order    integer NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS project_estimate_lines_project_idx ON finance.project_estimate_lines(project_id, sort_order);
ALTER TABLE finance.project_estimate_lines ADD COLUMN IF NOT EXISTS is_hidden boolean NOT NULL DEFAULT false;
-- Presentation exclusions outlive regeneration of linked estimate snapshots.
-- They do not delete reservations, staffing, manual cost or merge bookkeeping.
CREATE TABLE IF NOT EXISTS finance.project_estimate_exclusions (
  project_id uuid NOT NULL,
  source text NOT NULL CHECK (source IN ('equipment','contractor','labor','manual')),
  ref_id uuid NOT NULL,
  PRIMARY KEY (project_id, source, ref_id)
);
ALTER TABLE finance.project_estimate_lines ADD COLUMN IF NOT EXISTS zone text;
ALTER TABLE finance.project_estimate_lines ADD COLUMN IF NOT EXISTS day_keys text[];
ALTER TABLE finance.project_estimate_lines ADD COLUMN IF NOT EXISTS is_shared boolean NOT NULL DEFAULT false;
ALTER TABLE finance.project_estimate_lines ADD COLUMN IF NOT EXISTS discount_type text NOT NULL DEFAULT 'percent';
ALTER TABLE finance.project_estimate_lines ADD COLUMN IF NOT EXISTS discount_value numeric(14,2) NOT NULL DEFAULT 0 CHECK (discount_value >= 0);
ALTER TABLE finance.project_estimate_lines DROP CONSTRAINT IF EXISTS project_estimate_lines_discount_type_check;
ALTER TABLE finance.project_estimate_lines ADD CONSTRAINT project_estimate_lines_discount_type_check CHECK (discount_type IN ('percent','fixed_rsd','fixed_eur'));

-- Remove comments that older billing code generated automatically. Keep any
-- real contractor note that followed the legacy "subrent ·" prefix.
UPDATE finance.project_estimate_lines
SET comment = ''
WHERE source = 'equipment'
  AND comment ~ '^[0-9]+ days? × [-+]?[0-9]+([.][0-9]+)? €/day$';
UPDATE finance.project_estimate_lines
SET comment = CASE WHEN comment = 'subrent' THEN '' ELSE regexp_replace(comment, '^subrent · ', '') END
WHERE source = 'contractor' AND (comment = 'subrent' OR comment LIKE 'subrent · %');

CREATE TABLE IF NOT EXISTS finance.project_estimate_settings (
  project_id           uuid PRIMARY KEY,
  total_discount_type  text NOT NULL DEFAULT 'percent' CHECK (total_discount_type IN ('percent','fixed_rsd','fixed_eur')),
  total_discount_value numeric(14,2) NOT NULL DEFAULT 0 CHECK (total_discount_value >= 0),
  updated_at           timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE finance.project_estimate_settings DROP CONSTRAINT IF EXISTS project_estimate_settings_total_discount_type_check;
ALTER TABLE finance.project_estimate_settings ADD CONSTRAINT project_estimate_settings_total_discount_type_check CHECK (total_discount_type IN ('percent','fixed_rsd','fixed_eur'));

ALTER TABLE finance.invoice_versions ADD COLUMN IF NOT EXISTS total_discount_type text NOT NULL DEFAULT 'percent';
ALTER TABLE finance.invoice_versions ADD COLUMN IF NOT EXISTS total_discount_value numeric(14,2) NOT NULL DEFAULT 0 CHECK (total_discount_value >= 0);
ALTER TABLE finance.invoice_versions DROP CONSTRAINT IF EXISTS invoice_versions_total_discount_type_check;
ALTER TABLE finance.invoice_versions ADD CONSTRAINT invoice_versions_total_discount_type_check CHECK (total_discount_type IN ('percent','fixed_rsd','fixed_eur'));

-- Keep old closed projects as-is: only the first rollout snapshots their current manual rows.
ALTER TABLE finance.transactions ADD COLUMN IF NOT EXISTS estimate_line_id uuid;
ALTER TABLE finance.transactions ADD COLUMN IF NOT EXISTS estimate_original_included boolean;
CREATE INDEX IF NOT EXISTS tx_estimate_line_idx ON finance.transactions(estimate_line_id) WHERE estimate_line_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS finance.manual_cost_states (
  line_id uuid PRIMARY KEY,
  project_id uuid NOT NULL,
  resolution text NOT NULL DEFAULT 'pending' CHECK (resolution IN ('pending','final','covered')),
  legacy_exempt boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS manual_cost_states_project_idx ON finance.manual_cost_states(project_id);
CREATE TABLE IF NOT EXISTS finance.manual_cost_coverage (
  source_line_id uuid PRIMARY KEY,
  source_ref_id uuid NOT NULL,
  project_id uuid NOT NULL,
  manual_line_id uuid NOT NULL,
  cost_eur numeric(14,2) NOT NULL CHECK(cost_eur>0),
  UNIQUE(project_id,source_ref_id)
);
CREATE INDEX IF NOT EXISTS manual_cost_coverage_manual_idx ON finance.manual_cost_coverage(manual_line_id);
CREATE TABLE IF NOT EXISTS finance.manual_cost_events (
  request_key uuid PRIMARY KEY,
  project_id uuid NOT NULL,
  line_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  input jsonb NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
-- Delivery legs augment the existing estimate reconciliation. No historic
-- expenses or balances are rewritten. Paid legs point to the one ledger row.
CREATE TABLE IF NOT EXISTS finance.transport_cost_facts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,
  line_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('taxi','external_carrier','manual_courier','team_courier','own_car')),
  fact_date date NOT NULL,
  direction text NOT NULL CHECK (direction IN ('outbound','return','round_trip','other')),
  payee text NOT NULL DEFAULT '',
  amount numeric(14,2) NOT NULL CHECK (amount>0),
  currency text NOT NULL,
  amount_eur numeric(14,2) NOT NULL CHECK (amount_eur>=0),
  settlement text NOT NULL CHECK (settlement IN ('owed','internal','paid','covered')),
  transaction_id uuid UNIQUE,
  source_line_id uuid UNIQUE,
  note text NOT NULL DEFAULT '',
  CHECK ((settlement='paid')=(transaction_id IS NOT NULL)),
  CHECK ((settlement='covered')=(source_line_id IS NOT NULL)),
  CHECK ((kind='own_car')=(settlement='internal')),
  CHECK ((kind='team_courier')=(settlement='covered'))
);
CREATE INDEX IF NOT EXISTS transport_cost_facts_line_idx ON finance.transport_cost_facts(project_id,line_id);
CREATE TABLE IF NOT EXISTS finance.manual_cost_rollout (id integer PRIMARY KEY CHECK (id=1));
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM finance.manual_cost_rollout WHERE id=1) THEN
    INSERT INTO finance.manual_cost_states(line_id,project_id,legacy_exempt)
    SELECT l.id,l.project_id,true FROM finance.project_estimate_lines l
      WHERE l.source='manual' AND l.source_ref_id IS NULL AND NOT l.is_hidden AND l.cost_eur>0 AND EXISTS (SELECT 1 FROM projects.projects p WHERE p.id=l.project_id AND p.status='completed')
    ON CONFLICT DO NOTHING;
    INSERT INTO finance.manual_cost_rollout(id) VALUES(1);
  END IF;
END $$;

-- EUR is the base currency; its rate is always 1.
INSERT INTO finance.fx_rates (currency, rate_to_eur) VALUES ('EUR', 1)
  ON CONFLICT (currency) DO NOTHING;
`;
