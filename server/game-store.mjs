import { neon } from "@neondatabase/serverless";
import { createHash } from "node:crypto";
import archiveFormat from "../archive-format.js";

export function createGameStore(url) {
  if (!url) throw new Error("Database not configured.");
  const sql = neon(url);
  // The API has already verified the identity. Set the owner for this transaction only.
  async function scoped(owner, query) {
    const [, rows] = await sql.transaction([sql`SELECT set_config(\'qcloud.owner\', ${owner}, true)`, query]);
    return rows;
  }
  return {
    async list(owner, cursor = "") {
      const rows = await scoped(owner, sql`SELECT game_id AS "id", revision, updated_at AS "updatedAt", payload AS game
        FROM qcloud.saved_games WHERE owner_id=${owner} AND deleted_at IS NULL AND game_id>${cursor}
        ORDER BY game_id LIMIT 5`);
      return { records: rows, next: rows.length===5 ? rows[4].id : null };
    },
    async get(owner,id,revision) {
      if (revision !== null) {
        const rows = await scoped(owner, sql`SELECT game_id AS id, revision, payload AS game, created_at AS "updatedAt"
          FROM qcloud.saved_game_versions WHERE owner_id=${owner} AND game_id=${id} AND revision=${revision}`);
        if (rows.length) return rows[0];
      }
      const rows = await scoped(owner, sql`SELECT game_id AS id, revision, payload AS game, updated_at AS "updatedAt", deleted_at IS NOT NULL AS deleted
        FROM qcloud.saved_games WHERE owner_id=${owner} AND game_id=${id}`);
      const result=rows[0];
      if (!result || (revision!==null && result.revision!==revision)) return null;
      return result;
    },
    async versions(owner,id) {
      return await scoped(owner, sql`SELECT revision, created_at AS "createdAt" FROM qcloud.saved_game_versions
        WHERE owner_id=${owner} AND game_id=${id} ORDER BY revision DESC`);
    },
    async put(owner,game,base) {
      const hash=createHash("sha256").update(archiveFormat.canonical(game)).digest("hex");
      const rows=await scoped(owner, sql`SELECT qcloud.put_game(${owner},${game.id},${base},${JSON.stringify(game)}::jsonb,${hash}) AS result`);
      return rows[0].result;
    },
    async remove(owner,id,base) {
      const rows=await scoped(owner, sql`SELECT qcloud.remove_games(${owner},${id},${base}) AS result`);
      return rows[0].result;
    }
  };
}
