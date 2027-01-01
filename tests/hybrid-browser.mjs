import assert from "node:assert/strict";
import { createServer } from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright-core";
import QC from "../core.js";
import { createBackupHandler } from "../server/backup-handler.mjs";

const server = createServer(async (req, res) => {
  try {
    const name = new URL(req.url, "http://localhost").pathname.slice(1) || "index.html";
    if (!/^[\w.-]+$/.test(name)) return res.writeHead(404).end();
    const data = await fs.readFile(path.join(process.cwd(), "public", name));
    const types = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
    res.writeHead(200, { "Content-Type": types[path.extname(name)] }).end(data);
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const base = "http://127.0.0.1:" + server.address().port;
const browser = await chromium.launch({
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: "chrome" }),
  headless: true, args: ["--no-sandbox"],
});
const rows = new Map();
const empty = { enabled: false, archive: null, revision: 0, backedUpAt: null };
let uploads = 0;
let failNextSave = false;
let failNextBackup = false;
const read = id => rows.get(id) ?? empty;
const write = (id, patch) => {
  const current = { ...read(id), ...patch };
  rows.set(id, current);
  return current;
};
const handler = createBackupHandler({
  identify(request) {
    const id = request.headers.get("x-qc-owner");
    return id && request.headers.get("authorization") === "Bearer mock-" + id ? { id } : null;
  },
  getStore: () => ({
    get: read,
    setEnabled: (id, enabled) => write(id, { enabled }),
    clear: id => write(id, { ...empty, deletedIds: [], revision: read(id).revision + 1 }),
    save(id, archive, revision, { manual = false, deletedIds = [] } = {}) {
      if ((!read(id).enabled && !manual) || read(id).revision !== revision) return null;
      uploads++;
      return write(id, { archive, deletedIds, revision: revision + 1, backedUpAt: archive ? new Date().toISOString() : null });
    },
  }),
});
const mockIdentity = `window.QCIdentity = {
  available: true,
  async session() {
    const id = sessionStorage.getItem("test-id");
    return id ? { id, name: "Test " + id } : null;
  },
  async signIn() { sessionStorage.setItem("test-id", sessionStorage.getItem("next-id") || "A"); },
  async signOut() { sessionStorage.removeItem("test-id"); },
  async token(id) {
    if (sessionStorage.getItem("test-id") !== id) throw Error("Wrong account");
    return "mock-" + id;
  },
  clearToken() {},
};
window.dispatchEvent(new Event("qc-identity-ready"));`;

async function phone(beforeGet = null) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await context.route("**/auth-bundle.js", route => route.fulfill({
    status: 200, contentType: "application/javascript", body: mockIdentity,
  }));
  await context.route("**/api/backup**", async route => {
    const req = route.request();
    if (beforeGet && req.method() === "GET") await beforeGet();
    if (req.method() === "PUT" && failNextBackup) {
      failNextBackup = false;
      return route.fulfill({ status: 503, json: { error: "Temporary outage." } });
    }
    if (req.method() === "POST" && failNextSave) {
      failNextSave = false;
      return route.fulfill({ status: 503, json: { error: "Try again later." } });
    }
    const response = await handler(new Request(req.url(), {
      method: req.method(), headers: req.headers(), body: req.postData() ?? undefined,
    }));
    await route.fulfill({ status: response.status, contentType: "application/json", body: await response.text() });
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(base);
  return { context, page, errors };
}

const button = (page, name) => page.getByRole("button", { name, exact: true });
const click = (page, name) => button(page, name).click();
const toggle = (page, enabled) => page.getByRole("switch", { name: "Cloud Backup", checked: enabled });
const menu = page => page.locator("[data-action='main-menu']").click();
const games = page => page.evaluate(() => QCAccount.read().games);
const waitFor = async fn => {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await fn()) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw Error("Expected game or backup did not arrive");
};
async function signIn(page) {
  await toggle(page, false).click();
  await click(page, "Sign in or create an account");
  await button(page, "Sign out").waitFor({ state: "visible" });
}
async function finishGame(page) {
  await click(page, "Start Game");
  await page.locator("[data-count='2']").click();
  await click(page, "Continue");
  await click(page, "Start Play");
  await page.locator("[data-digit='5']").click();
  await page.locator("[data-action='enter']").click();
  await page.locator("[data-action='arm-end-game']").click();
  await page.locator("[data-action='confirm-end-game']").click();
}

async function seat(page, side, name) {
  const editor = page.getByRole("dialog", { name: "Player seats" });
  await editor.locator('[data-side="' + side + '"]').click();
  await editor.locator(".seat-option").filter({ has: page.getByText(name, {exact:true}) }).click();
}

async function checkBoardHighlights(page) {
  const {borders, greenSymbol} = await page.evaluate(async () => {
    const tiles = Array.from({length: 6}, (_, x) => [x, 0, x, 0]);
    tiles.push([2, 1, 2, 0], [5, 1, 5, 1]); // Repeated tile at the crossing, legal pair at the end.
    const game = {id: "highlights", board: {tiles, asPlayed: true}};
    await QCBoardImage.cache("test", game.id, "put", {
      signature: "v4:" + JSON.stringify(tiles), blob: new Blob(),
    });
    const png = await createImageBitmap(await QCBoardImage.savedPNG(game, "test"));
    const ctx = document.createElement("canvas").getContext("2d");
    ctx.canvas.width = png.width;
    ctx.canvas.height = png.height;
    ctx.drawImage(png, 0, 0);
    const size = png.width / 7; // Six columns plus the margins.
    const rgb = (x, y) => [...ctx.getImageData(x * size, y * size, 1, 1).data].slice(0, 3);
    return {
      borders: tiles.map(([x, y]) => rgb(x + 0.525, y + 1)),
      greenSymbol: rgb(4, 1),
    };
  });
  const green = [34, 218, 102], red = [255, 69, 38], plain = [21, 29, 41];
  assert.deepEqual(borders, [green, green, red, green, green, green, red, plain]);
  assert.deepEqual(greenSymbol, [0, 119, 79]);
}

async function checkQwirkleStars(page) {
  const views = await page.evaluate(() => {
    // An L with two Qwirkles starting at the same corner in the original view.
    const tiles = Array.from({length: 6}, (_, i) => [i, 0, i, 0]);
    for (let i = 1; i < 6; i++) tiles.push([0, i, 0, i]);
    return [0, 1, 2, 3].map(turns => {
      const canvas = QCBoardImage.render(tiles, null, {}, {turns});
      const ctx = canvas.getContext("2d");
      const size = canvas.width / 7;
      // Only the arrowhead extends beyond the shaft on the forward side.
      function arrow(x, y) {
        const black = (dx, dy) => ctx.getImageData((x + dx) * size, (y + dy) * size, 1, 1)
          .data.slice(0, 3).every(channel => channel === 0);
        if (black(0.02, -0.065) && !black(-0.02, -0.065)) return "right";
        if (black(-0.065, 0.02) && !black(-0.065, -0.02)) return "down";
        return null;
      }
      return [arrow(0.34, 0.76), arrow(0.76, 0.34), arrow(0.55, 0.55),
        arrow(5.55, 0.55), arrow(0.55, 5.55)];
    });
  });
  assert.deepEqual(views, [
    ["right", "down", null, null, null],
    [null, null, "right", "down", null],
    [null, null, null, "down", "right"],
    [null, null, "down", null, "right"],
  ]);
}

async function addBoard(page, seating = false) {
  await click(page, "Add board");
  const sample = await page.evaluate(() => {
    const tiles = [];
    for (let x = 0; x < 6; x++) {
      for (let y = 0; y < 6; y++) tiles.push([x, y, x, y]);
    }
    return QCBoardImage.render(tiles).toDataURL().split(",")[1];
  });
  await page.locator(".board-dialog input[type=file]:not([capture])").setInputFiles({
    name: "test.png", mimeType: "image/png", buffer: Buffer.from(sample, "base64"),
  });
  await page.getByText("36 tiles", { exact: true }).waitFor();
  if (seating) {
    await click(page, "Set seats");
    await seat(page, 1, "A");
    await seat(page, 2, "B");
    await click(page, "Apply seats");
  }
  await click(page, "Save board");
  await button(page, "Download PNG").waitFor();
}

const now = "2026-05-03T12:00:00.000Z";
const fixture = (id, notes = "") => QC.makeGameSnapshot({
  ...QC.createInitialState(), playerCount: 2, players: QC.makeDefaultPlayers(2, ["A", "B"]),
  gameStartedAt: now, gameOver: true,
}, { now, id, title: id, notes });
const cloudOnly = fixture("from-account", "Recovered from the account");
const same = { ...fixture("in-both"), title: "Café night / round 2: A - B" };
const changed = fixture("different-notes", "Local notes");
const local = fixture("browser-only");
const extraLocal = fixture("second-browser-only");
const row = (page, id) => page.locator(".history-row").filter({
  has: page.locator("[data-history-id='" + id + "']"),
});
const gameButton = (page, id) => row(page, id).locator("[data-history-id]");
const marker = (page, id) => row(page, id).getByRole("img", { name: "Saved to your account" });
const cloudGame = id => read("A").archive?.games.find(game => game.id === id);

async function checkTilePicker() {
  const {page, context, errors} = await phone();
  const game = {...fixture("picker"), board: {version: 1, tiles: [[0,0,4,5], [1,0,4,3]]}};
  await page.getByLabel("Theme").selectOption("toyShop");
  await page.evaluate(game => QCAccount.saveGames([game]), game);
  await click(page, "Game History");
  await gameButton(page, game.id).click();
  await click(page, "Edit board");
  const board = page.locator(".board-viewport canvas");
  const picker = page.locator(".tile-picker[open]");
  const options = picker.locator(".board-options button");
  const selection = () => picker.locator('[aria-pressed="true"]').getAttribute("aria-label");
  async function checkChoices() {
    const names = await options.evaluateAll(items => items.map(item => item.getAttribute("aria-label")));
    assert.equal(names.length, 36);
    assert.equal(new Set(names).size, 36);
    for (const name of names) {
      await button(picker, name).tap();
      assert.equal(await selection(), name);
      assert.equal(await picker.locator("h2").textContent(), name);
    }
  }

  // The two tiles occupy the center row, with a one-cell margin on each side.
  const {width, height} = await board.boundingBox();
  const tapFirst = () => board.tap({position: {x: width * 3/8, y: height / 2}});
  await tapFirst();
  assert.equal(await selection(), "Blue clover");
  await checkChoices();
  await click(picker, "Cancel");
  await tapFirst();
  assert.equal(await selection(), "Blue clover");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  assert.equal(await selection(), "Purple square");
  await click(picker, "Apply");
  await board.tap({position: {x: width * 3/8, y: height * 5/6}});
  await checkChoices();
  await button(picker, "Purple clover").tap();
  await click(picker, "Apply");
  assert.deepEqual((await games(page))[0].board, game.board);
  await click(page, "Save board");
  await page.locator(".board-dialog").waitFor({state:"detached"});
  assert.deepEqual((await games(page))[0].board.tiles, [[0,0,5,3], [1,0,4,3], [0,1,5,5]]);
  assert.deepEqual(errors, []);
  await context.close();
}

async function checkDeletionSync() {
  const original = fixture("delete-me");
  const fresh = fixture("played-offline");
  const owner = "deletion-test";
  write(owner, { enabled: true, archive: { schemaVersion: 1, games: [original] }, revision: 1, backedUpAt: now });
  let gate;
  const a = await phone(), b = await phone(() => gate);
  for (const { page } of [a, b]) {
    await page.evaluate(id => sessionStorage.setItem("next-id", id), owner);
    await signIn(page);
    await click(page, "Game History");
    await marker(page, original.id).waitFor();
  }

  // The second browser still has the deleted game, a board edit and a new offline game.
  await b.context.setOffline(true);
  await b.page.evaluate(game => {
    const [old] = QCAccount.read().games;
    QCAccount.saveGames([game, { ...old, board: { version: 1, tiles: [[0,0,0,0]] } }]);
    QCBackup.schedule();
  }, fresh);
  await gameButton(a.page, original.id).click();
  await click(a.page, "Delete Saved Game");
  await click(a.page, "Delete");
  await a.page.getByRole("heading", { name: "Game History" }).waitFor();
  assert.equal(read(owner).archive, null);
  assert.deepEqual(read(owner).deletedIds, [original.id]);
  await b.context.setOffline(false);
  await marker(b.page, fresh.id).waitFor();
  assert.deepEqual((await games(b.page)).map(g => g.id), [fresh.id]);
  assert.deepEqual(await b.page.evaluate(() => QCAccount.read().pendingBoards), []);
  assert.deepEqual(read(owner).archive.games, [fresh]);
  assert.deepEqual(read(owner).deletedIds, [original.id]);
  assert.equal(await row(b.page, original.id).count(), 0);

  // Hold the initial GET while opening a saved game. It must never offer local deletion.
  let release;
  gate = new Promise(resolve => { release = resolve; });
  await b.page.reload();
  if (await button(b.page, "Game History").count()) await click(b.page, "Game History");
  await gameButton(b.page, fresh.id).click();
  await click(b.page, "Delete Saved Game");
  assert.ok(await button(b.page, "Delete").isDisabled());
  assert.equal(await b.page.getByText("Delete from this browser?", { exact: true }).count(), 0);
  release();
  await b.page.getByText("Delete from this browser and your account?", { exact: true }).waitFor();
  await click(b.page, "Keep Saved Game");
  await a.page.reload();
  if (await button(a.page, "Game History").count()) await click(a.page, "Game History");
  await marker(a.page, fresh.id).waitFor();
  assert.equal(await row(a.page, original.id).count(), 0);
  for (const { context, errors } of [a, b]) {
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log("PASS: cross-device deletion, final game, pending board cleanup, new offline game and delayed account load.");
}

try {
  await checkTilePicker();
  const first = await phone();
  const page = first.page;
  await checkBoardHighlights(page);
  await checkQwirkleStars(page);
  await page.getByLabel("Theme").selectOption("toyShop");
  assert.equal(await page.locator("#theme-mode option").filter({ hasText: /toy shop/i }).count(), 1);
  await page.reload();
  assert.equal(await page.getByLabel("Theme").inputValue(), "toyShop");
  await page.evaluate(async () => {
    const cover = new Image();
    cover.src = "toy-shop.svg";
    await cover.decode();
  });
  await finishGame(page);
  const [guestGame] = await games(page);
  assert.ok(guestGame);
  assert.equal(uploads, 0);
  await menu(page);

  write("A", {
    archive: { schemaVersion: 1, games: [cloudOnly, same, { ...changed, notes: "Cloud notes" }] },
    revision: 1, backedUpAt: now,
  });
  await page.evaluate(entries => QCAccount.saveGames(entries, "A"), [same, changed, local, extraLocal]);
  await signIn(page);
  await click(page, "Game History");
  await marker(page, cloudOnly.id).waitFor();
  await marker(page, same.id).waitFor();
  assert.equal(await page.locator(".history-row").count(), 5);
  assert.equal((await games(page)).find(game => game.id === changed.id).notes, "Local notes");
  assert.equal(await button(page, "Restore Backup").count(), 0);
  assert.equal(await button(page, "Export JSON").count(), 0);
  assert.equal(await button(page, "Import JSON").count(), 0);
  assert.equal(uploads, 0);

  const uploadLocal = row(page, local.id).getByRole("button", { name: "Save to your account", exact: true });
  failNextSave = true;
  await uploadLocal.click();
  await page.getByRole("status").filter({ hasText: "Try again later." }).waitFor();
  assert.equal(cloudGame(local.id), undefined);
  await uploadLocal.click();
  await marker(page, local.id).waitFor();
  assert.equal(uploads, 1);
  assert.equal(read("A").enabled, false);
  assert.equal(cloudGame(extraLocal.id), undefined);

  await menu(page);
  await toggle(page, false).click();
  await waitFor(() => cloudGame(extraLocal.id));
  assert.equal(cloudGame(changed.id).notes, "Cloud notes");
  await click(page, "Game History");
  // An unrelated notes conflict must not require a manual save of this board.
  await gameButton(page, same.id).click();
  await addBoard(page, true);
  await waitFor(() => cloudGame(same.id)?.board?.tiles.length === 36);
  assert.deepEqual(cloudGame(same.id).board.seats, [null,"p1","p2",null]);
  await click(page, "View board");
  await click(page, "Edit seats");
  await seat(page, 2, "A");
  await click(page, "Save seats");
  await waitFor(() => cloudGame(same.id)?.board?.seats?.[1] === "p2");
  await click(page, "View as B");
  await page.getByText("B’s view", {exact:true}).waitFor();
  assert.equal(await button(page,"View as B").getAttribute("data-side"), "2");
  await page.locator("dialog [data-export]").click();
  assert.equal(await page.getByLabel("Perspective").inputValue(), "1");
  const link = page.locator("a.board-download[href]");
  assert.equal(await link.getAttribute("download"), "Café-night-round-2-A-B-B-board.png");
  const width = () => page.locator(".board-preview canvas").evaluate(canvas => canvas.width);
  const plainWidth = await width();
  await page.getByLabel("Show player positions").check();
  assert.ok(await width() > plainWidth);
  await page.getByLabel("Board + game info").check();
  assert.equal(await link.getAttribute("download"), "Café-night-round-2-A-B-B-results.png");
  await click(page, "Close");
  assert.deepEqual(cloudGame(same.id).board.seats, [null,"p2","p1",null]);
  await click(page, "Download PNG");
  assert.equal(await page.locator("a.board-download[href]").getAttribute("download"), "Café-night-round-2-A-B-board.png");
  await click(page, "Close");
  assert.equal(cloudGame(changed.id).notes, "Cloud notes");
  await click(page, "Back to History");
  await marker(page, same.id).waitFor();
  await row(page, changed.id).getByRole("button", { name: "Save these changes to your account" }).click();
  await marker(page, changed.id).waitFor();
  assert.equal(cloudGame(changed.id).notes, "Local notes");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

  await menu(page);
  await page.getByLabel("Theme").selectOption("afterlight");
  await finishGame(page);
  const [scoreSheet] = await games(page);
  await waitFor(() => cloudGame(scoreSheet.id));
  failNextBackup = true;
  await addBoard(page);
  await waitFor(() => cloudGame(scoreSheet.id)?.board?.tiles.length === 36);
  assert.equal(failNextBackup, false);
  await click(page, "View board");
  await click(page, "Rotate 90°");
  await page.getByText("90° clockwise", { exact: true }).waitFor();
  await click(page, "Original view");
  assert.ok(await button(page, "Original view").isDisabled());
  await click(page, "Close");
  await click(page, "Download PNG");
  const stem = scoreSheet.title.replaceAll(" ", "-");
  const plain = page.waitForEvent("download");
  await page.locator("a.board-download[href]").click();
  assert.equal((await plain).suggestedFilename(), stem + "-board.png");
  await page.getByLabel("Board + game info").check();
  assert.ok(await page.getByLabel("Notes", {exact:true}).isDisabled());
  const png = page.waitForEvent("download");
  await page.locator("a.board-download[href]").click();
  assert.equal((await png).suggestedFilename(), stem + "-results.png");
  await click(page, "Close");
  await click(page, "Edit Notes");
  await page.locator("#game-notes").fill("Played on the first phone");
  await click(page, "Save Notes");
  const accountGame = (await games(page)).find(game => game.notes === "Played on the first phone");
  assert.equal(accountGame.turnHistory[0].turnTotal, 5);
  await waitFor(() => cloudGame(accountGame.id)?.notes === "Played on the first phone");
  await menu(page);
  await toggle(page, true).click();
  await toggle(page, false).waitFor({ state: "visible" });

  const replacement = await phone();
  const other = replacement.page;
  await other.evaluate(game => QCAccount.saveGames([game], "A"), same);
  await signIn(other);
  await click(other, "Game History");
  await marker(other, accountGame.id).waitFor();
  await marker(other, same.id).waitFor();
  assert.deepEqual((await games(other)).find(game => game.id === same.id).board, cloudGame(same.id).board);
  const restored = (await games(other)).find(item => item.id === accountGame.id);
  assert.equal(restored.board.tiles.length, 36);
  assert.deepEqual(restored.board.tiles, accountGame.board.tiles);
  await replacement.context.setOffline(true);
  const notePreview = row(other, accountGame.id).locator(".history-note-preview");
  assert.equal(await notePreview.textContent(), accountGame.notes);
  await gameButton(other, accountGame.id).click();
  const historyNote = other.locator(".history-maintenance .saved-notes p");
  assert.equal(await historyNote.textContent(), accountGame.notes);
  const notes = "Close finish <3\nSecond round & rematch";
  await click(other, "Edit Notes");
  await other.locator("#history-notes").fill(notes);
  await click(other, "Update Notes");
  assert.equal(await historyNote.textContent(), notes);
  await click(other, "Download PNG");
  const height = () => other.locator(".board-preview canvas").evaluate(canvas => canvas.height);
  const plainHeight = await height();
  await other.getByLabel("Board + game info").check();
  const scoreHeight = await height();
  const includeNotes = other.getByLabel("Notes", {exact:true});
  assert.equal(await includeNotes.isChecked(), false);
  await includeNotes.check();
  assert.ok(await height() > scoreHeight);
  const download = other.waitForEvent("download");
  await other.locator("a.board-download[href]").click();
  const file = await fs.readFile(await (await download).path());
  assert.equal(file.readUInt32BE(20), await height()); // PNG IHDR height matches preview.
  await other.getByLabel("Board only").check();
  assert.equal(await height(), plainHeight);
  await click(other, "Close");
  await click(other, "Back to History");
  assert.equal(await notePreview.textContent(), notes);
  await gameButton(other, cloudOnly.id).click();
  await other.getByText("Recovered from the account", { exact: true }).waitFor();
  await replacement.context.setOffline(false);

  await click(page, "Game History");
  await gameButton(page, cloudOnly.id).click();
  await click(page, "Delete Saved Game");
  await page.getByText("Delete from this browser and your account?", { exact: true }).waitFor();
  await click(page, "Delete");
  await page.getByRole("heading", { name: "Game History" }).waitFor();
  assert.equal(cloudGame(cloudOnly.id), undefined);
  assert.equal((await games(page)).some(game => game.id === cloudOnly.id), false);
  await menu(page);
  await click(page, "Sign out");
  await toggle(page, false).waitFor({ state: "visible" });
  assert.deepEqual(await games(page), [guestGame]);

  await signIn(page);
  await click(page, "Game History");
  await marker(page, accountGame.id).waitFor();
  assert.equal(await row(page, cloudOnly.id).count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await menu(page);
  await click(page, "Sign out");
  await page.evaluate(() => sessionStorage.setItem("next-id", "B"));
  await signIn(page);
  assert.equal((await games(page)).length, 0);

  assert.deepEqual(first.errors, []);
  assert.deepEqual(replacement.errors, []);
  await checkDeletionSync();
  console.log("PASS: mobile gameplay, account history, per-game saves and deletion, automatic backup, offline recovery, and separate guest history.");
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
