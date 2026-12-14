-- Add tenant-scoped integration short names and populate existing events.
BEGIN;

ALTER TABLE notify.notification_event
  ADD COLUMN event_short_name VARCHAR(64),
  ADD CONSTRAINT chk_notification_event_short_name CHECK (
    event_short_name ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
  );

-- Allocate names in a stable order, tracking every allocated candidate rather than just
-- counting equal base slugs: "Permit approved!" can collide with "permit-approved-2".
-- Include deleted rows in the backfill; only the final index governs future name reuse.
CREATE TEMPORARY TABLE event_short_name_backfill (
  tenant_id UUID NOT NULL,
  short_name VARCHAR(64) NOT NULL,
  PRIMARY KEY (tenant_id, short_name)
) ON COMMIT DROP;

DO $$
DECLARE
  event_row RECORD;
  base_slug TEXT;
  candidate TEXT;
  suffix TEXT;
  sequence_number BIGINT;
BEGIN
  FOR event_row IN
    SELECT id, tenant_id, name
    FROM notify.notification_event
    ORDER BY tenant_id, id
  LOOP
    -- Explicit ASCII translation keeps slug generation independent of database locale.
    base_slug := trim(BOTH '-' FROM regexp_replace(
      translate(event_row.name, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz'),
      '[^a-z0-9]+', '-', 'g'
    ));
    base_slug := coalesce(nullif(base_slug, ''), 'event');
    candidate := rtrim(left(base_slug, 64), '-');
    sequence_number := 1;

    WHILE EXISTS (
      SELECT 1 FROM event_short_name_backfill
      WHERE tenant_id = event_row.tenant_id AND short_name = candidate
    ) LOOP
      sequence_number := sequence_number + 1;
      suffix := '-' || sequence_number::TEXT;
      candidate := rtrim(left(base_slug, 64 - length(suffix)), '-') || suffix;
    END LOOP;

    INSERT INTO event_short_name_backfill (tenant_id, short_name)
    VALUES (event_row.tenant_id, candidate);

    UPDATE notify.notification_event
    SET event_short_name = candidate
    WHERE id = event_row.id;
  END LOOP;
END;
$$;

ALTER TABLE notify.notification_event
  ALTER COLUMN event_short_name SET NOT NULL;

CREATE UNIQUE INDEX uq_notification_event_tenant_short_name
  ON notify.notification_event (tenant_id, lower(event_short_name))
  WHERE is_deleted = FALSE;

COMMENT ON COLUMN notify.notification_event.event_short_name IS
  'Tenant-chosen integration identifier, up to 64 lowercase ASCII letters or digits separated by single hyphens. Unique per tenant, case insensitive, among non-deleted events; deleted names may be reused.';

COMMIT;
