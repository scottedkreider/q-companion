(function (root) {
  "use strict";

  const storage = root.QCAccount;
  const format = root.QCArchive;
  let identity, user, backup, timer;
  let checking = false, loading = false, busy = false, signingOut = false, note = "";
  let onScope, onChange;
  const notify = () => onChange();
  const owner = () => user?.id === storage.scope() ? user.id : null;

  async function request(account, method = "GET", body) {
    const token = await identity.token(account);
    if (owner() !== account) throw Error("The signed-in account changed.");
    const headers = { Authorization: "Bearer " + token, "X-QC-Owner": account };
    const options = { method, headers, cache: "no-store" };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      options.body = JSON.stringify(body);
    }
    const response = await fetch("/api/backup", options);
    if (owner() !== account) throw Error("The signed-in account changed.");
    if (response.status === 413) throw Error("Cloud backup is too large. Your local games are still available.");
    const data = await response.json();
    if (!response.ok) throw Error(data.error || "Cloud backup is unavailable.");
    return data;
  }

  function schedule() {
    clearTimeout(timer);
    if (owner() && backup?.enabled && navigator.onLine) timer = setTimeout(flush, 350);
  }

  async function load(account) {
    loading = true;
    notify();
    try {
      const saved = await request(account);
      if (saved.archive && !storage.hasArchive(account)) {
        storage.saveGames(format.validate(saved.archive).games, account, saved.revision);
        root.dispatchEvent(new Event("qc-archive-refresh"));
      }
      backup = saved;
      note = "";
    } catch (error) {
      if (owner() === account) note = error.message;
    } finally {
      loading = false;
      notify();
      schedule();
    }
  }

  function resumeScope() {
    if (signingOut || user === undefined) return;
    try {
      const next = user?.id ?? "";
      if (storage.scope() !== next && onScope(next) === false) return;
      if (user && !backup && !loading && navigator.onLine) void load(next);
    } catch (error) {
      note = error.message;
      notify();
    }
  }

  async function refresh() {
    if (checking || signingOut || !identity?.available || storage.guestMode()) return;
    checking = true;
    try {
      const next = await identity.session();
      if (signingOut || storage.guestMode()) return;
      if (next?.id !== user?.id) {
        clearTimeout(timer);
        backup = undefined;
        identity.clearToken();
      }
      user = next;
      resumeScope();
    } catch {
      // An offline launch can still use the currently selected local history.
    } finally {
      checking = false;
      notify();
    }
  }

  async function change(action) {
    const account = owner();
    if (!account || busy) return;
    busy = true;
    notify();
    try {
      const result = await action(account);
      if (owner() === account) note = "";
      if (result !== false) schedule();
      return result;
    } catch (error) {
      if (owner() === account) note = error.message;
      return undefined;
    } finally {
      busy = false;
      notify();
    }
  }

  async function flush() {
    if (!backup?.enabled || !navigator.onLine) return;
    await change(async account => {
      const local = storage.read(account);
      const archive = { schemaVersion: 1, games: local.games };
      if (!archive.games.length || format.canonical(archive) === format.canonical(backup.archive)) return false;

      if (backup.archive && local.backupRevision !== backup.revision) {
        const localById = new Map(local.games.map(game => [game.id, format.canonical(game)]));
        const includesBackup = backup.archive.games.every(game => localById.get(game.id) === format.canonical(game));
        if (!includesBackup) throw Error("Restore the existing backup before backing up these games.");
      }

      const updated = await request(account, "PUT", { archive, revision: backup.revision });
      backup = { ...updated, archive };
      storage.saveGames(storage.read(account).games, account, updated.revision);
      return true;
    });
  }

  function init(options) {
    onScope = options.onScope;
    onChange = options.onChange;
    const ready = () => { identity = root.QCIdentity; void refresh(); };
    if (root.QCIdentity) ready();
    else root.addEventListener("qc-identity-ready", ready, { once: true });
    root.addEventListener("online", () => { void refresh(); schedule(); });
    root.addEventListener("pageshow", () => { void refresh(); schedule(); });
    root.document.addEventListener("visibilitychange", () => {
      if (!root.document.hidden) { void refresh(); schedule(); }
    });
  }

  root.QCBackup = {
    init, schedule, resumeScope,
    status() {
      return {
        available: !!identity?.available, signedIn: !!owner(),
        ready: !!backup, enabled: !!backup?.enabled, backedUpAt: backup?.backedUpAt,
        busy: busy || loading || signingOut, note,
      };
    },
    async signIn() {
      storage.setGuestMode(false);
      await identity.signIn();
      await refresh();
    },
    async signOut() {
      signingOut = true;
      clearTimeout(timer);
      notify();
      try {
        await identity.signOut();
        identity.clearToken();
        storage.setGuestMode(true);
        user = backup = undefined;
        note = "";
        onScope("");
      } finally {
        signingOut = false;
        notify();
      }
    },
    setEnabled(enabled) {
      clearTimeout(timer);
      return change(async account => {
        const updated = await request(account, "PATCH", { enabled });
        backup = updated.revision === backup.revision
          ? { ...backup, ...updated }
          : await request(account);
        return true;
      });
    },
    restore() {
      return change(async account => {
        const saved = await request(account);
        backup = saved;
        if (!saved.archive) return "No cloud backup yet.";
        const local = storage.read(account);
        const merged = format.merge({ schemaVersion: 1, games: local.games }, saved.archive);
        storage.saveGames(merged.archive.games, account, saved.revision);
        return merged.added + " games restored.";
      });
    },
    clear() {
      clearTimeout(timer);
      return change(async account => {
        backup = await request(account, "DELETE");
        return true;
      });
    },
  };
})(window);
