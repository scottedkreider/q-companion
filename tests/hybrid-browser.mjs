import assert from "node:assert/strict";
import { createServer } from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright-core";
import { createBackupHandler } from "../server/backup-handler.mjs";

const server = createServer(async (req, res) => {
  try {
    const name = new URL(req.url, "http://localhost").pathname.slice(1) || "index.html";
    if (!/^[\w.-]+$/.test(name)) return res.writeHead(404).end();
    const data = await fs.readFile(path.join(process.cwd(), "public", name));
    const types = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css" };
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
    clear: id => write(id, { ...empty, revision: read(id).revision + 1 }),
    save(id, archive, revision) {
      if (!read(id).enabled || read(id).revision !== revision) return null;
      uploads++;
      return write(id, { archive, revision: revision + 1, backedUpAt: new Date().toISOString() });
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

async function phone() {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await context.route("**/auth-bundle.js", route => route.fulfill({
    status: 200, contentType: "application/javascript", body: mockIdentity,
  }));
  await context.route("**/api/backup", async route => {
    const req = route.request();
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

try {
  const first = await phone();
  const page = first.page;
  await finishGame(page);
  const [guestGame] = await games(page);
  assert.ok(guestGame);
  assert.equal(uploads, 0);
  await menu(page);

  await signIn(page);
  assert.equal((await games(page)).length, 0);
  await finishGame(page);
  await click(page, "Edit Notes");
  await page.locator("#game-notes").fill("Played on the first phone");
  await click(page, "Save Notes");
  const [accountGame] = await games(page);
  assert.equal(accountGame.turnHistory[0].turnTotal, 5);
  assert.equal(uploads, 0);
  await menu(page);
  await toggle(page, false).click();
  await waitFor(() => read("A").archive?.games[0]?.notes === "Played on the first phone");

  const replacement = await phone();
  const other = replacement.page;
  await signIn(other);
  await toggle(other, true).waitFor({ state: "visible" });
  await click(other, "Game History");
  await other.locator("[data-history-id='" + accountGame.id + "']").waitFor();
  assert.deepEqual(await games(other), [accountGame]);

  await other.locator("[data-history-id='" + accountGame.id + "']").click();
  await click(other, "Edit Notes");
  await other.locator("#history-notes").fill("Edited on the replacement phone");
  await click(other, "Update Notes");
  await waitFor(() => read("A").archive?.games[0]?.notes === "Edited on the replacement phone");
  await menu(other);
  await toggle(other, true).click();
  await toggle(other, false).waitFor({ state: "visible" });
  assert.equal(read("A").enabled, false);
  assert.equal(read("A").archive.games.length, 1);

  await click(page, "Game History");
  await page.locator("[data-archive-tools] summary").click();
  await click(page, "Restore Backup");
  await page.getByText("0 games restored.", { exact: true }).waitFor();
  assert.equal((await games(page))[0].notes, "Played on the first phone");
  await menu(page);
  await click(page, "Sign out");
  await toggle(page, false).waitFor({ state: "visible" });
  assert.deepEqual(await games(page), [guestGame]);
  await page.evaluate(() => sessionStorage.setItem("next-id", "B"));
  await signIn(page);
  assert.equal((await games(page)).length, 0);

  assert.deepEqual(first.errors, []);
  assert.deepEqual(replacement.errors, []);
  console.log("PASS: mobile gameplay, separate histories, backup switch, new-phone restore, and local edits preserved.");
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
