-- V94: Stop copying payload and recipients into every notification_request UPDATE history row.
--
-- notify.audit_history() (V29) writes the full row to notification_request_history on every INSERT
-- and UPDATE. payload and recipients never change after a request is inserted, so each status
-- change repeated them - including recipient PII - for no benefit. The INSERT row keeps the full
-- snapshot as the record of what was sent; UPDATE rows now omit those two columns. The admin
-- status timeline reads only data_after_operation->>'status' and is unaffected.
--
-- notify.audit_history() is left unchanged; this adds a function specific to notification_request
-- (as V53 did for recipient_safelist) and points the trigger at it.
--
-- This only changes rows written from now on. Existing UPDATE rows are stripped by
-- migrations/scripts/strip_notification_request_history_updates.sql, run in batches after deploy:
-- one UPDATE over the whole table here would outlast the init container's deploy timeout.

-- 1. Same BEFORE-trigger behaviour as notify.audit_history(), except UPDATE rows omit payload and
--    recipients.
CREATE OR REPLACE FUNCTION notify.notification_request_audit_history () RETURNS TRIGGER AS $$
DECLARE
  v_actor TEXT := COALESCE(current_setting('app.current_user', true), current_user);
  v_snapshot JSONB;
BEGIN
  NEW.updated_at := now();
  NEW.updated_by := v_actor;
  IF TG_OP = 'INSERT' THEN
    NEW.created_at := now();
    NEW.created_by := v_actor;
    v_snapshot := to_jsonb(NEW);
  ELSE
    NEW.created_at := OLD.created_at;
    NEW.created_by := OLD.created_by;
    v_snapshot := to_jsonb(NEW) - '{payload,recipients}'::text[];
  END IF;

  INSERT INTO notify.notification_request_history
    (target_row_id, operation_type, operation_user, operation_executed_at, data_after_operation)
  VALUES (NEW.id, SUBSTRING(TG_OP, 1, 1), v_actor, now(), v_snapshot);

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION notify.notification_request_audit_history () IS 'History trigger for notification_request. Maintains created_*/updated_* like notify.audit_history(), records the full row on INSERT, and on UPDATE records the row without payload and recipients, which never change after insert.';

-- 2. Repoint the trigger. DROP TRIGGER takes ACCESS EXCLUSIVE on notification_request, and every
--    API query on the table queues behind it while it waits, so give up fast rather than stall
--    the pods. A timeout fails the init container, which restarts and retries the migration.
SET LOCAL lock_timeout = '5s';

DROP TRIGGER IF EXISTS notification_request_audit ON notify.notification_request;

CREATE TRIGGER notification_request_audit BEFORE INSERT
OR
UPDATE ON notify.notification_request FOR EACH ROW
EXECUTE FUNCTION notify.notification_request_audit_history ();

-- FLYWAY_GROUP runs later pending migrations in this same transaction; don't impose the limit on them.
SET LOCAL lock_timeout = DEFAULT;

-- 3. Describe the new shape.
COMMENT ON TABLE notify.notification_request_history IS 'Immutable audit log of changes to notification_request. INSERT rows hold the full row; UPDATE rows hold the row without payload and recipients, which never change after insert. Populated by the notify.notification_request_audit_history() trigger.';

COMMENT ON COLUMN notify.notification_request_history.data_after_operation IS 'JSON snapshot of the row after the operation. INSERT: the full NEW row. UPDATE: the NEW row without payload and recipients.';
