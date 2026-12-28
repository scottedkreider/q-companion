(function (root, factory) {
  const api = factory(typeof module === "object" && module.exports ? require("./board.js") : root.QCBoard);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.QCArchive = api;
})(globalThis, function (board) {
  "use strict";
  const MAX_BYTES = 500000;
  const MAX_LOCAL_BYTES = 5000000;
  const MAX_GAMES = 2000;
  const obj = v => v !== null && typeof v === "object" && !Array.isArray(v);
  const str = (v, max = 100000) => typeof v === "string" && v.length <= max;
  const id = v => str(v, 200) && v.length > 0;
  const num = v => Number.isSafeInteger(v) && v >= 0;
  const positive = v => num(v) && v > 0;
  const date = v => str(v, 100) && Number.isFinite(Date.parse(v));
  const nullableDate = v => v == null || date(v);
  const fail = msg => { throw new Error(msg); };
  function validateGame(g) {
    if (!obj(g) || !id(g.id) || !str(g.title) || !str(g.notes) ||
        !date(g.savedAt) || !nullableDate(g.updatedAt) ||
        !["finished", "in progress"].includes(g.status) ||
        !nullableDate(g.gameStartedAt) || !nullableDate(g.gameEndedAt) ||
        ![2, 3, 4].includes(g.playerCount) ||
        !Array.isArray(g.players) || g.players.length !== g.playerCount ||
        !Array.isArray(g.turnHistory) || g.turnHistory.length > 5000 ||
        typeof g.assignsWinner !== "boolean") fail("Invalid saved game.");
    const ids = new Set();
    for (const p of g.players) {
      if (!obj(p) || !id(p.id) || ids.has(p.id) || !str(p.name, 10000) || !num(p.score)) fail("Invalid player.");
      ids.add(p.id);
    }
    if ("board" in g && (g.status !== "finished" || !board.valid(g.board, g.players))) fail("Invalid saved board.");
    for (const t of g.turnHistory) {
      if (!obj(t) || (t.id != null && !id(t.id)) || !ids.has(t.playerId) ||
          !str(t.playerName, 10000) || !positive(t.turnNumber) ||
          !positive(t.roundNumber) || t.roundNumber > 5000 ||
          !["baseScore","lineBonus","lastTileBonus","turnTotal","runningTotal"].every(k => num(t[k])) ||
          !nullableDate(t.timestamp) || typeof t.isLastTile !== "boolean" ||
          (t.manuallyEdited != null && typeof t.manuallyEdited !== "boolean") ||
          (t.originalPreEndBonusTotal != null && !num(t.originalPreEndBonusTotal)) ||
          !nullableDate(t.editedAt)) fail("Invalid saved turn.");
    }
    return g;
  }
  function canonical(v) {
    if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
    if (obj(v)) return "{" + Object.keys(v).sort().map(k => JSON.stringify(k) + ":" + canonical(v[k])).join(",") + "}";
    return JSON.stringify(v);
  }
  function validate(value) {
    if (!obj(value) || value.schemaVersion !== 1 || !Array.isArray(value.games) ||
        value.games.length > MAX_GAMES) fail("Unsupported archive format.");
    const ids = new Set();
    for (const g of value.games) {
      validateGame(g);
      if (ids.has(g.id)) fail("Duplicate game ID in archive.");
      ids.add(g.id);
    }
    return { schemaVersion: 1, games: value.games };
  }
  function encode(value, max = MAX_LOCAL_BYTES) {
    const valid = validate(value);
    const text = JSON.stringify(valid);
    if (new TextEncoder().encode(text).length > max) fail("Archive exceeds the size limit for this operation.");
    return text;
  }
  function parse(text, max = MAX_LOCAL_BYTES) {
    if (typeof text !== "string" || new TextEncoder().encode(text).length > max) fail("Archive exceeds the size limit for this operation.");
    let value;
    try { value = JSON.parse(text); } catch { fail("Invalid JSON archive."); }
    return validate(value);
  }
  function read(storage, key) {
    const raw = storage.getItem(key);
    return raw === null ? { schemaVersion: 1, games: [] } : parse(raw, MAX_LOCAL_BYTES + 256);
  }
  function merge(local, incoming) {
    local = validate(local); incoming = validate(incoming);
    const byId = new Map(local.games.map(g => [g.id, g]));
    const added = [];
    let unchanged = 0, conflicts = 0;
    for (const g of incoming.games) {
      if (!byId.has(g.id)) { added.push(g); byId.set(g.id, g); }
      else if (canonical(byId.get(g.id)) === canonical(g)) unchanged++;
      else conflicts++;
    }
    const archive = { schemaVersion: 1, games: [...local.games, ...added] };
    encode(archive);
    return { archive, added: added.length, unchanged, conflicts };
  }
  function write(storage, key, archive) {
    const value = parse(encode(archive));
    storage.setItem(key, JSON.stringify({ ...value, savedAt: new Date().toISOString() }));
  }
  return { MAX_BYTES, MAX_LOCAL_BYTES, MAX_GAMES, validate, encode, parse, read, merge, write, canonical };
});
