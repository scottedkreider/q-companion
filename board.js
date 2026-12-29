// A tile is [column, row, color, shape]. IDs are stable across saved games.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.QCBoard = api;
})(globalThis, function () {
  "use strict";
  const colors = ["Red", "Orange", "Yellow", "Green", "Blue", "Purple"];
  const shapes = ["Circle", "Four-point star", "Diamond", "Square", "Eight-point star", "Clover"];
  const key = (x, y) => x + "," + y;
  const name = ([,, color, shape]) => colors[color] + " " + shapes[shape].toLowerCase();

  function normalize(tiles) {
    const left = Math.min(...tiles.map(t => t[0]));
    const top = Math.min(...tiles.map(t => t[1]));
    return tiles.map(([x, y, c, s]) => [x - left, y - top, c, s])
      .sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  }

  function inspect(tiles) {
    const errors = [], lines = [], qwirkles = [];
    const result = { errors, lines, qwirkles };
    const fail = (message, cells = []) => errors.push({ message, cells });
    if (!Array.isArray(tiles) || !tiles.length || tiles.length > 108) {
      fail("A board needs 1 to 108 tiles.");
      return result;
    }
    const grid = new Map(), inventory = new Map();
    for (const tile of tiles) {
      if (!Array.isArray(tile) || tile.length !== 4 ||
          !tile.every((n, i) => Number.isInteger(n) && n >= 0 && n <= (i < 2 ? 90 : 5))) {
        fail("Check tile values and board size.");
        return result;
      }
      const [x, y, c, s] = tile;
      grid.set(key(x, y), tile);
      const type = c * 6 + s;
      if (!inventory.has(type)) inventory.set(type, []);
      inventory.get(type).push(tile);
    }
    if (grid.size !== tiles.length) fail("Two tiles occupy the same space.");
    for (const group of inventory.values()) {
      if (group.length > 3) fail(name(group[0]) + " appears more than three times.", group);
    }

    const visited = new Set([tiles[0]]);
    for (const [x, y] of visited) {
      for (const [dx, dy] of [[1,0], [-1,0], [0,1], [0,-1]]) {
        const neighbor = grid.get(key(x + dx, y + dy));
        if (neighbor) visited.add(neighbor);
      }
    }
    if (visited.size !== tiles.length) {
      const smaller = visited.size > tiles.length / 2 ? tiles.filter(t => !visited.has(t)) : [...visited];
      fail("Connect every tile along a shared edge.", smaller);
    }

    for (const [x, y] of tiles) {
      for (const [dx, dy] of [[1,0], [0,1]]) {
        if (grid.has(key(x - dx, y - dy))) continue;
        const cells = [];
        let next = grid.get(key(x, y));
        while (next) {
          cells.push(next);
          next = grid.get(key(x + dx * cells.length, y + dy * cells.length));
        }
        if (cells.length < 2) continue;
        const colorCount = new Set(cells.map(t => t[2])).size;
        const shapeCount = new Set(cells.map(t => t[3])).size;
        if (colorCount === 1 && shapeCount === cells.length ||
            shapeCount === 1 && colorCount === cells.length) {
          if (cells.length === 6) qwirkles.push(cells);
          continue;
        }
        const where = dx ? "Row " + (y + 1) : "Column " + (x + 1);
        const reason = cells.length > 6 ? "more than six tiles" :
          colorCount === 1 || shapeCount === 1 ? "repeated tile" : "mixed colors and shapes";
        lines.push({ message: where + " · " + reason, cells });
      }
    }
    return result;
  }

  // Seats are player IDs in clockwise order, relative to the original photo.
  const sides = ["Top", "Right", "Bottom", "Left"];

  function place(seats, side, playerId) {
    const next = seats.slice();
    const from = playerId === null ? -1 : seats.indexOf(playerId);
    if (from !== -1) next[from] = seats[side];
    next[side] = playerId;
    return next;
  }

  function viewFrom(side) {
    return (2 - side + 4) % 4;
  }

  function rotatedSeats(seats, turns) {
    return sides.map((_, i) => seats[(i + 4 - turns) % 4]);
  }

  function valid(board, players) {
    if (board?.version !== 1 || Object.keys(board).some(k => !["version", "tiles", "asPlayed", "seats"].includes(k)) ||
        ("asPlayed" in board && board.asPlayed !== true)) return false;
    if ("seats" in board) {
      if (!Array.isArray(board.seats) || board.seats.length !== 4) return false;
      const assigned = board.seats.filter(id => id !== null);
      if (new Set(assigned).size !== assigned.length ||
          !assigned.every(id => typeof id === "string" && id && players?.some(p => p.id === id))) return false;
    }
    const {errors, lines} = inspect(board.tiles);
    return !errors.length && (!lines.length || board.asPlayed === true);
  }

  return { colors, shapes, name, key, normalize, inspect, valid, sides, place, viewFrom, rotatedSeats };
});
