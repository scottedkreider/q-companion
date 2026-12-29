const assert = require("node:assert/strict");
const test = require("node:test");
const A = require("../archive-format.js");
const QC = require("../core.js");
const Board = require("../board.js");
const now = "2026-05-03T12:00:00.000Z";
const state = { ...QC.createInitialState(), playerCount: 2, players: QC.makeDefaultPlayers(2, ["A","B"]), gameStartedAt: now, gameOver: true };
const game = QC.makeGameSnapshot(state, { now, title: "Test", notes: "Example" });
const archive = games => ({ schemaVersion: 1, games });
test("a seat can be moved, swapped or cleared without changing the saved arrangement", () => {
  const seats = [null, "p1", "p2", null];
  assert.deepEqual(Board.place(seats, 0, "p1"), ["p1", null, "p2", null]);
  assert.deepEqual(Board.place(seats, 2, "p1"), [null, "p2", "p1", null]);
  assert.deepEqual(Board.place(seats, 1, null), [null, null, "p2", null]);
  assert.deepEqual(seats, [null, "p1", "p2", null]);
});
test("every perspective puts the selected seat at the bottom without mirroring", () => {
  const seats = ["top", "right", "bottom", "left"];
  seats.forEach((id, side) => {
    const turns = Board.viewFrom(side);
    const rotated = Board.rotatedSeats(seats, turns);
    assert.equal(rotated[2], id);
    assert.equal(rotated[3], seats[(side + 1) % 4]);
    assert.deepEqual(Board.rotatedSeats(rotated, (4 - turns) % 4), seats);
  });
});
test("only four optional, distinct seats from this game survive archive validation", () => {
  const saved = seats => archive([{...game, board:{version:1, tiles:[[0,0,0,0]], seats}}]);
  const valid = saved(["p1", null, null, "p2"]);
  assert.deepEqual(A.parse(A.encode(valid)), valid);
  for (const seats of [null, {}, ["p1"], ["p1", "p1", null, null], ["p3", null, null, null],
    [1, null, null, null], [null, null, null, null, null]]) {
    assert.throws(() => A.validate(saved(seats)), /Invalid saved board/);
  }
});
test("existing archive round trips, including a real scored turn", () => {
  const started = { ...state, gameOver: false, inputValue: "5" };
  const scored = QC.submitTurn(started, now);
  const snapshot = QC.makeGameSnapshot(scored, { now, title: "Scored", notes: "" });
  assert.deepEqual(A.parse(A.encode(archive([snapshot]))), archive([snapshot]));
});
test("restore preserves local, adds missing, skips duplicates and conflicting IDs", () => {
  const second = { ...game, id: "second" };
  const merged = A.merge(archive([game]), archive([{ ...game, notes: "Conflict" }, second]));
  assert.deepEqual(merged.archive.games, [game, second]);
  assert.equal(merged.added, 1); assert.equal(merged.conflicts, 1);
  assert.equal(A.merge(merged.archive, archive([second])).unchanged, 1);
});
test("JSONB key ordering does not create conflicts", () => {
  const reordered = Object.fromEntries(Object.entries(game).reverse());
  assert.equal(A.merge(archive([game]), archive([reordered])).unchanged, 1);
});
test("rejects malformed archives and unsafe render fields", () => {
  for (const input of [{ schemaVersion: 2, games: [] }, archive([game, game]), archive([{ ...game, status: "<script>" }]), archive([{ ...game, players: [{id:"p1"}] }])]) {
    assert.throws(() => A.validate(input));
  }
  assert.throws(() => A.parse("x".repeat(A.MAX_BYTES + 1), A.MAX_BYTES));
});
test("storage failure is not swallowed", () => {
  const storage = { getItem: () => "{", setItem: () => { throw Error("quota"); } };
  assert.throws(() => A.read(storage,"k")); assert.throws(() => A.write(storage,"k",archive([game])), /quota/);
});
test("archive API checks auth, validates input, and uses injected store", async () => {
  const { createHandler } = await import("../server/archive-handler.mjs");
  const key = "test-only-not-a-real-key".repeat(2);
  let records = [];
  const handle = createHandler({getSecret: () => key, getStore: () => ({
    list: async owner => records.filter(r => r.owner === owner).map(({ id }) => ({ id })),
    get: async (owner,id) => records.find(r => r.owner === owner && r.id === id),
    save: async (owner,archive) => { const item = {owner,archive,id:String(records.length+1)}; records.push(item); return {id:item.id}; }
  })});
  const req = (path="", options={}) => new Request("https://example.test/api/archive"+path,{...options,headers:{authorization:"Bearer "+key,"content-type":"application/json",...options.headers}});
  assert.equal((await handle(new Request("https://example.test/api/archive"))).status,401);
  assert.equal((await handle(req("",{method:"POST",body:"{}"}))).status,400);
  assert.equal((await handle(req("",{method:"POST",body:A.encode(archive([game])),headers:{origin:"https://evil.test"}}))).status,403);
  assert.equal((await handle(req("",{method:"POST",body:A.encode(archive([game]))}))).status,201);
  const restored = await (await handle(req("?id=1"))).json();
  assert.deepEqual(restored.archive,archive([game]));
  assert.equal((await handle(req("?id=2"))).status,404);
  assert.equal((await handle(req("",{method:"DELETE"}))).status,405);
  assert.equal((await handle(req())).headers.get("cache-control"),"no-store, private");
});

