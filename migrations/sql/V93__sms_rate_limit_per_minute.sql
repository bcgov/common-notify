UPDATE notify.tenant_limit
SET rate_limit_per_minute = 100, updated_at = now(), updated_by = 'migration'
WHERE channel_code = 'SMS';
