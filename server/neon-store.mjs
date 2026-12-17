import { neon } from "@neondatabase/serverless";

export function createNeonStore(connectionString) {
  if (!connectionString) throw new Error("Missing database configuration");
  const sql = neon(connectionString);
  return {
    async list(owner) {
      const rows = await sql`SELECT id::text AS id, created_at AS "createdAt",
        jsonb_array_length(payload->'games') AS "gameCount"
        FROM archive_backups WHERE owner_id = ${owner} ORDER BY id DESC LIMIT 100`;
      return rows;
    },
    async get(owner, id) {
      const rows = await sql`SELECT payload AS archive, created_at AS "createdAt"
        FROM archive_backups WHERE owner_id = ${owner} AND id = ${id}::bigint`;
      return rows[0] || null;
    },
    async save(owner, archive) {
      const payload = JSON.stringify(archive);
      const rows = await sql`WITH latest AS (
          SELECT id, created_at, payload FROM archive_backups WHERE owner_id = ${owner} ORDER BY id DESC LIMIT 1
        ), inserted AS (
          INSERT INTO archive_backups (owner_id, payload)
          SELECT ${owner}, ${payload}::jsonb
          WHERE NOT EXISTS (SELECT 1 FROM latest WHERE payload = ${payload}::jsonb)
            AND (SELECT count(*) FROM archive_backups WHERE owner_id = ${owner}) < 100
          RETURNING id, created_at
        )
        SELECT id::text AS id, created_at AS "createdAt", false AS unchanged FROM inserted
        UNION ALL
        SELECT id::text AS id, created_at AS "createdAt", true AS unchanged FROM latest WHERE payload = ${payload}::jsonb`;
      return rows[0] || { limit: true };
    }
  };
}
