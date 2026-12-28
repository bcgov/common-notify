BEGIN;

ALTER TABLE notify.tenant
    ADD COLUMN ministry_name TEXT,
    ADD COLUMN description TEXT;

COMMENT ON COLUMN notify.tenant.ministry_name IS 'Ministry name from CSTAR.';
COMMENT ON COLUMN notify.tenant.description IS 'Tenant description from CSTAR.';

COMMIT;
