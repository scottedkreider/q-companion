import archiveFormat from "../archive-format.js";

export const MAX_BACKUP_BYTES = 4_000_000;
const emptyBackup = { enabled: false, archive: null, revision: 0, backedUpAt: null };
const reply = (data, status = 200) => Response.json(data, {
  status,
  headers: { "Cache-Control": "no-store, private", "X-Content-Type-Options": "nosniff" },
});

export function createBackupHandler({ identify, getStore }) {
  return async function handle(request) {
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) {
      return reply({ error: "Cross-origin request rejected." }, 403);
    }
    try {
      const user = await identify(request);
      if (!user?.id) return reply({ error: "Sign in to use cloud backup." }, 401);
      const owner = user.id;
      const store = await getStore();

      if (request.method === "GET") return reply(await store.get(owner) ?? emptyBackup);
      if (request.method === "DELETE") return reply(await store.clear(owner));
      if (!["PUT", "PATCH"].includes(request.method)) return reply({ error: "Method not allowed." }, 405);
      if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
        return reply({ error: "JSON required." }, 415);
      }

      if (Number(request.headers.get("content-length")) > MAX_BACKUP_BYTES) {
        return reply({ error: "Cloud backup is too large. Your local games are still available." }, 413);
      }
      const raw = await request.text();
      if (new TextEncoder().encode(raw).length > MAX_BACKUP_BYTES) {
        return reply({ error: "Cloud backup is too large. Your local games are still available." }, 413);
      }
      let body;
      try { body = JSON.parse(raw); } catch { return reply({ error: "Invalid backup request." }, 400); }

      if (request.method === "PATCH") {
        if (typeof body?.enabled !== "boolean") return reply({ error: "Set Cloud Backup on or off." }, 400);
        return reply(await store.setEnabled(owner, body.enabled));
      }

      if (!Number.isInteger(body?.revision) || body.revision < 0 || body.revision >= 2147483647) {
        return reply({ error: "Invalid backup revision." }, 400);
      }
      let archive;
      try { archive = archiveFormat.validate(body.archive); }
      catch { return reply({ error: "Invalid game history." }, 400); }
      if (!archive.games.length) return reply({ error: "There are no games to back up." }, 400);

      const saved = await store.save(owner, archive, body.revision);
      if (!saved) return reply({ error: "The cloud backup changed. Reopen the app and restore if needed." }, 409);
      return reply(saved);
    } catch {
      return reply({ error: "Cloud backup unavailable. Local games are still available." }, 503);
    }
  };
}
