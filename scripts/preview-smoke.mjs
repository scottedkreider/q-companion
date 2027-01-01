import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import QC from "../core.js";
import { createBackupStore } from "../server/backup-store.mjs";

if (process.env.VERCEL_ENV === "preview") {
  const { QC_HYBRID_DATABASE_URL, NEON_AUTH_BASE_URL, NEON_AUTH_JWKS_URL } = process.env;
  if (!QC_HYBRID_DATABASE_URL || !NEON_AUTH_BASE_URL || !NEON_AUTH_JWKS_URL) {
    throw Error("Cloud backup preview configuration is missing.");
  }

  const store = createBackupStore(QC_HYBRID_DATABASE_URL);
  const owner = "__backup_smoke__" + randomUUID();
  const now = "2026-05-03T12:00:00.000Z";
  const state = {
    ...QC.createInitialState(), playerCount: 2, gameStartedAt: now, gameOver: true,
    players: QC.makeDefaultPlayers(2, ["Synthetic A", "Synthetic B"]),
  };
  const game = QC.makeGameSnapshot(state, { now, title: "Backup smoke", notes: "", id: "backup-smoke" });
  const archive = { schemaVersion: 1, games: [game] };
  try {
    assert.equal(await store.save(owner, archive, 0), null);
    const manual = await store.save(owner, archive, 0, { manual: true });
    assert.equal(manual.enabled, false);
    assert.equal(manual.revision, 1);
    assert.equal(await store.save(owner, archive, 0, { manual: true }), null);
    assert.equal((await store.setEnabled(owner, true)).enabled, true);
    assert.equal((await store.save(owner, archive, 1)).revision, 2);
    assert.deepEqual((await store.get(owner)).archive, archive);
    assert.equal(await store.get(owner + "_other"), null);
    assert.equal((await store.setEnabled(owner, false)).enabled, false);
    assert.equal(await store.save(owner, archive, 2), null);
    assert.deepEqual((await store.get(owner)).archive, archive);
    const deletedIds = [game.id];
    assert.equal((await store.save(owner, null, 2, { manual: true, deletedIds })).backedUpAt, null);
    const afterDelete = await store.get(owner);
    assert.equal(afterDelete.archive, null);
    assert.deepEqual(afterDelete.deletedIds, deletedIds);
    assert.equal(await store.save(owner, archive, 2, { manual: true }), null);
    const fresh = { ...archive, games: [{ ...game, id: "new-game" }] };
    await store.save(owner, fresh, 3, { manual: true, deletedIds });
    const afterSave = await store.get(owner);
    assert.deepEqual(afterSave.archive, fresh);
    assert.deepEqual(afterSave.deletedIds, deletedIds);
  } finally {
    await store.clear(owner);
  }
  assert.equal((await store.get(owner)).archive, null);
  assert.equal((await store.get(owner)).deletedIds, undefined);
  console.log("PASS: Neon account snapshot, manual save with backup off, opt-in, account scope, and deletion.");
}
