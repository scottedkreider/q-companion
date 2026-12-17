import { randomUUID } from "node:crypto";
import { neon } from "@neondatabase/serverless";

export function neonHistoryRepository(connectionString, sql = neon(connectionString)) {
  return {
    async resolveLibrary({ issuer, subject }) {
      const [existing] = await sql`
        SELECT id FROM q_companion.libraries WHERE issuer = ${issuer} AND subject = ${subject}
      `;
      if (existing) return existing.id;

      const [claimed] = await sql`
        INSERT INTO q_companion.libraries (id, issuer, subject)
        VALUES (${randomUUID()}, ${issuer}, ${subject})
        ON CONFLICT (pilot_slot) DO NOTHING
        RETURNING id
      `;
      if (claimed) return claimed.id;

      const [concurrentClaim] = await sql`
        SELECT id FROM q_companion.libraries WHERE issuer = ${issuer} AND subject = ${subject}
      `;
      return concurrentClaim?.id ?? null;
    },

    async list(library, cursor, limit) {
      return sql`
        SELECT id, revision, created_at::text AS "createdAt", updated_at AS "updatedAt",
               snapshot ->> 'title' AS title, snapshot ->> 'savedAt' AS "savedAt"
        FROM q_companion.archives
        WHERE library_id = ${library} AND deleted_at IS NULL
          AND (${cursor?.createdAt ?? null}::timestamptz IS NULL
            OR (created_at, id) < (${cursor?.createdAt ?? null}::timestamptz, ${cursor?.id ?? null}::uuid))
        ORDER BY created_at DESC, id DESC
        LIMIT ${limit}
      `;
    },

    async get(library, id) {
      const [record] = await sql`
        SELECT id, revision, snapshot, updated_at AS "updatedAt"
        FROM q_companion.archives WHERE library_id = ${library} AND id = ${id} AND deleted_at IS NULL
      `;
      return record ?? null;
    },

    async create(library, id, snapshot) {
      const [record] = await sql`
        INSERT INTO q_companion.archives (library_id, id, snapshot)
        VALUES (${library}, ${id}, ${JSON.stringify(snapshot)}::jsonb)
        ON CONFLICT (library_id, id) DO NOTHING
        RETURNING id, revision, snapshot, updated_at AS "updatedAt"
      `;
      return record ?? null;
    },

    async update(library, id, revision, snapshot) {
      const [record] = await sql`
        UPDATE q_companion.archives
        SET snapshot = ${JSON.stringify(snapshot)}::jsonb, revision = revision + 1, updated_at = now()
        WHERE library_id = ${library} AND id = ${id} AND revision = ${revision} AND deleted_at IS NULL
        RETURNING id, revision, snapshot, updated_at AS "updatedAt"
      `;
      return record ?? null;
    },

    async remove(library, id, revision) {
      const [removed] = await sql`
        UPDATE q_companion.archives
        SET snapshot = NULL, deleted_at = now(), revision = revision + 1, updated_at = now()
        WHERE library_id = ${library} AND id = ${id} AND revision = ${revision} AND deleted_at IS NULL
        RETURNING id
      `;
      return Boolean(removed);
    },
  };
}
