(function (root) {
  "use strict";
  const A = root.QCArchive;
  const markup = '<details class="panel stack" data-archive-tools>' +
    '<summary>Backup &amp; restore</summary>' +
    '<p class="muted">Export or import your saved games locally, or use your private cloud archive. Active games and preferences are not included.</p>' +
    '<div class="button-row"><button type="button" class="ghost" data-export>Export JSON</button><button type="button" class="ghost" data-import>Import JSON</button></div>' +
    '<input type="file" data-file accept=".json,application/json" hidden>' +
    '<div class="field"><label for="archive-key">Private cloud access key</label><input id="archive-key" data-key type="password" autocomplete="off" spellcheck="false" autocapitalize="none"></div>' +
    '<div class="button-row"><button type="button" class="ghost" data-backup>Back Up Games</button><button type="button" class="ghost" data-list>Find Backups</button></div>' +
    '<div class="field" data-versions hidden><label for="archive-version">Cloud backup</label><select id="archive-version" data-version></select><button type="button" class="ghost" data-restore>Restore selected backup</button></div>' +
    '<p class="muted" data-status role="status"></p></details>';
  function bind(panel, options) {
    if (!panel) return;
    const el = selector => panel.querySelector(selector);
    const key = el("[data-key]");
    const status = el("[data-status]");
    const file = el("[data-file]");
    const versions = el("[data-versions]");
    const select = el("[data-version]");
    const read = () => A.read(root.localStorage, options.storageKey);
    let busy = false;
    function show(message) { status.textContent = message; }
    async function run(action) {
      if (busy) return;
      busy = true;
      for (const b of panel.querySelectorAll("button")) b.disabled = true;
      try { await action(); }
      catch (e) { show(e?.message || "Backup operation failed."); }
      finally { busy = false; for (const b of panel.querySelectorAll("button")) b.disabled = false; }
    }
    async function request(path, method = "GET", archive) {
      const secret = key.value.trim();
      if (!secret) throw new Error("Enter your private cloud access key.");
      if (root.location.protocol !== "https:" && root.location.hostname !== "localhost") throw new Error("Cloud backup requires the hosted HTTPS application.");
      const headers = { Authorization: "Bearer " + secret };
      const init = { method, headers, cache: "no-store", credentials: "same-origin" };
      if (archive !== undefined) { headers["Content-Type"] = "application/json"; init.body = A.encode(archive, A.MAX_BYTES); }
      let response;
      try { response = await fetch("/api/archive" + path, init); }
      catch { throw new Error("Cloud unavailable. Your local games have not changed."); }
      let data;
      try { data = await response.json(); } catch { throw new Error("Cloud unavailable. Your local games have not changed."); }
      if (!response.ok) throw new Error(data.error || "Cloud operation failed.");
      return data;
    }
    function mergeIn(incoming) {
      if (!panel.isConnected) return;
      const merged = A.merge(read(), incoming);
      const report = merged.added + " new, " + merged.unchanged + " unchanged, " + merged.conflicts + " conflicting (local copies kept).";
      if (!merged.added) { show(report + " Nothing changed."); return; }
      if (!root.confirm("Import saved games? " + report + " Active game and preferences will not change.")) return;
      A.write(root.localStorage, options.storageKey, merged.archive);
      options.onRestored(report);
    }
    el("[data-export]").addEventListener("click", () => run(async () => {
      const blob = new Blob([A.encode(read())], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url; link.download = "q-companion-history-" + new Date().toISOString().slice(0, 10) + ".json";
      document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      show("Archive exported.");
    }));
    el("[data-import]").addEventListener("click", () => file.click());
    file.addEventListener("change", () => run(async () => {
      const selected = file.files?.[0]; file.value = "";
      if (!selected) return;
      if (selected.size > A.MAX_LOCAL_BYTES) throw new Error("Archive exceeds the local import size limit.");
      mergeIn(A.parse(await selected.text()));
    }));
    el("[data-backup]").addEventListener("click", () => run(async () => {
      const archive = read();
      if (!archive.games.length) { show("No saved games to back up."); return; }
      if (!root.confirm("Upload " + archive.games.length + " saved games to your private cloud archive?")) return;
      show("Backing up…");
      const result = await request("", "POST", archive);
      show(result.unchanged ? "This archive is already backed up." : "Backup saved: " + archive.games.length + " games.");
    }));
    el("[data-list]").addEventListener("click", () => run(async () => {
      versions.hidden = true; select.replaceChildren();
      show("Finding backups…");
      const data = await request("");
      for (const item of data.backups || []) {
        const option = document.createElement("option");
        option.value = String(item.id);
        option.textContent = new Date(item.createdAt).toLocaleString() + " — " + item.gameCount + " games";
        select.appendChild(option);
      }
      versions.hidden = !select.options.length;
      show(select.options.length ? "Choose a backup to restore." : "No cloud backups yet.");
    }));
    el("[data-restore]").addEventListener("click", () => run(async () => {
      if (!select.value) return;
      show("Fetching backup…");
      const result = await request("?id=" + encodeURIComponent(select.value));
      mergeIn(A.validate(result.archive));
    }));
  }
  root.QCCloud = { markup, bind };
})(window);
