(function (root) {
  "use strict";

  const storage = root.QCAccount;
  const format = root.QCArchive;
  const emptyArchive = { schemaVersion: 1, games: [] };
  let identity, user, backup, timer, loadTimer;
  let backedUpGames = new Map(), session = 0;
  let flushAfterChange = false, retryDelay = 1000;
  let checking = false, loading = false, busy = false, signingOut = false, note = "";
  let onScope, onChange;
  const notify = () => onChange();
  const owner = () => user?.id === storage.scope() ? user.id : null;

  async function request(account, method = "GET", body, query = "") {
    const started = session;
    const verifyAccount = () => {
      if (started !== session || owner() !== account) throw Error("The signed-in account changed.");
    };
    const token = await identity.token(account);
    verifyAccount();
    const headers = { Authorization: "Bearer " + token, "X-QC-Owner": account };
    const options = { method, headers, cache: "no-store" };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      options.body = JSON.stringify(body);
    }
    const response = await fetch("/api/backup" + query, options);
    const data = await response.json().catch(() => ({}));
    verifyAccount();
    if (response.status === 413) throw Error("Cloud backup is too large. Your local games are still available.");
    if (!response.ok) {
      const error = Error(data.error || "Cloud backup is unavailable.");
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function resetCloud() {
    session++;
    clearTimeout(timer);
    clearTimeout(loadTimer);
    flushAfterChange = false;
    retryDelay = 1000;
    backup = undefined;
    backedUpGames.clear();
    note = "";
    identity.clearToken();
  }

  function schedule(delay = 350) {
    clearTimeout(timer);
    if (!owner() || !backup?.enabled || !navigator.onLine) return;
    if (busy || loading) {
      flushAfterChange = true;
      return;
    }
    timer = setTimeout(flush, delay);
  }

  const transient = error => !error.status || error.status >= 500 || error.status === 429;

  const sameBoard = (a, b) => format.canonical(a ?? null) === format.canonical(b ?? null);

  function withBoard(game, source) {
    const next = { ...game, updatedAt: source.updatedAt };
    if (source.board) next.board = source.board;
    else delete next.board;
    return next;
  }

  function acceptBackup(account, saved, { recover = false, acknowledged = false, sent = new Set() } = {}) {
    const remote = saved.archive ? format.validate(saved.archive) : emptyArchive;
    const fingerprints = new Map(remote.games.map(game => [game.id, format.canonical(game)]));
    const local = storage.read(account);
    // Absence alone can also mean a new offline game. Only explicit deletions win.
    const deleted = new Set(saved.deletedIds);
    const removed = local.games.filter(game => deleted.has(game.id)).map(game => game.id);
    const retained = { schemaVersion: 1, games: local.games.filter(game => !deleted.has(game.id)) };
    const merged = recover && remote.games.length
      ? format.merge(retained, remote)
      : { archive: retained, added: 0 };
    const pending = new Map(local.pendingBoards);
    for (const id of pending.keys()) if (deleted.has(id)) pending.delete(id);
    const cloud = new Map(remote.games.map(game => [game.id, game]));
    let refreshed = false;
    const games = merged.archive.games.map(game => {
      const other = cloud.get(game.id);
      if (!other) return game;
      if (sameBoard(game.board, other.board)) {
        pending.delete(game.id);
      } else if (sent.has(game.id)) {
        // Another edit was saved locally while this upload was in flight.
        pending.set(game.id, other.board ?? null);
      } else if (recover && !pending.has(game.id) && local.backupRevision !== saved.revision) {
        // A second device may already have the score sheet without its board.
        if (game.board && !local.pendingBoards) {
          pending.set(game.id, null);
          return game;
        }
        refreshed = true;
        return withBoard(game, other);
      }
      return game;
    });
    const matched = fingerprints.size === games.reduce((count, game) =>
      count + Number(fingerprints.get(game.id) === format.canonical(game)), 0);
    const revision = matched || acknowledged ? saved.revision : undefined;
    if (removed.length || merged.added || refreshed || JSON.stringify(local.pendingBoards) !== JSON.stringify([...pending]) ||
        (games.length && revision !== undefined && local.backupRevision !== revision)) {
      storage.saveGames(games, account, revision, [...pending]);
    }
    backup = saved;
    backedUpGames = fingerprints;
    if (removed.length || merged.added || refreshed) {
      root.dispatchEvent(new CustomEvent("qc-archive-refresh", { detail: { removed } }));
    }
  }

  async function load(account) {
    const started = session;
    clearTimeout(loadTimer);
    loading = true;
    notify();
    try {
      acceptBackup(account, await request(account), { recover: true });
      retryDelay = 1000;
      note = "";
    } catch (error) {
      if (started === session && owner() === account) {
        note = error.message;
        if (transient(error)) {
          retryDelay = Math.min(retryDelay * 2, 60000);
          loadTimer = setTimeout(() => {
            if (owner() === account && navigator.onLine && !loading && !busy) void load(account);
          }, retryDelay);
        }
      }
    } finally {
      loading = false;
      notify();
      if (!note) schedule();
    }
  }

  function resumeScope(reload = false) {
    if (signingOut || user === undefined) return;
    try {
      const next = user?.id ?? "";
      if (storage.scope() !== next && onScope(next) === false) return;
      if (user && (!backup || reload) && !loading && !busy && navigator.onLine) void load(next);
    } catch (error) {
      note = error.message;
      notify();
    }
  }

  async function refresh(reload = false) {
    if (checking || signingOut || !identity?.available || storage.guestMode()) return;
    checking = true;
    try {
      const started = session;
      const next = await identity.session();
      if (started !== session || signingOut || storage.guestMode()) return;
      if (next?.id !== user?.id) resetCloud();
      user = next;
      resumeScope(reload);
    } catch {
      // An offline launch can still use the currently selected local history.
    } finally {
      checking = false;
      notify();
    }
  }

  async function change(action, automatic = false) {
    const account = owner();
    if (!account || busy || loading || signingOut) return;
    const started = session;
    busy = true;
    notify();
    try {
      const result = await action(account);
      if (started === session && owner() === account) {
        note = "";
        retryDelay = 1000;
      }
      return result;
    } catch (error) {
      if (started === session && owner() === account) {
        if (error.status === 409 || error.status === 422) await load(account);
        if (automatic && transient(error)) {
          flushAfterChange = true;
          retryDelay = Math.min(retryDelay * 2, 60000);
        }
        if (started === session && owner() === account) note = error.message;
      }
      return undefined;
    } finally {
      busy = false;
      if (flushAfterChange) {
        flushAfterChange = false;
        schedule(retryDelay > 1000 ? retryDelay : 0);
      }
      notify();
    }
  }

  async function flush() {
    if (!backup?.enabled || !navigator.onLine) return;
    if (busy || loading) {
      flushAfterChange = true;
      return;
    }
    const saved = await change(async account => {
      const local = storage.read(account);
      if (!local.games.length) return false;

      const localArchive = { schemaVersion: 1, games: local.games };
      const remote = backup.archive ?? emptyArchive;
      // An unreconciled browser can add games while preserving differing cloud copies.
      const reconciled = !backup.archive || local.backupRevision === backup.revision;
      const archive = reconciled
        ? format.merge(localArchive, remote).archive
        : format.merge(remote, localArchive).archive;
      const pending = new Map(local.pendingBoards);
      const sent = new Set();
      if (pending.size) {
        const byId = new Map(local.games.map(game => [game.id, game]));
        // A change elsewhere in the archive must not block a board addition.
        // Keep the cloud game's other fields when revisions differ.
        archive.games = archive.games.map(game => {
          if (!pending.has(game.id)) return game;
          const current = byId.get(game.id);
          if (!current || (!reconciled && !sameBoard(game.board, pending.get(game.id)) &&
              !sameBoard(game.board, current.board))) return game;
          sent.add(game.id);
          return withBoard(game, current);
        });
      }
      if (archive.games.length === backedUpGames.size &&
          archive.games.every(game => backedUpGames.get(game.id) === format.canonical(game))) return false;

      const result = await request(account, "PUT", { archive, revision: backup.revision });
      acceptBackup(account, { ...result, archive }, { acknowledged: reconciled, sent });
      return true;
    }, true);
    if (saved) schedule();
  }

  function init(options) {
    onScope = options.onScope;
    onChange = options.onChange;
    const ready = () => { identity = root.QCIdentity; void refresh(); };
    if (root.QCIdentity) ready();
    else root.addEventListener("qc-identity-ready", ready, { once: true });
    root.addEventListener("online", () => { void refresh(true); schedule(); });
    root.addEventListener("offline", notify);
    root.addEventListener("pageshow", event => { void refresh(event.persisted); schedule(); });
    root.document.addEventListener("visibilitychange", () => {
      if (!root.document.hidden) { void refresh(true); schedule(); }
    });
  }

  root.QCBackup = {
    init, schedule, resumeScope,
    status() {
      return {
        available: !!identity?.available, signedIn: !!owner(),
        ready: !!owner() && !!backup, enabled: !!owner() && !!backup?.enabled,
        backedUpAt: owner() ? backup?.backedUpAt : null,
        busy: busy || loading || signingOut, note,
      };
    },
    gameState(game) {
      if (!owner() || !backup) return "unknown";
      const saved = backedUpGames.get(game.id);
      if (saved === undefined) return "local";
      return saved === format.canonical(game) ? "saved" : "changed";
    },
    boardQueued(id, previous) {
      if (!owner() || !backup?.enabled || previous === undefined) return false;
      const remote = backup.archive?.games.find(game => game.id === id);
      return !remote || sameBoard(remote.board, previous);
    },
    async signIn() {
      storage.setGuestMode(false);
      await identity.signIn();
      await refresh();
    },
    async signOut() {
      signingOut = true;
      session++;
      clearTimeout(timer);
      notify();
      try {
        await identity.signOut();
        resetCloud();
        storage.setGuestMode(true);
        user = null;
        onScope("");
      } finally {
        signingOut = false;
        notify();
      }
    },
    async setEnabled(enabled) {
      clearTimeout(timer);
      const changed = await change(async account => {
        const updated = await request(account, "PATCH", { enabled });
        if (updated.revision === backup.revision) backup = { ...backup, ...updated };
        else acceptBackup(account, await request(account), { recover: true });
        return true;
      });
      if (changed) schedule();
      return changed;
    },
    async saveGame(game) {
      const saved = await change(async account => {
        const acknowledged = !backup.archive || storage.read(account).backupRevision === backup.revision;
        const updated = await request(account, "POST", { game, revision: backup.revision });
        acceptBackup(account, updated, { acknowledged });
        return true;
      });
      if (saved) schedule();
      return saved;
    },
    deleteGame(gameId) {
      if (!backup || busy || loading || signingOut || !navigator.onLine) return false;
      clearTimeout(timer);
      return change(async account => {
        const acknowledged = storage.read(account).backupRevision === backup.revision;
        const query = "?game=" + encodeURIComponent(gameId) + "&revision=" + backup.revision;
        acceptBackup(account, await request(account, "DELETE", undefined, query), { acknowledged, recover: true });
        return true;
      });
    },
    clear() {
      clearTimeout(timer);
      return change(async account => {
        acceptBackup(account, await request(account, "DELETE"));
        return true;
      });
    },
  };
})(window);
