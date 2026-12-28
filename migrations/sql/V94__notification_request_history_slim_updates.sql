-- V92: Stop copying payload and recipients into every notification_request UPDATE history row.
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
-- Statement order matters. Flyway runs pending migrations in one transaction (FLYWAY_GROUP), so
-- every lock is held until commit. The backfill runs first because it locks only existing history
-- rows; the trigger swap locks notification_request and so comes last, keeping that lock short.
--
-- The backfill frees space for reuse but does not shrink the file; that needs VACUUM FULL or
-- pg_repack, run separately since neither belongs in this transaction.
BEGIN;

-- 1. Strip payload and recipients from existing UPDATE rows.
UPDATE notify.notification_request_history
SET
  data_after_operation = data_after_operation - '{payload,recipients}'::text[]
WHERE
  operation_type = 'U'
  AND (data_after_operation -> 'payload' IS NOT NULL OR data_after_operation -> 'recipients' IS NOT NULL);

-- 2. Same BEFORE-trigger behaviour as notify.audit_history(), except UPDATE rows omit payload and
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

-- 3. Repoint the trigger.
DROP TRIGGER IF EXISTS notification_request_audit ON notify.notification_request;

CREATE TRIGGER notification_request_audit BEFORE INSERT
OR
UPDATE ON notify.notification_request FOR EACH ROW
EXECUTE FUNCTION notify.notification_request_audit_history ();

-- 4. Catch UPDATE rows the old trigger wrote while step 1 ran. Step 3's lock waited for every
--    in-flight write to finish, so they are all visible to this statement, and no new ones can be
--    written. Their operation_executed_at is their own transaction's start, which can precede
--    ours, hence the margin; the timestamp index keeps this cheap.
UPDATE notify.notification_request_history
SET
  data_after_operation = data_after_operation - '{payload,recipients}'::text[]
WHERE
  operation_executed_at >= now() - INTERVAL '1 hour'
  AND operation_type = 'U'
  AND (data_after_operation -> 'payload' IS NOT NULL OR data_after_operation -> 'recipients' IS NOT NULL);

-- 5. Describe the new shape.
COMMENT ON TABLE notify.notification_request_history IS 'Immutable audit log of changes to notification_request. INSERT rows hold the full row; UPDATE rows hold the row without payload and recipients, which never change after insert. Populated by the notify.notification_request_audit_history() trigger.';

COMMENT ON COLUMN notify.notification_request_history.data_after_operation IS 'JSON snapshot of the row after the operation. INSERT: the full NEW row. UPDATE: the NEW row without payload and recipients.';

COMMIT;
