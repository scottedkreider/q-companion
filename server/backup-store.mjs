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
    async get(owner) {
      const row = await scoped(owner, sql`
        SELECT enabled, archive, revision, backed_up_at AS "backedUpAt"
        FROM qcloud.account_backups WHERE owner_id = ${owner}`);
      if (!row?.archive?.deletedIds) return row;
      const { deletedIds, ...archive } = row.archive;
      return { ...row, deletedIds, archive: archive.games.length ? archive : null };
    },
    setEnabled(owner, enabled) {
      return scoped(owner, sql`
        INSERT INTO qcloud.account_backups (owner_id, enabled)
        VALUES (${owner}, ${enabled})
        ON CONFLICT (owner_id) DO UPDATE SET enabled = EXCLUDED.enabled
        RETURNING enabled, revision, backed_up_at AS "backedUpAt"`);
    },
    save(owner, archive, expectedRevision, { manual = false, deletedIds = [] } = {}) {
      // Keep deletion markers in the same revision-checked JSONB write, even for the last game.
      const snapshot = deletedIds.length
        ? { schemaVersion: 1, games: archive?.games ?? [], deletedIds }
        : archive;
      const payload = snapshot ? JSON.stringify(snapshot) : null;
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
            backed_up_at = CASE WHEN ${!!archive} THEN now() ELSE NULL END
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
