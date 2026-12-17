import { test } from "node:test";
import assert from "node:assert/strict";
import QC from "../core.js";
import archive from "../history-format.js";
import { historyService } from "../server/history-service.mjs";

function makeFinished(title = "Sunday game", id = "game-1778009037927") {
  let state = { ...QC.createInitialState(), playerCount: 2, players: QC.makeDefaultPlayers(2) };
  state = QC.submitTurn({ ...state, inputValue: "11" }, "2026-12-15T19:00:00.000Z");
  state = QC.editTurnScore(state, state.turnHistory[0].id, 13, "2026-12-15T19:01:00.000Z");
  return QC.makeGameSnapshot({ ...state, gameOver: true, gameEndReason: "manual" }, {
    id, title, notes: "A late exchange.", now: "2026-12-15T20:00:00.000Z",
  });
}

test("history export round-trips an edited score and original local ID", () => {
  const game = makeFinished();
  const [restored] = archive.importHistory(archive.exportHistory([game]));
  assert.equal(restored.id, game.id);
  assert.equal(restored.turnHistory[0].originalPreEndBonusTotal, 11);
  assert.equal(restored.turnHistory[0].turnTotal, 13);
  assert.equal(restored.assignsWinner, false);
  assert.ok(archive.sameGame(restored, game));
  assert.throws(() => archive.importHistory(archive.exportHistory([{ ...game, players: [] }])), /invalid game/);
  assert.throws(() => archive.importHistory('{"format":"q-companion.history","schemaVersion":2,"games":[]}'), /supported version/);
});

test("same-ID conflicts preserve both versions and replay without duplicates", async () => {
  const game = makeFinished();
  const edit = { ...game, notes: "Second version." };
  assert.equal(await archive.cloudId(game), await archive.cloudId(edit));
  assert.notEqual(await archive.cloudId(game), await archive.cloudId({ ...game, gameStartedAt: game.savedAt }));
  const report = await archive.planImport([game], [edit, edit], true);
  assert.equal(report.added, 1);
  assert.equal(report.games.length, 2);
  assert.equal(report.games[0].notes, game.notes);
  const replay = await archive.planImport(report.games, [edit], true);
  assert.equal(replay.added, 0);
  assert.equal(replay.games[1].notes, edit.notes);
});

test("API enforces ownership, revision checks, safe retry, and deletion", async () => {
  const records = new Map();
  const key = (library, id) => `${library}/${id}`;
  const repository = {
    resolveLibrary: async ({ subject }) => subject,
    get: async (library, id) => {
      const row = records.get(key(library, id));
      return row?.snapshot ? row : null;
    },
    create: async (library, id, snapshot) => {
      const idx = key(library, id);
      if (records.has(idx)) return null;
      const row = { id, snapshot, revision: 1 };
      records.set(idx, row);
      return row;
    },
    update: async (library, id, revision, snapshot) => {
      const row = records.get(key(library, id));
      if (row?.revision !== revision || !row?.snapshot) return null;
      const updated = { id, snapshot, revision: revision + 1 };
      records.set(key(library, id), updated);
      return updated;
    },
    remove: async (library, id, revision) => {
      const row = records.get(key(library, id));
      if (row?.revision !== revision || !row?.snapshot) return false;
      records.set(key(library, id), { ...row, snapshot: null });
      return true;
    },
  };
  const game = makeFinished();
  const id = await archive.cloudId(game);
  const origin = "https://q.example";
  function call(method, { headers = {}, snapshot, owner = "first", allowed = true } = {}) {
    const request = new Request(`${origin}/api/v1/history/${id}`, {
      method,
      headers: { origin, ...(snapshot ? { "content-type": "application/json" } : {}), ...headers },
      body: snapshot ? JSON.stringify({ schemaVersion: 1, game: snapshot }) : undefined,
    });
    return historyService(request, {
      repository, origin, id,
      identity: async () => owner ? { issuer: "test", subject: owner, allowed } : null,
    });
  }
  assert.equal((await call("GET", { owner: null })).status, 401);
  assert.equal((await call("GET", { allowed: false })).status, 403);
  assert.equal((await call("PUT", { snapshot: game })).status, 428);
  assert.equal((await call("PUT", { headers: { origin: "https://other.example" }, snapshot: game })).status, 403);
  const create = { headers: { "if-none-match": "*" }, snapshot: game };
  const first = await call("PUT", create);
  assert.equal(first.status, 201);
  assert.equal(first.headers.get("etag"), '"1"');
  assert.equal((await call("PUT", create)).status, 200);
  assert.equal((await call("GET", { owner: "other" })).status, 404);

  const edit = { headers: { "if-match": '"1"' }, snapshot: { ...game, notes: "Cloud edit." } };
  assert.equal((await call("PUT", edit)).headers.get("etag"), '"2"');
  assert.equal((await call("PUT", edit)).status, 200);
  assert.equal((await call("PUT", create)).status, 412);
  assert.equal((await call("DELETE", { headers: { "if-match": '"1"' } })).status, 412);
  assert.equal((await call("DELETE", { headers: { "if-match": '"2"' }, owner: "other" })).status, 404);
  assert.equal((await call("DELETE", { headers: { "if-match": '"2"' } })).status, 204);
  assert.equal((await call("PUT", create)).status, 412);
  assert.equal((await call("GET")).status, 404);
});
