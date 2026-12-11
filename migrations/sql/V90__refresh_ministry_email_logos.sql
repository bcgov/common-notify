-- Upload and verify all 38 logos/2026-11/ objects BEFORE deploying this migration.
-- See docs/ministry-logo-rollout.md. Historical migrations and S3 objects are untouched.
BEGIN;

ALTER TABLE notify.email_logo
  ADD COLUMN is_selectable BOOLEAN NOT NULL DEFAULT TRUE;

COMMENT ON COLUMN notify.email_logo.is_selectable IS
  'Whether a logo appears in the picker. Hidden approved legacy IDs still serve images.';

CREATE TEMP TABLE ministry_logo_transition (
  old_stem TEXT PRIMARY KEY,
  new_stem TEXT NOT NULL,
  title TEXT NOT NULL,
  picker_name TEXT NOT NULL,
  successor_stem TEXT
) ON COMMIT DROP;

-- successor_stem is set only for the five disestablished ministries.
-- Split-portfolio defaults explicitly agreed for this rollout: EMCR -> PSSG,
-- INF -> TT/MOTI, TACS -> JEG/ECON. These are branding defaults, not responsibility maps.
INSERT INTO ministry_logo_transition VALUES
  ('BCID', 'BCID', 'Government of British Columbia', 'Main BC Mark (horizontal)', NULL),
  ('BC_AF', 'BC_AGRI', 'Agriculture', 'Agriculture (AGRI)', NULL),
  ('BC_AG', 'BC_AG', 'Attorney General', 'Attorney General (AG)', NULL),
  ('BC_CFD', 'BC_CFD', 'Children and Family Development', 'Children and Family Development (CFD)', NULL),
  ('BC_CITZ', 'BC_CITZ', 'Citizens’ Services and Technology', 'Citizens’ Services and Technology (CITZ)', NULL),
  ('BC_ECC', 'BC_ECC', 'Education and Child Care', 'Education and Child Care (ECC)', NULL),
  ('BC_ECS', 'BC_EMPR', 'Energy, Mines and Petroleum Resources', 'Energy, Mines and Petroleum Resources (EMPR)', NULL),
  ('BC_EMCR', 'BC_PSSG', 'Public Safety and Solicitor General', 'Public Safety and Solicitor General (PSSG)', 'BC_PSSG'),
  ('BC_ENV', 'BC_ENV', 'Environment', 'Environment (ENV)', NULL),
  ('BC_FIN', 'BC_FIN', 'Finance', 'Finance (FIN)', NULL),
  ('BC_FOR', 'BC_FOR', 'Forests', 'Forests (FOR)', NULL),
  ('BC_HLTH', 'BC_HLTH', 'Health', 'Health (HLTH)', NULL),
  ('BC_HMA', 'BC_LOCL', 'Local Government, Housing, Sport and Culture', 'Local Government, Housing, Sport and Culture (LOCL)', NULL),
  ('BC_INF', 'BC_MOTI', 'Transportation and Infrastructure', 'Transportation and Infrastructure (MOTI)', 'BC_TT'),
  ('BC_IRR', 'BC_IRR', 'Indigenous Relations and Reconciliation', 'Indigenous Relations and Reconciliation (IRR)', NULL),
  ('BC_JEG', 'BC_ECON', 'Economic Development and Tourism', 'Economic Development and Tourism (ECON)', NULL),
  ('BC_LBR', 'BC_PSEL', 'Post-Secondary Education and Labour', 'Post-Secondary Education and Labour (PSEL)', 'BC_PSFS'),
  ('BC_MCM', 'BC_EMPR', 'Energy, Mines and Petroleum Resources', 'Energy, Mines and Petroleum Resources (EMPR)', 'BC_ECS'),
  ('BC_PSFS', 'BC_PSEL', 'Post-Secondary Education and Labour', 'Post-Secondary Education and Labour (PSEL)', NULL),
  ('BC_PSSG', 'BC_PSSG', 'Public Safety and Solicitor General', 'Public Safety and Solicitor General (PSSG)', NULL),
  ('BC_SDPR', 'BC_SDEV', 'Social Development', 'Social Development (SDEV)', NULL),
  ('BC_TACS', 'BC_ECON', 'Economic Development and Tourism', 'Economic Development and Tourism (ECON)', 'BC_JEG'),
  ('BC_TT', 'BC_MOTI', 'Transportation and Infrastructure', 'Transportation and Infrastructure (MOTI)', NULL),
  ('BC_WLRS', 'BC_WLRO', 'Water, Land and Natural Resource Operations', 'Water, Land and Natural Resource Operations (WLRO)', NULL);

-- Reject missing/duplicate baseline rows rather than silently losing saved selections.
DO $$
BEGIN
  IF EXISTS (
    SELECT t.old_stem
    FROM ministry_logo_transition t
    LEFT JOIN notify.email_logo l
      ON l.file_key = 'logos/' || t.old_stem || '_H_RGB_pos.svg'
      AND l.source_code = 'SYSTEM' AND l.tenant_id IS NULL
      AND l.status_code = 'APPROVED' AND NOT l.is_deleted
    GROUP BY t.old_stem
    HAVING count(l.id) <> 1
  ) OR (
    SELECT count(*) FROM notify.email_logo
    WHERE source_code = 'SYSTEM' AND tenant_id IS NULL
      AND status_code = 'APPROVED' AND NOT is_deleted
  ) <> 24 THEN
    RAISE EXCEPTION 'Expected exactly one active system logo per legacy key; inspect catalog before rollout';
  END IF;
END $$;

-- Capture IDs before changing keys; continuing ministries retain their original UUIDs.
CREATE TEMP TABLE ministry_logo_ids ON COMMIT DROP AS
SELECT t.*, l.id,
  successor.id AS successor_id
FROM ministry_logo_transition t
JOIN notify.email_logo l
  ON l.file_key = 'logos/' || t.old_stem || '_H_RGB_pos.svg'
  AND l.source_code = 'SYSTEM' AND l.tenant_id IS NULL
  AND l.status_code = 'APPROVED' AND NOT l.is_deleted
LEFT JOIN notify.email_logo successor
  ON successor.file_key = 'logos/' || t.successor_stem || '_H_RGB_pos.svg'
  AND successor.source_code = 'SYSTEM' AND successor.tenant_id IS NULL
  AND successor.status_code = 'APPROVED' AND NOT successor.is_deleted;

UPDATE notify.tenant_settings s
SET email_logo_id = t.successor_id
FROM ministry_logo_ids t
WHERE s.email_logo_id = t.id AND t.successor_id IS NOT NULL;

UPDATE notify.event_channel_setting s
SET header_logo_id = t.successor_id
FROM ministry_logo_ids t
WHERE s.header_logo_id = t.id AND t.successor_id IS NOT NULL;

-- Retired IDs remain approved/readable and serve their successor's new artwork.
-- This preserves URLs in previously sent emails and requests queued before deployment.
UPDATE notify.email_logo l
SET name = CASE WHEN t.successor_id IS NULL THEN t.picker_name ELSE l.name END,
    display_title = t.title,
    file_key = 'logos/2026-11/' || t.new_stem || '_H_RGB_pos.svg',
    email_file_key = 'logos/2026-11/' || t.new_stem || '_H_RGB_pos.png',
    is_selectable = t.successor_id IS NULL,
    updated_at = NOW()
FROM ministry_logo_ids t
WHERE l.id = t.id;

COMMIT;
