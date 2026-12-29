-- Strip payload and recipients from existing notification_request_history UPDATE rows.
--
-- Companion to V94, which stops new UPDATE rows carrying them. Not a Flyway migration: the
-- migrations image copies only sql/, so this never runs at deploy. Run it by hand in each
-- environment after V94 is deployed there:
--
--   oc exec -i <postgres-primary-pod> -c database -- \
--     psql -d <database> -v ON_ERROR_STOP=1 < migrations/scripts/strip_notification_request_history_updates.sql
--
-- Safe with the app running and safe to stop and rerun: it touches only history rows, which the
-- app never updates, and a rerun skips rows already stripped. It must run outside a transaction
-- block (plain psql autocommit) so each batch can COMMIT.
--
-- Each batch commits on its own, so locks and WAL stay small and autovacuum can reclaim the old
-- row versions as it goes. The table still grows by dead tuples and GIN index entries until
-- vacuumed, so check free volume space first and run a plain VACUUM (ANALYZE) on the table
-- afterwards. That frees space for reuse; returning it to the OS needs VACUUM FULL or pg_repack.
DO $$
DECLARE
  v_batch_size CONSTANT INT := 5000;
  v_last_id UUID := '00000000-0000-0000-0000-000000000000';
  v_ids UUID[];
  v_total BIGINT := 0;
BEGIN
  LOOP
    -- Keyset over the primary key, so each batch resumes where the last ended.
    SELECT array_agg(h_id ORDER BY h_id) INTO v_ids
    FROM (
      SELECT h_id
      FROM notify.notification_request_history
      WHERE h_id > v_last_id
        AND operation_type = 'U'
        AND data_after_operation ?| ARRAY['payload', 'recipients']
      ORDER BY h_id
      LIMIT v_batch_size
    ) batch;

    EXIT WHEN v_ids IS NULL;

    UPDATE notify.notification_request_history
    SET data_after_operation = data_after_operation - '{payload,recipients}'::text[]
    WHERE h_id = ANY (v_ids);

    v_total := v_total + cardinality(v_ids);
    v_last_id := v_ids[cardinality(v_ids)];
    COMMIT;

    RAISE NOTICE 'stripped % rows so far', v_total;
    -- Leave room for application writes and autovacuum between batches.
    PERFORM pg_sleep(0.2);
  END LOOP;

  RAISE NOTICE 'done: stripped % rows', v_total;
END;
$$;
