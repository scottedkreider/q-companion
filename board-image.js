const QCBoardImage = (() => {
  "use strict";
  const palette = ["#ff494b", "#ff942b", "#ffda36", "#12c59b", "#27aeff", "#9984ff"];
  // Darken only the green symbols so they stand apart from Qwirkle outlines.
  const tilePalette = palette.slice();
  tilePalette[3] = "#00774f";
  const qwirkleGreen = "#22da66";

  function drawTile(ctx, x, y, size, color, shape) {
    ctx.save();
    ctx.translate(x + size / 2, y + size / 2);
    ctx.scale(size, size);
    ctx.fillStyle = "#151d29";
    ctx.beginPath();
    ctx.roundRect(-0.485, -0.485, 0.97, 0.97, 0.075);
    ctx.fill();
    ctx.fillStyle = tilePalette[color];
    ctx.beginPath();
    if (shape === 0) {
      ctx.arc(0, 0, 0.37, 0, Math.PI * 2);
    } else if (shape === 2) {
      ctx.moveTo(0, -0.42);
      ctx.lineTo(0.42, 0);
      ctx.lineTo(0, 0.42);
      ctx.lineTo(-0.42, 0);
    } else if (shape === 3) {
      ctx.rect(-0.315, -0.315, 0.63, 0.63);
    } else if (shape === 5) {
      ctx.roundRect(-0.4, -0.145, 0.8, 0.29, 0.145);
      ctx.roundRect(-0.145, -0.4, 0.29, 0.8, 0.145);
    } else {
      const tips = shape === 1 ? 4 : 8;
      for (let i = 0; i < tips * 2; i++) {
        const angle = (i + (tips === 4 ? 1 : 0)) * Math.PI / tips;
        const radius = i % 2 ? 0.178 : (tips === 4 ? 0.5 : 0.425);
        ctx.lineTo(radius * Math.cos(angle), radius * Math.sin(angle));
      }
    }
    ctx.fill();
    ctx.restore();
  }

  function highlight(ctx, x, y, size, active = true) {
    ctx.strokeStyle = active ? "#ff4526" : "#ffb432";
    ctx.lineWidth = size * 0.105;
    ctx.strokeRect(x + size * 0.05, y + size * 0.05, size * 0.9, size * 0.9);
  }

  function drawStar(ctx, down) {
    ctx.beginPath();
    ctx.arc(0, 0, 0.27, 0, Math.PI * 2);
    ctx.fillStyle = "#151d29";
    ctx.fill();
    ctx.strokeStyle = "#fffef8";
    ctx.lineWidth = 0.028;
    ctx.stroke();

    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const angle = i * Math.PI / 5 - Math.PI / 2;
      const radius = i % 2 ? 0.125 : 0.24;
      ctx.lineTo(radius * Math.cos(angle), radius * Math.sin(angle) + 0.015);
    }
    ctx.closePath();
    ctx.fillStyle = qwirkleGreen;
    ctx.fill();

    if (down) ctx.rotate(Math.PI / 2);
    ctx.fillStyle = "#000";
    ctx.beginPath();
    ctx.moveTo(-0.11, -0.044);
    ctx.lineTo(0, -0.044);
    ctx.lineTo(0, -0.10);
    ctx.lineTo(0.12, 0);
    ctx.lineTo(0, 0.10);
    ctx.lineTo(0, 0.044);
    ctx.lineTo(-0.11, 0.044);
    ctx.fill();
  }

  function drawQwirkleStars(ctx, qwirkles, size, turns) {
    const starts = new Map();
    for (const line of qwirkles) {
      // Clockwise directions in the viewer's orientation: right, down, left, up.
      const vertical = line[0][0] === line[1][0];
      const direction = (turns + (vertical ? 1 : 0)) % 4;
      const first = direction < 2 ? line[0] : line.at(-1);
      if (!starts.has(first)) starts.set(first, []);
      starts.get(first).push(direction % 2 === 1);
    }
    for (const [[x, y], directions] of starts) {
      for (const down of directions) {
        ctx.save();
        ctx.translate((x + 0.5) * size, (y + 0.5) * size);
        ctx.rotate(-turns * Math.PI / 2);
        ctx.scale(size, size);
        ctx.translate(-0.45, -0.45);
        // Separate the two badges when both lines start on this tile.
        if (directions.length === 2) ctx.translate(down ? 0.21 : -0.21, down ? -0.21 : 0.21);
        drawStar(ctx, down);
        ctx.restore();
      }
    }
  }

  function dimensions(tiles) {
    return {
      columns: Math.max(...tiles.map(t => t[0])) + 1,
      rows: Math.max(...tiles.map(t => t[1])) + 1,
    };
  }

  const font = '"Arial", "Helvetica Neue", "Roboto", "DejaVu Sans", sans-serif';
  const noteFont = "400 29px " + font;
  const lineHeight = 40;

  // Measure in the same 1000-unit coordinate system used to draw the footer.
  function wrapNotes(ctx, text) {
    if (!text) return [];
    ctx.font = noteFont;
    const lines = [];
    const fits = value => ctx.measureText(value).width <= 910;
    for (const paragraph of text.split(/\r\n?|\n/)) {
      let line = "";
      for (const word of paragraph.trim().split(/\s+/)) {
        const next = line ? line + " " + word : word;
        if (fits(next)) {
          line = next;
          continue;
        }
        if (line) lines.push(line);
        line = word;
        if (!fits(word)) {
          line = "";
          for (const char of word) {
            if (!fits(line + char)) {
              lines.push(line);
              line = "";
            }
            line += char;
          }
        }
      }
      lines.push(line);
    }
    return lines;
  }

  function details(game, fields, ctx) {
    const players = game.players.map((player, i) => ({
      label: fields.players ? player.name : "Player " + (i + 1),
      score: player.score,
    }));
    const best = Math.max(...players.map(p => p.score));
    const winners = fields.winner && game.assignsWinner ? players.filter(p => p.score === best) : [];
    const date = fields.date ? new Date(game.gameEndedAt || game.savedAt).toLocaleDateString(undefined, {
      month: "short", day: "numeric", year: "numeric",
    }).toLocaleUpperCase() : "";
    const showPlayers = fields.players || fields.scores;
    const header = date || winners.length ? 100 : 0;
    const standings = showPlayers ? (fields.scores ? 180 : 96) : 0;
    const notes = wrapNotes(ctx, fields.notes && game.notes?.trim());
    const height = header + standings + (notes.length ? 94 + notes.length * lineHeight : 0);
    return { players, winners, date, header, standings, scores: fields.scores, notes, height };
  }

  // Draw the award as a path so exports look consistent across emoji fonts.
  function trophy(ctx, x, y) {
    ctx.save();
    ctx.translate(x, y);
    ctx.lineWidth = 4;
    ctx.strokeStyle = ctx.fillStyle;
    ctx.beginPath();
    ctx.moveTo(-9, -10);
    ctx.lineTo(-18, -10);
    ctx.quadraticCurveTo(-18, 2, -6, 2);
    ctx.moveTo(9, -10);
    ctx.lineTo(18, -10);
    ctx.quadraticCurveTo(18, 2, 6, 2);
    ctx.moveTo(0, 4);
    ctx.lineTo(0, 14);
    ctx.moveTo(-10, 15);
    ctx.lineTo(10, 15);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-12, -16);
    ctx.lineTo(12, -16);
    ctx.bezierCurveTo(12, 13, -12, 13, -12, -16);
    ctx.fill();
    ctx.restore();
  }

  // Use a fixed design width to keep the typography proportional on tall boards.
  function drawResults(ctx, top, width, info) {
    const { players, winners, date, header, standings, scores, notes } = info;
    const scale = width / 1000;
    const gold = "#ffda65";
    ctx.save();
    ctx.translate(0, top);
    ctx.scale(scale, scale);
    ctx.fillStyle = "#151d29";
    ctx.fillRect(0, 0, 1000, info.height + 1);
    palette.forEach((color, i) => {
      ctx.fillStyle = color;
      ctx.fillRect(i * 1000 / palette.length, 0, 1000 / palette.length + 1, 7);
    });
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    if (header) {
      if (date) {
        ctx.fillStyle = "#d4dce6";
        ctx.font = "700 26px " + font;
        ctx.textAlign = winners.length ? "right" : "center";
        ctx.letterSpacing = "2px";
        ctx.fillText(date, winners.length ? 952 : 500, 56, 310);
        ctx.letterSpacing = "0px";
      }
      if (winners.length) {
        ctx.fillStyle = gold;
        trophy(ctx, 66, 54);
        ctx.textAlign = "left";
        ctx.font = "900 26px " + font;
        ctx.letterSpacing = "2px";
        const label = winners.length > 1 ? "TIE" : "WINNER";
        ctx.fillText(label, 105, 56);
        const left = 128 + ctx.measureText(label).width;
        ctx.letterSpacing = "0px";
        ctx.fillStyle = "#ffffff";
        ctx.font = "700 34px " + font;
        ctx.fillText(winners.map(p => p.label).join(" & "), left, 56, (date ? 615 : 952) - left);
      }
      if (standings) {
        ctx.fillStyle = "#354253";
        ctx.fillRect(45, header, 910, 2);
      }
    }
    if (standings) {
      const column = 960 / players.length;
      ctx.textAlign = "center";
      players.forEach((player, i) => {
        const x = 20 + (i + 0.5) * column;
        const won = winners.includes(player);
        if (i) {
          ctx.fillStyle = "#354253";
          ctx.fillRect(x - column / 2, header + 25, 2, standings - 50);
        }
        if (scores) {
          ctx.font = "italic 900 90px " + font;
          ctx.fillStyle = won ? gold : "#ffffff";
          ctx.fillText(String(player.score), x, header + 71, column - 38);
        }
        ctx.font = "700 34px " + font;
        ctx.fillStyle = won ? gold : "#d4dce6";
        ctx.fillText(player.label, x, header + (scores ? 137 : 52), column - 32);
      });
    }
    if (notes.length) {
      const y = header + standings;
      ctx.fillStyle = "#354253";
      if (y) ctx.fillRect(45, y, 910, 2);
      ctx.textAlign = "left";
      ctx.font = "900 24px " + font;
      ctx.fillStyle = gold;
      ctx.letterSpacing = "2px";
      ctx.fillText("NOTES", 45, y + 42);
      ctx.letterSpacing = "0px";
      ctx.font = noteFont;
      ctx.fillStyle = "#f4f6fb";
      notes.forEach((line, i) => ctx.fillText(line, 45, y + 84 + i * lineHeight, 910));
    }
    ctx.restore();
  }

  function drawSeats(ctx, boardWidth, boardHeight, scale, seats, players) {
    const w = boardWidth / scale, h = boardHeight / scale;
    const centers = [[w / 2, 34], [w - 89, h / 2], [w / 2, h - 34], [89, h / 2]];
    ctx.save();
    ctx.scale(scale, scale);
    ctx.font = 'bold 26px Arial, sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    seats.forEach((id, side) => {
      const player = players.find(p => p.id === id);
      if (!player) return;
      const [x, y] = centers[side];
      const width = Math.min(146, Math.max(86, ctx.measureText(player.name).width + 28));
      ctx.fillStyle = side === 2 ? "#0b674e" : "#182941";
      ctx.beginPath();
      ctx.roundRect(x - width / 2, y - 23, width, 46, 23);
      ctx.fill();
      ctx.fillStyle = "#fffdf7";
      ctx.fillText(player.name, x, y, width - 20);
    });
    ctx.restore();
  }

  function render(tiles, game, fields = {}, {turns = 0, positions = false} = {}) {
    const canvas = document.createElement("canvas");
    const {columns, rows} = dimensions(tiles);
    const ctx = canvas.getContext("2d");
    const info = game ? details(game, fields, ctx) : null;
    const footer = info?.height || 0;
    const size = Math.min(240, Math.floor(2400 / (Math.max(columns, rows) + 1)));
    const seats = positions && game?.board?.seats;
    const scale = Math.max(1, Math.max(columns, rows) * size / 1000);
    const width = ((turns % 2 ? rows : columns) + 1) * size;
    const height = ((turns % 2 ? columns : rows) + 1) * size;
    const fullWidth = Math.max(footer ? 1400 : 0, width + (seats ? Math.ceil(356 * scale) : 0));
    const boardHeight = height + (seats ? Math.ceil(136 * scale) : 0);
    const fullHeight = boardHeight + Math.ceil(footer * fullWidth / 1000);
    // Keep long notes within a phone-sized canvas budget without clipping lines.
    const fit = Math.min(1, 4096 / fullHeight);
    canvas.width = Math.ceil(fullWidth * fit);
    canvas.height = Math.ceil(fullHeight * fit);
    ctx.scale(fit, fit);
    ctx.fillStyle = "#f8f6f0";
    ctx.fillRect(0, 0, fullWidth, fullHeight);
    // Rotate only the playing surface. Labels and results stay upright.
    ctx.save();
    ctx.translate(fullWidth / 2, boardHeight / 2);
    ctx.rotate(turns * Math.PI / 2);
    ctx.translate(-columns * size / 2, -rows * size / 2);
    for (const [x, y, color, shape] of tiles) {
      drawTile(ctx, x * size, y * size, size, color, shape);
    }
    const {lines, qwirkles} = QCBoard.inspect(tiles);
    // Leave enough dark space around the symbols to scan the PNG again.
    ctx.strokeStyle = qwirkleGreen;
    ctx.lineWidth = size * 0.05;
    for (const [x, y] of new Set(qwirkles.flat())) {
      ctx.strokeRect((x + 0.025) * size, (y + 0.025) * size, size * 0.95, size * 0.95);
    }
    // Errors take precedence where two lines cross.
    for (const [x, y] of new Set(lines.flatMap(line => line.cells))) {
      highlight(ctx, x * size, y * size, size);
    }
    drawQwirkleStars(ctx, qwirkles, size, turns);
    ctx.restore();
    if (seats) drawSeats(ctx, fullWidth, boardHeight, scale, QCBoard.rotatedSeats(seats, turns), game.players);
    if (footer) drawResults(ctx, boardHeight, fullWidth, info);
    return canvas;
  }

  function encode(canvas) {
    return new Promise((resolve, reject) => {
      canvas.toBlob(blob => blob ? resolve(blob) : reject(Error("Couldn’t create the PNG.")), "image/png");
    });
  }

  // A missing or evicted image is recoverable from the game record.
  function cache(owner, id, action, value) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open("q-companion.boards", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("images");
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction("images", action === "get" ? "readonly" : "readwrite");
        const store = tx.objectStore("images");
        const key = [owner, id];
        const request = action === "put" ? store.put(value, key) : store[action](key);
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error);
        db.close();
      };
    });
  }

  // Regenerate cached PNGs when the board artwork changes.
  function signature(tiles) {
    return "v5:" + JSON.stringify(tiles);
  }

  async function savedPNG(game, owner) {
    const current = signature(game.board.tiles);
    const saved = await cache(owner, game.id, "get").catch(() => null);
    if (saved?.signature === current) return saved.blob;
    const blob = await encode(render(game.board.tiles));
    await cache(owner, game.id, "put", {signature: current, blob}).catch(() => {});
    return blob;
  }

  return {drawTile, highlight, dimensions, render, encode, cache, signature, savedPNG};
})();