test("saved board survives notes, snapshots and archive round trips", () => {
  const board = { version: 1, tiles: [[0,0,0,1], [1,0,1,1], [1,1,1,3]] };
  const existingGame = { ...game, board };
  const updated = QC.makeGameSnapshot(state, { existingGame, now, title: "Test", notes: "Edited" });
  assert.deepEqual(A.parse(A.encode(archive([updated]))).games[0].board, board);
});

test("crossing Qwirkles can complete both a color and a shape", () => {
  const row = Array.from({length: 6}, (_, x) => [x, 0, 0, x]);
  const column = Array.from({length: 6}, (_, y) => [2, y, y, 2]);
  const tiles = [...row, ...column.slice(1)];
  assert.deepEqual(Board.inspect(tiles), {errors: [], lines: [], qwirkles: [row, column]});
});

test("only a complete, valid line counts as a Qwirkle", () => {
  const row = Array.from({length: 6}, (_, x) => [x, 0, x, 0]);
  assert.deepEqual(Board.inspect(row.slice(1)).qwirkles, []);
  for (const tiles of [
    [...row.slice(0, 5), [5, 0, 0, 0]],
    [...row.slice(0, 5), [5, 0, 5, 1]],
    [...row, [6, 0, 0, 0]],
  ]) {
    const {lines, qwirkles} = Board.inspect(tiles);
    assert.equal(lines.length, 1);
    assert.deepEqual(qwirkles, []);
  }
});

test("line exceptions require confirmation, and never override physical limits", () => {
  const check = (tiles, options = {}) => A.validate(archive([{ ...game, board: { version: 1, tiles, ...options } }]));
  const repeated = [[0,0,1,2], [1,0,1,2]];
  assert.throws(() => check(repeated), /Invalid saved board/);
  check(repeated, { asPlayed: true });
  assert.throws(() => check([[0,0,0,1], [1,0,1,1], [1,1,2,3]]));
  assert.throws(() => check([[0,0,1,2]], { photo: "data:image/png" }));
  for (const tiles of [
    [], [[0,0,6,0]], [[0,0,1,"2"]], [[91,0,0,1]], [[0,0,1,2,3]],
    [[0,0,0,1], [0,0,1,2]], [[0,0,1,2], [1,1,1,3]],
    [0,1,2,3].map(x => [x,0,0,0]),
  ]) assert.throws(() => check(tiles, { asPlayed: true }), /Invalid saved board/);
});
