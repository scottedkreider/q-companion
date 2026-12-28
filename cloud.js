(function (root) {
  "use strict";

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
    <p class="muted" data-history-cloud-status role="status" hidden></p>
    <details class="panel stack" data-cloud-options hidden>
      <summary>Cloud Backup Options</summary>
      <div><button type="button" class="subtle-history-action delete-history-control" data-cloud-clear>Delete Cloud Backup</button></div>
    </details>`;
  const gameActions = `
    <span class="history-cloud-icon" role="img" aria-label="Saved to your account" title="Saved to your account" data-cloud-saved hidden><span class="history-cloud-glyph" aria-hidden="true"></span></span>
    <span class="history-cloud-icon" role="status" aria-label="Board queued for backup" title="Board queued for backup" data-board-queued hidden>…</span>
    <button type="button" class="history-cloud-action" data-cloud-save-game hidden><span class="history-cloud-glyph" aria-hidden="true"></span><span class="history-cloud-plus" aria-hidden="true">+</span></button>`;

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
    refreshHistory(state);
  }

  function refreshHistory(state) {
    const history = document.querySelector("[data-cloud-history]");
    if (!history) return;
    const message = history.querySelector("[data-history-cloud-status]");
    const options = history.querySelector("[data-cloud-options]");
    const clear = options.querySelector("[data-cloud-clear]");
    message.textContent = state.note;
    message.hidden = !state.signedIn || !state.note;
    options.hidden = !state.signedIn || !state.backedUpAt;
    clear.disabled = state.busy || !navigator.onLine;
    clear.onclick = async () => {
      if (!root.confirm("Delete your cloud backup and turn off automatic backup? Local games are kept.")) return;
      if (await backup.clear() && message.isConnected) {
        message.textContent = "Cloud backup deleted.";
        message.hidden = false;
      }
    };

    let games = new Map(), pending = new Map();
    if (state.ready) {
      try {
        const local = storage.read();
        games = new Map(local.games.map(game => [game.id, game]));
        pending = new Map(local.pendingBoards);
      }
      catch { /* The local history remains untouched. */ }
    }
    history.querySelectorAll("[data-history-cloud]").forEach(row => {
      const game = games.get(row.dataset.historyCloud);
      const status = game ? backup.gameState(game) : "unknown";
      const marker = row.querySelector("[data-cloud-saved]");
      const queued = row.querySelector("[data-board-queued]");
      const save = row.querySelector("[data-cloud-save-game]");
      const wasFocused = document.activeElement === save;
      marker.hidden = status !== "saved";
      queued.hidden = !game || !backup.boardQueued(game.id, pending.get(game.id));
      save.hidden = !queued.hidden || (status !== "local" && status !== "changed");
      row.hidden = marker.hidden && queued.hidden && save.hidden;
      if (wasFocused && save.hidden) row.parentElement.querySelector("[data-history-id]")?.focus();
      if (save.hidden) return;
      const label = status === "changed" ? "Save these changes to your account" : "Save to your account";
      save.setAttribute("aria-label", label);
      save.title = label;
      save.disabled = state.busy || !navigator.onLine;
      save.onclick = () => { void backup.saveGame(game); };
    });
  }

  root.QCCloud = { markup, summary, gameActions, refresh };
})(window);
