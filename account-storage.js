(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory;
  else root.QCAccount = factory(root);
})(typeof window !== "undefined" ? window : globalThis, function (root) {
  "use strict";

  const MARKER = "q-companion.localAccount.v1";
  const GUEST_MODE = "q-companion.localGuestMode.v1";
  const ARCHIVE = "q-companion.gameArchive.v1";
  const storage = () => root.localStorage;
  let scope = "";
  try { scope = storage().getItem(MARKER) || ""; } catch {}

  function key(base, owner = scope) {
    return owner ? base + ".account." + encodeURIComponent(owner) : base;
  }

  function setScope(owner) {
    if (owner) storage().setItem(MARKER, owner);
    else storage().removeItem(MARKER);
    scope = owner;
  }

  function read(owner = scope) {
    const value = storage().getItem(key(ARCHIVE, owner));
    if (value === null) return { schemaVersion: 1, games: [] };
    const data = JSON.parse(value);
    if (data?.schemaVersion !== 1 || !Array.isArray(data.games)) {
      throw Error("Local game history could not be read.");
    }
    return data;
  }

  function saveGames(games, owner = scope, backupRevision) {
    const data = { ...read(owner), games, savedAt: new Date().toISOString() };
    if (backupRevision !== undefined) data.backupRevision = backupRevision;
    storage().setItem(key(ARCHIVE, owner), JSON.stringify(data));
  }

  function guestMode() {
    try { return storage().getItem(GUEST_MODE) === "1"; } catch { return false; }
  }

  function setGuestMode(value) {
    if (value) storage().setItem(GUEST_MODE, "1");
    else storage().removeItem(GUEST_MODE);
  }

  return {
    key, scope: () => scope, setScope, read, saveGames, guestMode, setGuestMode,
    hasArchive: owner => storage().getItem(key(ARCHIVE, owner)) !== null,
  };
});
