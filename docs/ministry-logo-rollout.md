# Ministry logo rollout: November 2026

The application will offer 18 ministries plus the BC mark. The canonical artwork
is `migrations/assets/email-logos`: 19 SVGs and 19 PNGs supplied for this rollout.
The user's staging folder `email-logos updated` is not read at runtime.

## Before deploying this branch to each environment

Use your existing AWS CLI credentials/profile for the B.C. object store. Run from
the repository root in PowerShell. The script defaults to verification only.
Add `-Upload` to upload missing objects, then download and SHA256-verify all 38.
It refuses to overwrite different existing objects. No object is deleted.

```powershell
# Development first, then test, then production when ready for each deployment.
.\migrations\upload-ministry-logos.ps1 -Bucket notify-dev -Upload
.\migrations\upload-ministry-logos.ps1 -Bucket notify-test -Upload
.\migrations\upload-ministry-logos.ps1 -Bucket notify-prod -Upload

# Optional named credentials profile:
.\migrations\upload-ministry-logos.ps1 -Bucket notify-dev -Profile YOUR_PROFILE -Upload

# Repeat verification without uploads:
.\migrations\upload-ministry-logos.ps1 -Bucket notify-prod
```

Destination endpoint: `https://commonservices.objectstore.gov.bc.ca`.
Destination prefix: `logos/2026-11/` in the selected bucket. No public ACL or
bucket-policy change is required: the backend serves images through its public
logo endpoint. Upload the **files**, not an extra enclosing folder. Example:
`s3://notify-prod/logos/2026-11/BC_HLTH_H_RGB_pos.png`.

Stop if any upload/verification fails. A conflicting object at a new revision
must be investigated before deployment; do not overwrite a revision already used
by an application. Retain all old `logos/BC_...` and `logos/BCID...` objects.

The application still seeds missing assets on startup, but deployment runs
Flyway before that startup. Pre-upload is necessary so running instances can
serve new database references immediately. No deployment-pipeline change is
needed when this manual prerequisite is completed.

## Branch changes

- New immutable object keys for all 38 files, including unchanged ministries.
- V90 preserves the 19 continuing logo UUIDs, refreshes names, display titles and
  both artwork keys, and preserves the default BC mark.
- Five legacy rows are hidden with `is_selectable = false`, rather than deleted.
  Their image endpoints remain readable and reference successor artwork.
- Saved tenant and event selections are transferred to successor UUIDs. Null
  selections still inherit normally. Custom event titles are left intact.
- New image URLs include `revision=2026-11`, bypassing old cached URLs.
- Historical migrations, old S3 objects and tenant-provided artwork are untouched.

Agreed branding defaults for discontinued ministries:

| Legacy | Successor |
| --- | --- |
| EMCR | Public Safety and Solicitor General |
| Infrastructure | Transportation and Infrastructure |
| TACS | Economic Development and Tourism |
| Labour | Post-Secondary Education and Labour |
| Mining and Critical Minerals | Energy, Mines and Petroleum Resources |

V90 stops if any of the 24 expected legacy keys is absent or duplicated, or if
additional active approved global system rows exist. Resolve catalog discrepancies before retrying;
do not edit already-applied migrations. This migration assumes the V64/V68
baseline, not an already manually rewritten catalog.

## Deployment and verification

1. Verify S3 as above and record a database backup/snapshot before V90. Preserve
   the original logo rows and tenant/event selection values for rollback.
2. Deploy normally; the existing Flyway init container applies V90.
3. Check the picker contains 19 system choices (18 ministries and the BC mark).
4. Check existing Health and Citizens' Services configurations keep their IDs
   and render the new SVG in previews and PNG in emails.
5. Check configurations for all five discontinued ministries use their agreed
   successors. Check custom event titles and null/inherited selections.
6. Request previously recorded legacy UUID image URLs: they remain readable.

Read-only database verification after migration:

```sql
SELECT name, id, file_key, email_file_key, is_default
FROM notify.email_logo
WHERE source_code = 'SYSTEM' AND status_code = 'APPROVED'
  AND NOT is_deleted AND is_selectable
ORDER BY name;
-- Expected: 19 baseline system rows, each using logos/2026-11/.

SELECT 'tenant' AS source, count(*) AS hidden_selections
FROM notify.tenant_settings s JOIN notify.email_logo l ON l.id = s.email_logo_id
WHERE NOT l.is_selectable
UNION ALL
SELECT 'event', count(*)
FROM notify.event_channel_setting s JOIN notify.email_logo l ON l.id = s.header_logo_id
WHERE NOT l.is_selectable;
-- Expected: zero in both rows immediately after migration.
```

The selector only hides legacy choices; approved legacy IDs are intentionally
still accepted by ID for compatibility with old clients, queued messages and
old URLs. Such IDs serve successor artwork.

Already-delivered emails cannot be rewritten. Their URLs resolve to new artwork
when fetched again, but email-provider caches may retain previously fetched
images. Revisioned URLs address future previews and sends.

## Rollback

Rolling back application code alone does not undo V90. Restore the original
logo metadata and saved selection values from the pre-rollout snapshot using
the team's database rollback procedure (or prepare a reviewed forward repair).
Do not delete Flyway history or rerun V64. Keep both S3 prefixes for rollback.
The old application ignores `is_selectable`, so it would expose the five hidden
rows; coordinate a code/database rollback rather than reverting only code.

## Automated checks

From `backend`, run the focused unit tests:

```powershell
npx vitest run src/api/email-logo src/api/tenant-settings/tenant-settings.controller.spec.ts src/api/templates/email-template-layout.service.spec.ts
npx tsc --noEmit --incremental false -p tsconfig.build.json
```

The PostgreSQL migration regression test is opt-in. Set
`LOGO_MIGRATION_TEST_DATABASE_URL` to a development/test PostgreSQL connection
with permission to create schemas, then run:

```powershell
npx vitest run test/ministry-logo-migration.e2e-spec.ts
```

It creates and drops a uniquely named test schema, leaving the application's
`notify` schema untouched. It checks all 24 saved tenant/event selections,
19 selectable entries, 38 asset keys, historical IDs, null inheritance and
rollback on a duplicate baseline row. Without that variable, it is skipped.
