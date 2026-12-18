-- Rename the event integration identifier to notification_event_type, the name the API
-- documentation uses. Data, the format check and the uniqueness rule are unchanged.
BEGIN;

ALTER TABLE notify.notification_event
  RENAME COLUMN event_short_name TO notification_event_type;

ALTER TABLE notify.notification_event
  RENAME CONSTRAINT chk_notification_event_short_name TO chk_notification_event_type;

ALTER INDEX notify.uq_notification_event_tenant_short_name
  RENAME TO uq_notification_event_tenant_event_type;

COMMENT ON COLUMN notify.notification_event.notification_event_type IS
  'Tenant-chosen integration identifier, up to 64 lowercase ASCII letters or digits separated by single hyphens. Unique per tenant, case insensitive, among non-deleted events; deleted names may be reused.';

COMMIT;
