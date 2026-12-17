import assert from "node:assert/strict";
import { createHandler } from "../server/archive-handler.mjs";
import { createNeonStore } from "../server/neon-store.mjs";
import QC from "../core.js";
import archiveFormat from "../archive-format.js";

if (process.env.VERCEL_ENV !== "preview") {
  console.log("Neon preview smoke test skipped outside preview.");
} else if (!process.env.QC_DATABASE_URL || !process.env.QC_OWNER_KEY) {
  throw new Error("Preview cloud configuration missing.");
} else {
  const now = "2026-05-03T12:00:00.000Z";
  const state = { ...QC.createInitialState(), playerCount: 2, players: QC.makeDefaultPlayers(2, ["Synthetic A", "Synthetic B"]), gameStartedAt: now, gameOver: true };
  const archive = { schemaVersion: 1, games: [QC.makeGameSnapshot(state, { now, title: "Preview smoke fixture", notes: "" })] };
  const handle = createHandler({ getSecret: () => process.env.QC_OWNER_KEY, getStore: () => createNeonStore(process.env.QC_DATABASE_URL), owner: "__preview_smoke_test__" });
  const request = (suffix="", method="GET", body) => new Request("https://preview.example/api/archive" + suffix, {
    method, headers: { authorization: "Bearer " + process.env.QC_OWNER_KEY, "content-type": "application/json" }, body
  });
  const put = await handle(request("", "POST", archiveFormat.encode(archive)));
  assert.ok([200,201].includes(put.status), "Neon backup write failed");
  const saved = await put.json();
  const list = await handle(request());
  assert.equal(list.status, 200, "Neon list failed");
  assert.ok((await list.json()).backups.some(item => item.id === saved.id), "Saved snapshot absent");
  const get = await handle(request("?id=" + saved.id));
  assert.equal(get.status, 200, "Neon restore read failed");
  assert.deepEqual((await get.json()).archive, archive);
  const duplicate = await handle(request("", "POST", archiveFormat.encode(archive)));
  assert.equal(duplicate.status, 200, "Repeat backup should be idempotent");
  assert.equal((await duplicate.json()).unchanged, true);
  console.log("PASS: private preview API → restricted Neon role → backup/list/restore/duplicate round trip (isolated synthetic owner).");
}
