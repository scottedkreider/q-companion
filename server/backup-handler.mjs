import archiveFormat from "../archive-format.js";

export const MAX_BACKUP_BYTES = 4_000_000;
const emptyBackup = { enabled: false, archive: null, revision: 0, backedUpAt: null };
const validRevision = value => Number.isInteger(value) && value >= 0 && value < 2147483647;
const reply = (data, status = 200) => Response.json(data, {
  status,
  headers: { "Cache-Control": "no-store, private", "X-Content-Type-Options": "nosniff" },
});
const changed = () => reply({ error: "Cloud history changed. Try again." }, 409);
// Older clients immediately retry conflicts after merging. Stop that loop for a deleted ID.
const deleted = () => reply({ error: "A game was deleted on another device. Reload to refresh your history." }, 422);
const tooLarge = () => reply({ error: "Cloud backup is too large. Your local games are still available." }, 413);

async function changeGame(store, owner, revision, gameId, game) {
  const backup = await store.get(owner) ?? emptyBackup;
  const games = backup.archive?.games ?? [];
  const previous = games.find(entry => entry.id === gameId);
  const alreadySaved = game && previous && archiveFormat.canonical(previous) === archiveFormat.canonical(game);
  if (alreadySaved || (!game && !previous)) return reply(backup);
  if (backup.revision !== revision) return changed();
  const previousDeletes = backup.deletedIds ?? [];
  if (game && previousDeletes.includes(gameId)) return deleted();
  const deletedIds = game ? previousDeletes : [...previousDeletes, gameId];

  const remaining = games.filter(entry => entry.id !== gameId);
  const next = game ? [game, ...remaining] : remaining;
  const archive = next.length ? { schemaVersion: 1, games: next } : null;
  if (archive) {
    try { archiveFormat.encode(archive, MAX_BACKUP_BYTES); }
    catch { return tooLarge(); }
  }
  const saved = await store.save(owner, archive, revision, { manual: true, deletedIds });
  return saved ? reply({ ...saved, archive, deletedIds }) : changed();
}

export function createBackupHandler({ identify, getStore }) {
  return async function handle(request) {
    const url = new URL(request.url);
    const origin = request.headers.get("origin");
    if (origin && origin !== url.origin) return reply({ error: "Cross-origin request rejected." }, 403);
    try {
      const user = await identify(request);
      if (!user?.id) return reply({ error: "Sign in to use cloud backup." }, 401);
      const owner = user.id;
      const store = await getStore();

      if (request.method === "GET") return reply(await store.get(owner) ?? emptyBackup);
      if (request.method === "DELETE") {
        if (!url.search) return reply(await store.clear(owner));
        const gameId = url.searchParams.get("game");
        const revision = url.searchParams.get("revision");
        if (!gameId || gameId.length > 200 || !/^\d+$/.test(revision ?? "") || !validRevision(Number(revision))) {
          return reply({ error: "Invalid saved game reference." }, 400);
        }
        return await changeGame(store, owner, Number(revision), gameId);
      }

      if (!["PUT", "PATCH", "POST"].includes(request.method)) return reply({ error: "Method not allowed." }, 405);
      if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
        return reply({ error: "JSON required." }, 415);
      }
      if (Number(request.headers.get("content-length")) > MAX_BACKUP_BYTES) return tooLarge();
      const raw = await request.text();
      if (new TextEncoder().encode(raw).length > MAX_BACKUP_BYTES) return tooLarge();
      let body;
      try { body = JSON.parse(raw); } catch { return reply({ error: "Invalid backup request." }, 400); }

      if (request.method === "PATCH") {
        if (typeof body?.enabled !== "boolean") return reply({ error: "Set Cloud Backup on or off." }, 400);
        return reply(await store.setEnabled(owner, body.enabled));
      }

      if (!validRevision(body?.revision)) return reply({ error: "Invalid backup revision." }, 400);
      if (request.method === "POST") {
        let game;
        try {
          [game] = archiveFormat.validate({ schemaVersion: 1, games: [body.game] }).games;
        } catch {
          return reply({ error: "Invalid saved game." }, 400);
        }
        return await changeGame(store, owner, body.revision, game.id, game);
      }

      let archive;
      try { archive = archiveFormat.validate(body.archive); }
      catch { return reply({ error: "Invalid game history." }, 400); }
      if (!archive.games.length) return reply({ error: "There are no games to back up." }, 400);

      // Never trust a client's deletion list. The conditional write also covers a
      // concurrent delete between this read and save.
      const current = await store.get(owner) ?? emptyBackup;
      if (current.revision !== body.revision) return changed();
      const deletedIds = current.deletedIds ?? [];
      const removed = new Set(deletedIds);
      if (archive.games.some(game => removed.has(game.id))) return deleted();
      const saved = await store.save(owner, archive, body.revision, { deletedIds });
      return saved ? reply({ ...saved, deletedIds }) : changed();
    } catch {
      return reply({ error: "Cloud backup unavailable. Local games are still available." }, 503);
    }
  };
}
