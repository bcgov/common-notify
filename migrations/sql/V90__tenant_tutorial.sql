-- Progress through the "Set up your notifications" checklist on the Homepage, shared by everyone in
-- the tenant. One row per tenant, created on the first step completed; no row means no step is done.
-- Flags only ever go from false to true: the API accepts true only and merges with OR.
BEGIN;

CREATE TABLE notify.tenant_tutorial (
  tenant_id UUID NOT NULL,
  get_started_visited BOOLEAN NOT NULL DEFAULT false,
  tenant_settings_visited BOOLEAN NOT NULL DEFAULT false,
  template_created BOOLEAN NOT NULL DEFAULT false,
  event_created BOOLEAN NOT NULL DEFAULT false,
  dismissed BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by VARCHAR(200),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by VARCHAR(200),
  CONSTRAINT pk_tenant_tutorial PRIMARY KEY (tenant_id),
  CONSTRAINT fk_tenant_tutorial_tenant FOREIGN KEY (tenant_id)
    REFERENCES notify.tenant (id) ON DELETE CASCADE
);

CREATE TRIGGER trg_tenant_tutorial_updated_at
BEFORE UPDATE ON notify.tenant_tutorial
FOR EACH ROW EXECUTE FUNCTION notify.set_updated_at();

-- Tenants that already have a template or event have done those steps.
INSERT INTO notify.tenant_tutorial (tenant_id, template_created, event_created, created_by, updated_by)
SELECT
  t.id,
  EXISTS (SELECT 1 FROM notify.template tp WHERE tp.tenant_id = t.id AND tp.deleted_at IS NULL),
  EXISTS (SELECT 1 FROM notify.notification_event e WHERE e.tenant_id = t.id AND e.is_deleted = false),
  'migration',
  'migration'
FROM notify.tenant t
WHERE EXISTS (SELECT 1 FROM notify.template tp WHERE tp.tenant_id = t.id AND tp.deleted_at IS NULL)
   OR EXISTS (SELECT 1 FROM notify.notification_event e WHERE e.tenant_id = t.id AND e.is_deleted = false);

COMMENT ON TABLE notify.tenant_tutorial IS
  'Tenant-wide progress through the Homepage "Set up your notifications" checklist. One row per tenant, created on first write; a missing row means no step is done.';
COMMENT ON COLUMN notify.tenant_tutorial.tenant_id IS
  'Tenant the progress belongs to. Also the primary key. Cascade deleted with the tenant.';
COMMENT ON COLUMN notify.tenant_tutorial.get_started_visited IS
  'True once a template editor or operations admin opened the Get Started page, or ticked the "Review the Get Started page" step.';
COMMENT ON COLUMN notify.tenant_tutorial.tenant_settings_visited IS
  'True once a template editor or operations admin opened the Settings page, or ticked the "Set up your tenant" step.';
COMMENT ON COLUMN notify.tenant_tutorial.template_created IS
  'True once the tenant created a template, or ticked the "Create a template" step.';
COMMENT ON COLUMN notify.tenant_tutorial.event_created IS
  'True once the tenant created a notification event, or ticked the "Create an event" step.';
COMMENT ON COLUMN notify.tenant_tutorial.dismissed IS
  'True once someone in the tenant dismissed the checklist; it is then no longer shown.';
COMMENT ON COLUMN notify.tenant_tutorial.created_at IS
  'Timestamp with timezone when the first step was completed.';
COMMENT ON COLUMN notify.tenant_tutorial.created_by IS
  'Identifier of the user who completed the first step, or ''migration'' for backfilled rows.';
COMMENT ON COLUMN notify.tenant_tutorial.updated_at IS
  'Timestamp with timezone of the last change. Maintained by trg_tenant_tutorial_updated_at.';
COMMENT ON COLUMN notify.tenant_tutorial.updated_by IS
  'Identifier of the user who made the last change.';

COMMIT;
