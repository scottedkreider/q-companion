(function (root) {
  "use strict";

  const archiveFormat = root.QCArchive;
  const storage = root.QCAccount;
  const backup = root.QCBackup;
  const summary = `
    <div class="panel cloud-settings" data-cloud-account>
      <button type="button" class="ghost cloud-switch" role="switch" aria-checked="false" data-cloud-switch>
        <span>Cloud Backup</span><span class="cloud-switch-track" aria-hidden="true"></span>
      </button>
      <p class="muted cloud-status" data-cloud-status role="status" hidden></p>
      <button type="button" class="ghost" data-cloud-sign-in hidden>Sign in or create an account</button>
      <button type="button" class="ghost" data-cloud-sign-out hidden>Sign out</button>
    </div>`;
  const markup = `
    <details class="panel stack" data-archive-tools>
      <summary>Backup &amp; restore</summary>
      <div class="button-row">
        <button type="button" class="ghost" data-export>Export JSON</button>
        <button type="button" class="ghost" data-import>Import JSON</button>
      </div>
      <input type="file" data-file accept=".json,application/json" hidden>
      <div class="button-row" data-cloud-actions hidden>
        <button type="button" class="ghost" data-restore>Restore Backup</button>
        <button type="button" class="danger" data-cloud-clear>Delete Cloud Backup</button>
      </div>
      <p class="muted" data-status role="status"></p>
    </details>`;

  function refresh() {
    const state = backup.status();
    const panel = document.querySelector("[data-cloud-account]");
    if (panel) {
      const toggle = panel.querySelector("[data-cloud-switch]");
      const status = panel.querySelector("[data-cloud-status]");
      const signIn = panel.querySelector("[data-cloud-sign-in]");
      const signOut = panel.querySelector("[data-cloud-sign-out]");
      toggle.setAttribute("aria-checked", String(state.enabled));
      toggle.disabled = !state.available || state.busy || (state.signedIn && (!state.ready || !navigator.onLine));
      signOut.hidden = !state.signedIn;
      signOut.disabled = state.busy;
      if (state.signedIn) signIn.hidden = true;
      status.textContent = state.note || (state.enabled && state.backedUpAt
        ? "Last backed up " + new Date(state.backedUpAt).toLocaleString()
        : state.enabled ? "Waiting for the first backup." : "");
      status.hidden = !status.textContent;

      toggle.onclick = () => {
        if (state.signedIn) void backup.setEnabled(!state.enabled);
        else {
          signIn.hidden = !signIn.hidden;
          if (!signIn.hidden) signIn.focus();
        }
      };
      signIn.onclick = () => runAuth(() => backup.signIn());
      signOut.onclick = () => runAuth(() => backup.signOut());
      async function runAuth(action) {
        try { await action(); } catch (error) {
          status.textContent = error.message;
          status.hidden = false;
        }
      }
    }
    const controls = document.querySelector("[data-cloud-actions]");
    if (controls) {
      controls.hidden = !state.signedIn;
      controls.querySelectorAll("button").forEach(button => {
        button.disabled = state.busy || !navigator.onLine;
      });
    }
  }

  function bind(panel, { onRestored }) {
    const message = panel.querySelector("[data-status]");
    const file = panel.querySelector("[data-file]");
    const archive = () => ({ schemaVersion: 1, games: storage.read().games });
    const run = action => async () => {
      try { await action(); } catch (error) { message.textContent = error.message; }
    };

    panel.querySelector("[data-export]").onclick = run(() => {
      const url = URL.createObjectURL(new Blob([archiveFormat.encode(archive())], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "q-companion-history-" + new Date().toISOString().slice(0, 10) + ".json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      message.textContent = "Local history exported.";
    });
    panel.querySelector("[data-import]").onclick = () => file.click();
    file.onchange = run(async () => {
      const owner = storage.scope();
      const selected = file.files?.[0];
      file.value = "";
      if (!selected) return;
      if (selected.size > archiveFormat.MAX_LOCAL_BYTES) throw Error("Archive too large.");
      const incoming = archiveFormat.parse(await selected.text());
      if (!panel.isConnected || owner !== storage.scope()) return;
      const merged = archiveFormat.merge(archive(), incoming);
      if (!root.confirm("Import " + merged.added + " games? Existing games are kept.")) return;
      storage.saveGames(merged.archive.games);
      backup.schedule();
      onRestored(merged.added + " games imported.");
    });
    panel.querySelector("[data-restore]").onclick = run(async () => {
      const result = await backup.restore();
      if (!panel.isConnected) return;
      if (result) onRestored(result);
      else message.textContent = backup.status().note;
    });
    panel.querySelector("[data-cloud-clear]").onclick = run(async () => {
      if (!root.confirm("Delete your cloud backup and turn off automatic backup? Local games are kept.")) return;
      const cleared = await backup.clear();
      if (panel.isConnected) message.textContent = cleared ? "Cloud backup deleted." : backup.status().note;
    });
  }

  root.QCCloud = { markup, summary, bind, refresh };
})(window);
