import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import * as path from 'node:path'
import { Client } from 'pg'
import { SYSTEM_EMAIL_LOGO_KEYS } from '../src/api/email-logo/email-logo.constants'

// Explicit opt-in only. Uses its own random schema, never the application's notify schema.
const databaseUrl = process.env.LOGO_MIGRATION_TEST_DATABASE_URL
describe.skipIf(!databaseUrl)('V90 ministry logo migration (PostgreSQL)', () => {
  let client: Client
  let schema: string
  const migrationDirectory = path.resolve(process.cwd(), '../migrations/sql')
  const sql = (statement: string) => client.query(statement.replaceAll('notify.', `${schema}.`))
  const migrate = async (filename: string) =>
    sql(await readFile(path.join(migrationDirectory, filename), 'utf8'))

  beforeEach(async () => {
    schema = `logo_test_${randomUUID().replaceAll('-', '')}`
    client = new Client({ connectionString: databaseUrl })
    await client.connect()
    await client.query(`CREATE SCHEMA ${schema}`)
    await sql(`
      CREATE TABLE notify.tenant_settings (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        use_custom_email_header BOOLEAN DEFAULT TRUE
      );
      CREATE TABLE notify.event_channel_setting (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        header_logo_id UUID,
        header_title TEXT
      );
    `)
    for (const filename of [
      'V55__create_email_logo_tables.sql',
      'V56__seed_system_email_logos.sql',
      'V64__replace_system_email_logos_with_approved_svgs.sql',
      'V68__add_recommended_bc_email_logo.sql',
      'V69__set_default_email_logo.sql',
      'V70__email_logo_display_titles.sql',
      'V75__email_logo_email_file_key.sql',
    ]) {
      await migrate(filename)
    }
    await sql(`
      ALTER TABLE notify.event_channel_setting ADD FOREIGN KEY (header_logo_id) REFERENCES notify.email_logo(id);
      INSERT INTO notify.tenant_settings (id, email_logo_id) SELECT id, id FROM notify.email_logo;
      INSERT INTO notify.event_channel_setting (id, header_logo_id, header_title)
        SELECT id, id, 'Keep this custom title' FROM notify.email_logo;
      INSERT INTO notify.tenant_settings (email_logo_id) VALUES (NULL);
      INSERT INTO notify.event_channel_setting (header_logo_id) VALUES (NULL);
      CREATE TABLE notify.original_logo AS SELECT * FROM notify.email_logo;
    `)
  }, 30_000)

  afterEach(async () => {
    if (!client) return
    try {
      await client.query('ROLLBACK')
      await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
    } finally {
      await client.end()
    }
  })

  it('preserves IDs, migrates saved selections, and keeps legacy images readable', async () => {
    await migrate('V90__refresh_ministry_email_logos.sql')
    const { rows: logos } = await sql('SELECT * FROM notify.email_logo')
    expect(logos).toHaveLength(24)
    expect(logos.filter((logo) => logo.is_selectable)).toHaveLength(19)
    expect(logos.filter((logo) => !logo.is_selectable)).toHaveLength(5)
    expect(logos.every((logo) => logo.status_code === 'APPROVED' && !logo.is_deleted)).toBe(true)
    expect(logos.filter((logo) => logo.is_default)).toHaveLength(1)
    const keys = logos
      .filter((logo) => logo.is_selectable)
      .flatMap((logo) => [logo.file_key, logo.email_file_key])
    expect(keys.sort()).toEqual([...SYSTEM_EMAIL_LOGO_KEYS].sort())

    const { rows: original } = await sql('SELECT * FROM notify.original_logo')
    const byOldStem = (stem: string) =>
      original.find((logo) => logo.file_key === `logos/${stem}_H_RGB_pos.svg`)
    const successors: Record<string, string> = {
      BC_EMCR: 'BC_PSSG',
      BC_INF: 'BC_TT',
      BC_TACS: 'BC_JEG',
      BC_LBR: 'BC_PSFS',
      BC_MCM: 'BC_ECS',
    }
    for (const old of original) {
      const stem = old.file_key.replace('logos/', '').replace('_H_RGB_pos.svg', '')
      const targetId = successors[stem] ? byOldStem(successors[stem]).id : old.id
      const {
        rows: [tenant],
      } = await sql(`SELECT email_logo_id FROM notify.tenant_settings WHERE id = '${old.id}'`)
      const {
        rows: [event],
      } = await sql(
        `SELECT header_logo_id, header_title FROM notify.event_channel_setting WHERE id = '${old.id}'`,
      )
      expect(tenant.email_logo_id).toBe(targetId)
      expect(event.header_logo_id).toBe(targetId)
      expect(event.header_title).toBe('Keep this custom title')
      const legacy = logos.find((logo) => logo.id === old.id)
      const target = logos.find((logo) => logo.id === targetId)
      expect(legacy.file_key).toBe(target.file_key)
      expect(legacy.email_file_key).toBe(target.email_file_key)
    }
    expect(
      (await sql('SELECT * FROM notify.tenant_settings WHERE email_logo_id IS NULL')).rows,
    ).toHaveLength(1)
    expect(
      (await sql('SELECT * FROM notify.event_channel_setting WHERE header_logo_id IS NULL')).rows,
    ).toHaveLength(1)
  })

  it('rolls back without moving selections when the baseline catalog is ambiguous', async () => {
    await sql(`INSERT INTO notify.email_logo (name, file_key, source_code, status_code)
      SELECT name, file_key, source_code, status_code FROM notify.email_logo WHERE file_key = 'logos/BC_HLTH_H_RGB_pos.svg'`)
    await expect(migrate('V90__refresh_ministry_email_logos.sql')).rejects.toThrow(
      'Expected exactly one active system logo',
    )
    await client.query('ROLLBACK')
    const { rows } = await sql(`SELECT s.email_logo_id, old.id FROM notify.tenant_settings s
      JOIN notify.original_logo old ON old.id = s.id`)
    expect(rows.every((row) => row.email_logo_id === row.id)).toBe(true)
    expect(
      (
        await sql(`SELECT column_name FROM information_schema.columns
      WHERE table_schema = '${schema}' AND table_name = 'email_logo' AND column_name = 'is_selectable'`)
      ).rows,
    ).toHaveLength(0)
  })
})
