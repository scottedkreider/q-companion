import assert from "node:assert/strict";
import test from "node:test";
import { generateKeyPair, SignJWT } from "jose";
import QC from "../core.js";
import createStorage from "../account-storage.js";
import { createIdentityVerifier } from "../server/identity.mjs";
import { createBackupHandler } from "../server/backup-handler.mjs";

const now = "2026-05-03T12:00:00.000Z";
const state = {
  ...QC.createInitialState(),
  playerCount: 2,
  players: QC.makeDefaultPlayers(2, ["A", "B"]),
  gameStartedAt: now,
  gameOver: true,
};
const game = QC.makeGameSnapshot(state, { now, title: "Game", notes: "" });
const archive = { schemaVersion: 1, games: [game] };

test("guest and account archives retain their existing storage keys", () => {
  const values = new Map();
  const root = {
    localStorage: {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
      removeItem: key => values.delete(key),
    },
  };
  values.set("q-companion.gameArchive.v1", JSON.stringify(archive));
  const storage = createStorage(root);
  storage.setScope("A");
  assert.equal(values.has("q-companion.gameArchive.v1.account.A"), false);
  assert.equal(storage.read().games.length, 0);
  storage.saveGames([game], "A", 2);
  assert.equal(createStorage(root).read().backupRevision, 2);
  storage.saveGames([]);
  assert.equal(values.has("q-companion.gameArchive.v1.account.A"), true);
  storage.setScope("B");
  assert.equal(storage.read().games.length, 0);
  storage.setScope("");
  assert.deepEqual(storage.read().games, [game]);
});

test("signed JWT requires the expected issuer, audience and verified identity", async () => {
  const { privateKey, publicKey } = await generateKeyPair("EdDSA");
  const origin = "https://auth.example.test";
  const identify = createIdentityVerifier(origin + "/db/auth", origin + "/jwks", { keys: publicKey });
  const sign = (payload = {}, issuer = origin, audience = origin, expiry = "15m") =>
    new SignJWT({ role: "authenticated", emailVerified: true, ...payload })
      .setProtectedHeader({ alg: "EdDSA" }).setSubject("A").setIssuer(issuer).setAudience(audience)
      .setIssuedAt().setExpirationTime(expiry).sign(privateKey);
  const req = (token, expected = "A") => new Request("https://app.example.test/api/backup", {
    headers: { authorization: "Bearer " + token, "x-qc-owner": expected },
  });

  assert.deepEqual(await identify(req(await sign())), { id: "A" });
  assert.equal(await identify(req(await sign(), "B")), null);
  for (const token of [
    await sign({ role: "anonymous" }), await sign({ emailVerified: false }),
    await sign({}, "https://wrong.test"), await sign({}, origin, "wrong"),
    await sign({}, origin, origin, "-1m"), "forged",
  ]) assert.equal(await identify(req(token)), null);
});

test("cloud backup is opt-in, scoped to the signed-in owner, and restorable after turning off", async () => {
  const rows = new Map();
  const empty = { enabled: false, archive: null, revision: 0, backedUpAt: null };
  const read = owner => rows.get(owner) ?? empty;
  const write = (owner, patch) => {
    const current = { ...read(owner), ...patch };
    rows.set(owner, current);
    return current;
  };
  const store = {
    get: read,
    setEnabled: (owner, enabled) => write(owner, { enabled }),
    save: (owner, snapshot, revision, { manual = false } = {}) => (manual || read(owner).enabled) && read(owner).revision === revision
      ? write(owner, { archive: snapshot, revision: revision + 1, backedUpAt: now }) : null,
    clear: owner => write(owner, { ...empty, revision: read(owner).revision + 1 }),
  };
  let actor = "A";
  const handle = createBackupHandler({ identify: () => actor ? { id: actor } : null, getStore: () => store });
  const request = (method = "GET", body, query = "") => handle(new Request("https://app.test/api/backup" + query, {
    method, headers: { "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  }));

  assert.equal((await request("PUT", { archive, revision: 0 })).status, 409);
  assert.equal((await request("PATCH", { enabled: true })).status, 200);
  assert.equal((await request("PUT", { archive, revision: 0, owner: "B" })).status, 200);
  assert.equal((await request("PUT", { archive, revision: 0 })).status, 409);
  assert.equal((await request("PUT", { archive: { games: [] }, revision: 1 })).status, 400);
  actor = "B";
  assert.deepEqual(await (await request()).json(), empty);
  actor = "A";
  assert.equal((await request("PATCH", { enabled: false })).status, 200);
  assert.equal((await request("PUT", { archive, revision: 1 })).status, 409);
  assert.deepEqual((await (await request()).json()).archive, archive);
  const second = { ...game, id: "single-save", notes: "Updated" };
  const added = await (await request("POST", { game: second, revision: 1 })).json();
  assert.equal(added.enabled, false);
  assert.deepEqual(added.archive.games, [second, game]);
  assert.equal((await request("POST", { game: second, revision: 1 })).status, 200);
  assert.equal((await request("POST", { game: { ...second, notes: "Stale" }, revision: 1 })).status, 409);
  assert.equal((await request("POST", { game: {}, revision: 2 })).status, 400);
  const query = "?game=" + encodeURIComponent(second.id);
  assert.equal((await request("DELETE", undefined, query + "&revision=1")).status, 409);
  assert.deepEqual((await (await request("DELETE", undefined, query + "&revision=2")).json()).archive, archive);
  assert.equal((await request("DELETE")).status, 200);
  assert.equal((await (await request()).json()).archive, null);
  actor = null;
  assert.equal((await request()).status, 401);
});
