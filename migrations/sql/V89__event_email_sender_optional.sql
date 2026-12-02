-- ============================================================================
-- Event email sender no longer required
--
-- Every email is now sent from one service-wide address (DEFAULT_EMAIL_FROM);
-- tenants choose only the reply-to. An event's sender_email is kept, as the
-- reply-to for events saved before that when their tenant has none, but
-- activating an event's email channel no longer depends on it being set.
-- ============================================================================
BEGIN;

ALTER TABLE notify.event_channel_setting
  DROP CONSTRAINT IF EXISTS chk_event_channel_setting_active_complete;

ALTER TABLE notify.event_channel_setting
  ADD CONSTRAINT chk_event_channel_setting_active_complete CHECK (
    active = FALSE
    OR template_id IS NOT NULL
  );

COMMIT;
