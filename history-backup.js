"use strict";

const QHistoryBackup = (() => {
  const api = "/api/v1/history";

  async function request(path, options = {}) {
    const response = await fetch(path, { ...options, cache: "no-store" });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(body.error || "cloud_unavailable");
      error.status = response.status;
      throw error;
    }
    return { ...body, etag: response.headers.get("etag") };
  }

  function cloudMessage(error) {
    const messages = {
      sign_in_required: "Sign in to use your private cloud backup.",
      not_invited: "This account does not have access to the private backup.",
      cloud_disabled: "Cloud backup is currently unavailable. You can still export or import a file.",
      invalid_origin: "Open the app at its configured address to use cloud backup.",
      history_changed: "This cloud copy changed. Review the latest version before replacing it.",
      backup_unavailable: "This cloud copy was removed. Your device copy is still here.",
    };
    return messages[error.message] ?? "Could not reach cloud backup. Your device history is available.";
  }

  function open(initialMessage = "") {
    const alreadyOpen = document.querySelector("[data-history-backup]");
    if (alreadyOpen) return;
    const dialog = document.createElement("dialog");
    dialog.className = "history-backup panel";
    dialog.setAttribute("data-history-backup", "");
    dialog.setAttribute("aria-labelledby", "history-backup-title");
    dialog.innerHTML = `
      <div class="stack">
        <div class="button-row backup-heading">
          <h2 class="section-title" id="history-backup-title">Backup &amp; Restore</h2>
          <form method="dialog"><button class="ghost">Close</button></form>
        </div>
        <div class="stack">
          <h3 class="section-title">This device</h3>
          <div class="button-row">
            <button class="ghost" data-export>Export history</button>
            <label class="backup-import">Import history <input data-import type="file" accept=".json,application/json"></label>
          </div>
          <div data-local-preview class="stack"></div>
        </div>
        <div class="stack">
          <h3 class="section-title">Private cloud backup</h3>
          <div data-cloud class="stack"><p class="muted">Game History stays on this device until you choose to back it up.</p></div>
        </div>
        <p role="status" data-status class="muted"></p>
      </div>`;
    document.body.append(dialog);
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    dialog.showModal();
    const status = dialog.querySelector("[data-status]");
    const local = dialog.querySelector("[data-local-preview]");
    const cloud = dialog.querySelector("[data-cloud]");
    const say = message => { status.textContent = message; };

    function button(area, label, action) {
      const element = document.createElement("button");
      element.className = "ghost";
      element.type = "button";
      element.textContent = label;
      element.addEventListener("click", async () => {
        element.disabled = true;
        try {
          await action();
        } catch (error) {
          say(error.status || error instanceof TypeError ? cloudMessage(error) : error.message);
        } finally {
          element.disabled = false;
        }
      });
      area.append(element);
      return element;
    }

    function paragraph(area, value) {
      const node = document.createElement("p");
      node.className = "muted";
      node.textContent = value;
      area.append(node);
    }

    function exportGames(games, prefix) {
      const blob = new Blob([QHistory.exportHistory(games)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${prefix}-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    async function localImport(incoming, area) {
      area.replaceChildren();
      const counts = await QHistory.planImport(GAME_ARCHIVE_ADAPTER.read(), incoming);
      paragraph(area, `${counts.added} new, ${counts.duplicate} already here, ${counts.conflicts} with different versions.`);

      async function commit(keepConflicts) {
        const before = GAME_ARCHIVE_ADAPTER.read();
        const result = await QHistory.planImport(before, incoming, keepConflicts);
        if (!dialog.open) return;
        if (JSON.stringify(before) !== JSON.stringify(GAME_ARCHIVE_ADAPTER.read())) {
          await localImport(incoming, area);
          say("Your device history changed. Review the new counts before importing.");
          return;
        }
        if (result.added) {
          GAME_ARCHIVE_ADAPTER.save(result.games);
          if (state.screen === "history") render();
        }
        area.replaceChildren();
        say(`${result.added} game${result.added === 1 ? "" : "s"} added to this device.`);
      }

      if (counts.added) button(area, "Import new games", () => commit(false));
      if (counts.conflicts) button(area, "Import and keep both versions", () => commit(true));
    }

    dialog.querySelector("[data-export]").addEventListener("click", () => {
      try {
        exportGames(GAME_ARCHIVE_ADAPTER.read(), "q-companion-history");
        say("Game History exported.");
      } catch {
        say("Could not read Game History from this browser.");
      }
    });

    dialog.querySelector("[data-import]").addEventListener("change", async event => {
      const file = event.currentTarget.files[0];
      event.currentTarget.value = "";
      if (!file) return;
      local.replaceChildren();
      try {
        if (file.size > QHistory.maxFileBytes) throw new Error("That history file is too large to import in one step.");
        await localImport(QHistory.importHistory(await file.text()), local);
      } catch (error) {
        say(error.message);
      }
    });

    async function listCloud() {
      const items = [];
      let cursor = null;
      do {
        const page = await request(cursor ? `${api}?cursor=${encodeURIComponent(cursor)}` : api);
        items.push(...page.items);
        cursor = page.nextCursor;
      } while (cursor && dialog.open);
      return items;
    }

    async function upload(game, id, etag) {
      return request(`${api}/${id}`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          [etag ? "if-match" : "if-none-match"]: etag || "*",
        },
        body: JSON.stringify({ schemaVersion: 1, game }),
      });
    }

    function cloudHome() {
      cloud.replaceChildren();
      button(cloud, "Review device games for backup", confirmBackup);
      button(cloud, "Browse cloud games", browseCloud);
      button(cloud, "Sign out of cloud backup", async () => {
        await request("/api/q-account?action=sign-out", { method: "POST" });
        cloud.replaceChildren();
        signedOut();
        say("Signed out. Restored games remain on this device.");
      });
    }

    function confirmBackup() {
      const games = GAME_ARCHIVE_ADAPTER.read();
      const eligible = games.filter(game => game.status === "finished");
      cloud.replaceChildren();
      paragraph(cloud, `${eligible.length} finished games eligible for upload. ${games.length - eligible.length} other entries will stay on this device.`);
      paragraph(cloud, "Your private backup includes player names, scores, turn history, titles, and notes.");
      if (eligible.length) button(cloud, "Back up finished games", () => backupGames(eligible));
      button(cloud, "Back", cloudHome);
    }

    async function backupGames(games) {
      cloud.replaceChildren();
      let saved = 0;
      let failed = 0;
      const conflicts = [];
      for (const entry of games) {
        if (!dialog.open) return;
        let game;
        let id;
        try {
          game = QHistory.validateGame(entry);
          id = await QHistory.cloudId(game);
          await upload(game, id);
          saved++;
        } catch (error) {
          if (error.message === "history_changed") conflicts.push({ game, id });
          else if (error.status === 401 || error.status === 403 || error.status === 503) {
            failed += games.length - saved - conflicts.length - failed;
            paragraph(cloud, cloudMessage(error));
            break;
          } else failed++;
        }
        say(`${saved} of ${games.length} backed up or already current.`);
      }
      for (const conflict of conflicts) {
        button(cloud, `Review conflict · ${conflict.game.title}`, () => reviewConflict(conflict));
      }
      paragraph(cloud, `${saved} backed up or current, ${conflicts.length} conflicts, ${failed} incomplete.`);
      if (failed) paragraph(cloud, "Your local history was kept. Review and back up again to retry.");
      button(cloud, "Back", cloudHome);
    }

    async function reviewConflict({ game, id }) {
      const remote = await request(`${api}/${id}`);
      cloud.replaceChildren();
      for (const [label, copy] of [["This device", game], ["Cloud", remote.game]]) {
        paragraph(cloud, `${label} · ${copy.title} · ${copy.turnHistory.length} turns · ${formatDisplayDate(copy.updatedAt)}`);
        paragraph(cloud, copy.players.map(player => `${player.name} ${player.score}`).join(" · "));
        if (copy.notes) paragraph(cloud, copy.notes);
      }
      button(cloud, "Replace cloud copy with this device’s version", async () => {
        await upload(game, id, remote.etag);
        cloudHome();
        say("Cloud backup updated.");
      });
      button(cloud, "Keep cloud copy", cloudHome);
    }

    async function browseCloud() {
      const items = await listCloud();
      cloud.replaceChildren();
      if (!items.length) paragraph(cloud, "There are no cloud backups yet.");
      const selected = new Set();
      for (const item of items) {
        const row = document.createElement("label");
        row.className = "backup-choice";
        const input = document.createElement("input");
        input.type = "checkbox";
        input.addEventListener("change", () => {
          if (input.checked) selected.add(item.id);
          else selected.delete(item.id);
        });
        row.append(input, ` ${item.title} · ${formatDisplayDate(item.savedAt)} · Backed up ${formatDisplayDate(item.updatedAt)}`);
        cloud.append(row);
      }
      async function selectedEntries() {
        if (!selected.size) throw new Error("Select at least one cloud game.");
        const games = [];
        for (const id of selected) {
          if (!dialog.open) return [];
          games.push((await request(`${api}/${id}`)).game);
        }
        return games;
      }
      if (items.length) {
        button(cloud, "Review restore to this device", async () => {
          const games = await selectedEntries();
          if (dialog.open) await localImport(games, local);
        });
        button(cloud, "Export selected cloud games", async () => {
          const games = await selectedEntries();
          if (dialog.open) exportGames(games, "q-companion-cloud-history");
        });
        button(cloud, "Review cloud deletion", () => {
          if (selected.size !== 1) throw new Error("Select one cloud game to delete.");
          const item = items.find(entry => selected.has(entry.id));
          cloud.replaceChildren();
          paragraph(cloud, `Remove “${item.title}” from the cloud? Copies on your devices will remain.`);
          button(cloud, "Delete cloud copy", async () => {
            await request(`${api}/${item.id}`, { method: "DELETE", headers: { "if-match": `"${item.revision}"` } });
            await browseCloud();
            say("Cloud copy deleted.");
          });
          button(cloud, "Cancel", browseCloud);
        });
      }
      button(cloud, "Back", cloudHome);
    }

    function signedOut(message = "Sign in to back up or restore your private history.") {
      cloud.replaceChildren();
      paragraph(cloud, message);
      button(cloud, "Sign in with Google", async () => {
        const data = await request("/api/q-account?action=sign-in", { method: "POST" });
        window.location.assign(data.url);
      });
    }

    async function checkCloud() {
      if (location.protocol === "file:") {
        cloud.replaceChildren();
        paragraph(cloud, "Cloud backup is available on the hosted app.");
        return;
      }
      try {
        await request(`${api}/session`);
        if (dialog.open) cloudHome();
      } catch (error) {
        if (!dialog.open) return;
        if (error.status === 401 || error.status === 403) signedOut(cloudMessage(error));
        else {
          cloud.replaceChildren();
          paragraph(cloud, error.status === 404 ? cloudMessage(new Error("cloud_disabled")) : cloudMessage(error));
          button(cloud, "Retry cloud connection", checkCloud);
        }
      }
    }

    say(initialMessage);
    void checkCloud();
  }

  document.addEventListener("DOMContentLoaded", () => {
    const url = new URL(location.href);
    const result = url.searchParams.get("history");
    if (result !== "return" && result !== "error") return;
    url.searchParams.delete("history");
    window.history.replaceState(null, "", url);
    const returnScreen = state.screen;
    setState({ screen: "history", returnScreen: returnScreen === "history" ? state.returnScreen : returnScreen });
    open(result === "error" ? "Sign-in did not finish. Try signing in again." : "");
  });

  return { open };
})();
