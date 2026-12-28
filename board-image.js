const QCBoardImage = (() => {
  "use strict";
  const palette = ["#ff494b", "#ff942b", "#ffda36", "#12c59b", "#27aeff", "#9984ff"];

  function drawTile(ctx, x, y, size, color, shape) {
    ctx.save();
    ctx.translate(x + size / 2, y + size / 2);
    ctx.scale(size, size);
    ctx.fillStyle = "#151d29";
    ctx.beginPath();
    ctx.roundRect(-0.485, -0.485, 0.97, 0.97, 0.075);
    ctx.fill();
    ctx.fillStyle = palette[color];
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

  function dimensions(tiles) {
    return {
      columns: Math.max(...tiles.map(t => t[0])) + 1,
      rows: Math.max(...tiles.map(t => t[1])) + 1,
    };
  }

  function details(game, fields) {
    const lines = [];
    if (fields.date) lines.push(new Date(game.gameEndedAt || game.savedAt).toLocaleDateString(undefined, {
      month: "long", day: "numeric", year: "numeric",
    }));
    const players = game.players.map((player, i) => ({
      label: fields.players ? player.name : "Player " + (i + 1), score: player.score,
    }));
    if (fields.winner && game.assignsWinner) {
      const best = Math.max(...players.map(p => p.score));
      const winners = players.filter(p => p.score === best);
      lines.push((winners.length > 1 ? "Tie · " : "Winner · ") + winners.map(p => p.label).join(" & "));
    }
    if (fields.scores || fields.players) {
      for (const player of players) {
        lines.push(player.label + (fields.scores ? "   ·   " + player.score : ""));
      }
    }
    return lines;
  }

  function render(tiles, game, fields = {}) {
    const canvas = document.createElement("canvas");
    const {columns, rows} = dimensions(tiles);
    const lines = game ? details(game, fields) : [];
    const size = Math.min(240, Math.floor(2400 / (Math.max(columns, rows) + 1)));
    canvas.width = Math.max(lines.length ? 1400 : 0, (columns + 1) * size);
    const boardHeight = (rows + 1) * size;
    const lineHeight = Math.round(canvas.width * 0.043);
    canvas.height = boardHeight + (lines.length ? lineHeight * (lines.length + 1) : 0);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#f8f6f0";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const margin = (canvas.width - columns * size) / 2;
    for (const [x, y, color, shape] of tiles) {
      drawTile(ctx, margin + x * size, (y + 0.5) * size, size, color, shape);
    }
    if (lines.length) {
      ctx.fillStyle = "#153f3a";
      ctx.fillRect(0, boardHeight, canvas.width, canvas.height - boardHeight);
      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = "600 " + Math.floor(lineHeight * 0.6) + "px system-ui, sans-serif";
      lines.forEach((line, i) => {
        ctx.fillText(line, canvas.width / 2, boardHeight + lineHeight * (1 + i), canvas.width * 0.93);
      });
    }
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

  async function savedPNG(game, owner) {
    const signature = JSON.stringify(game.board.tiles);
    const saved = await cache(owner, game.id, "get").catch(() => null);
    if (saved?.signature === signature) return saved.blob;
    const blob = await encode(render(game.board.tiles));
    await cache(owner, game.id, "put", {signature, blob}).catch(() => {});
    return blob;
  }

  return {drawTile, dimensions, render, encode, cache, savedPNG};
})();
