(function initializeHistory(root) {
  "use strict";

  const format = "q-companion.history";
  const maxFileBytes = 12 * 1024 * 1024;
  const maxGameBytes = 256 * 1024;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

  function required(condition) {
    if (!condition) throw new Error("The history contains an invalid game.");
  }

  function string(value, limit) {
    required(typeof value === "string" && value.length <= limit && !value.includes("\u0000"));
    return value;
  }

  function integer(value, min = 0, max = Number.MAX_SAFE_INTEGER) {
    required(Number.isSafeInteger(value) && value >= min && value <= max);
    return value;
  }

  function date(value) {
    if (value === null) return null;
    required(typeof value === "string" && value.length <= 40 && Number.isFinite(Date.parse(value)));
    return value;
  }

  function validateGame(game) {
    required(game && typeof game === "object");
    const playerCount = integer(game.playerCount, 2, 4);
    required(Array.isArray(game.players) && game.players.length === playerCount);
    const players = game.players.map(player => {
      required(player && typeof player === "object");
      return { id: string(player.id, 100), name: string(player.name, 1024), score: integer(player.score) };
    });
    const playerIds = new Set(players.map(player => player.id));
    required(playerIds.size === playerCount);
    required(Array.isArray(game.turnHistory) && game.turnHistory.length <= 4096);
    const turnHistory = game.turnHistory.map(turn => {
      required(turn && playerIds.has(turn.playerId) && typeof turn.isLastTile === "boolean");
      const item = {
        turnNumber: integer(turn.turnNumber, 1, 4096),
        roundNumber: integer(turn.roundNumber, 1, 4096),
        playerId: turn.playerId,
        playerName: string(turn.playerName, 1024),
        baseScore: integer(turn.baseScore),
        lineBonus: integer(turn.lineBonus),
        lastTileBonus: integer(turn.lastTileBonus),
        turnTotal: integer(turn.turnTotal),
        runningTotal: integer(turn.runningTotal),
        isLastTile: turn.isLastTile,
        timestamp: date(turn.timestamp ?? null),
      };
      if (turn.id !== undefined) item.id = string(turn.id, 128);
      if (turn.manuallyEdited !== undefined) {
        required(typeof turn.manuallyEdited === "boolean");
        item.manuallyEdited = turn.manuallyEdited;
      }
      if (turn.originalPreEndBonusTotal !== undefined) item.originalPreEndBonusTotal = integer(turn.originalPreEndBonusTotal);
      if (turn.editedAt !== undefined) item.editedAt = date(turn.editedAt);
      return item;
    });
    const id = string(game.id, 160);
    required(id.length > 0 && typeof game.assignsWinner === "boolean");
    const savedAt = date(game.savedAt);
    required(savedAt !== null);
    return {
      id,
      title: string(game.title, 1024),
      notes: string(game.notes ?? "", 65536),
      savedAt,
      updatedAt: date(game.updatedAt ?? savedAt),
      status: string(game.status, 40),
      photoStatus: string(game.photoStatus ?? "placeholder", 40),
      playerCount,
      players,
      turnHistory,
      gameStartedAt: date(game.gameStartedAt ?? null),
      gameEndedAt: date(game.gameEndedAt ?? null),
      gameEndReason: game.gameEndReason == null ? null : string(game.gameEndReason, 40),
      assignsWinner: game.assignsWinner,
    };
  }

  function exportHistory(games) {
    return JSON.stringify({ format, schemaVersion: 1, exportedAt: new Date().toISOString(), games }, null, 2);
  }

  function importHistory(text) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error("This file does not contain valid JSON.");
    }
    if (!parsed || parsed.format !== format || parsed.schemaVersion !== 1 || !Array.isArray(parsed.games)) {
      throw new Error("Choose a Q Companion history export in a supported version.");
    }
    return parsed.games.map(validateGame);
  }

  function sameGame(left, right) {
    const { updatedAt: leftTime, ...leftContent } = validateGame(left);
    const { updatedAt: rightTime, ...rightContent } = validateGame(right);
    return JSON.stringify(leftContent) === JSON.stringify(rightContent);
  }

  async function uuidFor(value) {
    const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))).slice(0, 16);
    bytes[6] = (bytes[6] & 15) | 128;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
  }

  async function cloudId(game) {
    return uuid.test(game.id)
      ? game.id
      : uuidFor(JSON.stringify([game.id, game.savedAt, game.gameStartedAt ?? null]));
  }

  async function planImport(current, incoming, keepConflicts = false) {
    const games = [...current];
    const known = new Map(current.map(game => [game.id, game]));
    let added = 0;
    let duplicate = 0;
    let conflicts = 0;
    for (const entry of incoming) {
      let game = validateGame(entry);
      const existing = known.get(game.id);
      if (existing && sameGame(existing, game)) {
        duplicate++;
        continue;
      }
      if (existing) {
        conflicts++;
        if (!keepConflicts) continue;
        const { updatedAt, ...content } = game;
        game = { ...game, id: await uuidFor(JSON.stringify(content)) };
        if (known.has(game.id)) {
          duplicate++;
          continue;
        }
      }
      games.push(game);
      known.set(game.id, game);
      added++;
    }
    return { games, added, duplicate, conflicts };
  }

  const history = { cloudId, exportHistory, importHistory, maxFileBytes, maxGameBytes, planImport, sameGame, uuid, validateGame };
  if (typeof module === "object" && module.exports) module.exports = history;
  else root.QHistory = history;
})(globalThis);
