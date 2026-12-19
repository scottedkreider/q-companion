import { neon } from "@neondatabase/serverless";

export function createBackupStore(url) {
  const sql = neon(url);
  async function scoped(owner, query) {
    const [, rows] = await sql.transaction([
      sql`SELECT set_config('qcloud.owner', ${owner}, true)`,
      query,
    ]);
    return rows[0] ?? null;
  }

  return {
    get(owner) {
      return scoped(owner, sql`
        SELECT enabled, archive, revision, backed_up_at AS "backedUpAt"
        FROM qcloud.account_backups WHERE owner_id = ${owner}`);
    },
    setEnabled(owner, enabled) {
      return scoped(owner, sql`
        INSERT INTO qcloud.account_backups (owner_id, enabled)
        VALUES (${owner}, ${enabled})
        ON CONFLICT (owner_id) DO UPDATE SET enabled = EXCLUDED.enabled
        RETURNING enabled, revision, backed_up_at AS "backedUpAt"`);
    },
    save(owner, archive, expectedRevision, { manual = false } = {}) {
      const payload = archive ? JSON.stringify(archive) : null;
      if (manual && expectedRevision === 0) {
        return scoped(owner, sql`
          INSERT INTO qcloud.account_backups (owner_id, archive, revision, backed_up_at)
          VALUES (${owner}, ${payload}::jsonb, 1, now())
          ON CONFLICT (owner_id) DO UPDATE SET archive = EXCLUDED.archive,
            revision = 1, backed_up_at = EXCLUDED.backed_up_at
          WHERE account_backups.revision = 0
          RETURNING enabled, revision, backed_up_at AS "backedUpAt"`);
      }

      return scoped(owner, sql`
        UPDATE qcloud.account_backups
        SET archive = ${payload}::jsonb, revision = revision + 1,
            backed_up_at = CASE WHEN ${payload}::jsonb IS NULL THEN NULL ELSE now() END
        WHERE owner_id = ${owner} AND (enabled OR ${manual}) AND revision = ${expectedRevision}
        RETURNING enabled, revision, backed_up_at AS "backedUpAt"`);
    },
    clear(owner) {
      return scoped(owner, sql`
        INSERT INTO qcloud.account_backups (owner_id) VALUES (${owner})
        ON CONFLICT (owner_id) DO UPDATE
        SET enabled = false, archive = NULL, backed_up_at = NULL,
            revision = account_backups.revision + 1
        RETURNING enabled, archive, revision, backed_up_at AS "backedUpAt"`);
    },
  };
}
