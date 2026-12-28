const QCBoardUI = (() => {
  "use strict";
  const model = QCBoard;
  const image = QCBoardImage;
  const at = ([x, y]) => model.key(x, y);

  function attach(container, game, archive, refresh) {
    if (!container || game?.status !== "finished") return;
    const owner = QCAccount.scope();
    const hasBoard = model.valid(game.board);
    container.innerHTML = hasBoard ? `
      <button class="board-thumb" aria-label="View board"><img alt="Final board"></button>
      <div class="button-row">
        <button class="ghost" data-edit>Edit board</button>
        <button class="primary" data-export>Download PNG</button>
      </div>` : '<button class="ghost" data-add>Add board</button>';
    const open = mode => openBoard(game, owner, archive, refresh, mode);
    if (!hasBoard) {
      container.querySelector("[data-add]").onclick = () => open("photo");
      return;
    }
    const thumb = container.querySelector("img");
    image.savedPNG(game, owner).then(blob => {
      if (!thumb.isConnected) return;
      const url = URL.createObjectURL(blob);
      thumb.onload = thumb.onerror = () => URL.revokeObjectURL(url);
      thumb.src = url;
    }).catch(() => { thumb.alt = "View saved board"; });
    container.querySelector(".board-thumb").onclick = () => open("view");
    container.querySelector("[data-edit]").onclick = () => open("edit");
    container.querySelector("[data-export]").onclick = () => open("export");
  }

  function openBoard(game, owner, archive, refresh, mode) {
    const dialog = document.createElement("dialog");
    dialog.className = "board-dialog";
    dialog.setAttribute("aria-labelledby", "board-heading");
    document.body.append(dialog);
    const find = selector => dialog.querySelector(selector);
    let worker, timer, photo, draft, original, flags, replacing = false;
    const undo = [];

    function stopScan() {
      clearTimeout(timer);
      worker?.terminate();
      worker = null;
    }

    function close(force = false) {
      if (!force && draft && (photo || undo.length) && !confirm("Discard these board changes?")) return;
      stopScan();
      photo = null;
      dialog.close();
      dialog.remove();
    }

    dialog.oncancel = event => { event.preventDefault(); close(); };
    dialog.showModal();

    function panel(title, content) {
      dialog.innerHTML = `
        <div class="board-title">
          <h2 id="board-heading" class="section-title">${title}</h2>
          <button class="ghost" data-close aria-label="Close">×</button>
        </div>
        ${content}
        <p class="board-status" role="status"></p>`;
      find("[data-close]").onclick = () => close();
      find("[data-close]").focus({preventScroll:true});
      dialog.scrollTop = 0;
    }

    function status(text) { find(".board-status").textContent = text; }

    function choose(message = "") {
      stopScan();
      photo = null;
      panel(message ? "Unable to parse image" : "Add board", `
        <p class="board-guide"></p>
        <div class="button-row">
          <button class="primary" data-camera>${message ? "Retake photo" : "Take photo"}</button>
          <button class="ghost" data-file>Choose photo</button>
        </div>
        <input hidden type="file" accept="image/*" capture="environment">
        <input hidden type="file" accept="image/*">
        <p class="muted">The photo stays on this device. Only the tile layout goes into your history.</p>`);
      find(".board-guide").textContent = message || "Photograph the whole board from above. Leave a little space at the edges and move loose tiles away.";
      for (const [action, selector] of [["camera", "input[capture]"], ["file", "input:not([capture])"]]) {
        const input = find(selector);
        find("[data-" + action + "]").onclick = () => input.click();
        input.onchange = () => { if (input.files[0]) readPhoto(input.files[0]); };
      }
    }

    async function readPhoto(file) {
      if (file.size > 20 * 1024 * 1024) return choose("Choose a photo under 20 MB.");
      if (!/^image\/(jpeg|png|webp|heic|heif|avif)$/i.test(file.type)) return choose("Choose a JPEG, PNG or WebP photo.");
      panel("Checking photo…", '<progress aria-label="Reading photo"></progress><button data-cancel>Cancel</button>');
      find("[data-cancel]").onclick = () => close(true);
      const url = URL.createObjectURL(file);
      const source = new Image();
      try {
        source.src = url;
        await source.decode();
        if (!dialog.open) return;
        const width = source.naturalWidth, height = source.naturalHeight;
        if (width * height > 50000000) return choose("Choose a smaller photo under 50 megapixels.");
        const scale = Math.min(1, 1600 / Math.max(width, height));
        photo = document.createElement("canvas");
        photo.width = Math.round(width * scale);
        photo.height = Math.round(height * scale);
        const ctx = photo.getContext("2d");
        ctx.drawImage(source, 0, 0, photo.width, photo.height);
        const pixels = ctx.getImageData(0, 0, photo.width, photo.height);
        worker = new Worker("board-scan.js");
        worker.onerror = () => choose("Couldn’t start the scanner. Reload the app and try again.");
        worker.onmessage = ({data}) => {
          if (data.parsing) {
            find("h2").textContent = "Parsing image…";
            return;
          }
          stopScan();
          if (data.error) return choose(data.error);
          const check = model.inspect(data.cells);
          if (check.errors.length + check.lines.length > 6) return choose("Too many uncertain tiles. Try a clearer overhead photo.");
          startEdit(data.cells, data.flags);
        };
        timer = setTimeout(() => choose("This photo took too long to read. Try a clearer overhead photo."), 8000);
        worker.postMessage(pixels, [pixels.data.buffer]);
      } catch {
        if (dialog.open) choose("Can’t open this image. Choose a JPEG or PNG photo.");
      } finally {
        URL.revokeObjectURL(url);
      }
    }

    function commit(board) {
      const latest = archive.find(game.id);
      if (!dialog.open || owner !== QCAccount.scope() || !latest ||
          QCArchive.canonical(latest.board) !== QCArchive.canonical(game.board)) {
        status("The saved game changed. Reopen it before saving your board.");
        return false;
      }
      const next = {...latest, updatedAt: new Date().toISOString()};
      if (board) next.board = board;
      else delete next.board;
      if (!archive.upsert(next)) return false;
      QCBackup.schedule(0);
      return true;
    }

    async function save() {
      const {errors, lines} = model.inspect(draft);
      if (errors.length) return status(errors[0].message);
      if (lines.length && !confirm("The highlighted lines break the usual rules. Save this board exactly as played?")) return;
      if (replacing && !confirm("Replace the previous board with this one?")) return;
      const board = {version: 1, tiles: draft};
      if (lines.length) board.asPlayed = true;
      const button = find("[data-save]");
      dialog.inert = true;
      button.disabled = true;
      try {
        const blob = await image.encode(image.render(board.tiles));
        if (!commit(board)) return;
        close(true);
        await image.cache(owner, game.id, "put", {signature: image.signature(board.tiles), blob})
          .catch(() => alert("Layout saved. The PNG will be recreated when you open the game."));
        refresh();
      } catch {
        status("Couldn’t create the PNG. Try again.");
      } finally {
        dialog.inert = false;
        button.disabled = false;
      }
    }

    function startEdit(tiles, uncertain = []) {
      original = {tiles: model.normalize(tiles), flags: uncertain};
      draft = original.tiles;
      flags = uncertain;
      panel("Review board", `
        <div class="board-tools">
          <span data-count></span>
          <button data-out aria-label="Zoom out">−</button>
          <button data-fit>Fit</button>
          <button data-in aria-label="Zoom in">+</button>
          ${photo ? '<button data-compare>Photo</button>' : ""}
        </div>
        <div class="board-viewport"><canvas tabindex="0" aria-label="Board. Use arrow keys to move and Enter to edit."></canvas></div>
        <div class="board-hint"><span aria-live="polite"></span><button data-issue>Review</button></div>
        <div class="button-row">
          <button data-undo>Undo</button>
          <button data-reset>Reset</button>
          <button class="primary" data-save>Save board</button>
        </div>
        ${game.board && !photo ? '<div class="button-row"><button class="ghost" data-replace>Replace photo</button><button class="ghost" data-remove>Remove board</button></div>' : ""}`);
      const viewport = find(".board-viewport");
      const canvas = find("canvas");
      let zoom = 1, cell, selected, comparing = false, issueIndex = 0;
      let issues = [];
      if (photo) {
        photo.hidden = true;
        viewport.append(photo);
        find("[data-compare]").onclick = () => {
          comparing = !comparing;
          canvas.hidden = comparing;
          photo.hidden = !comparing;
          find("[data-compare]").textContent = comparing ? "Board" : "Photo";
          draw();
        };
      }

      function draw() {
        if (!viewport.isConnected) return;
        const {columns, rows} = image.dimensions(draft);
        const {errors, lines} = model.inspect(draft);
        issues = [...errors, ...lines, ...flags.map(point => ({message: "Check this symbol", cells: [point]}))];
        const issue = issues[issueIndex % issues.length];
        const marked = new Set(issues.flatMap(item => item.cells.map(at)));
        const active = new Set(issue?.cells.map(at));
        find("[data-count]").textContent = draft.length + " tiles";
        find(".board-hint span").textContent = issue?.message || "Tap a tile to edit or an empty space to add.";
        find("[data-issue]").hidden = !issue;
        find("[data-save]").disabled = !!errors.length || comparing;
        find("[data-save]").textContent = lines.length && !errors.length ? "Save as played" : "Save board";
        find("[data-undo]").disabled = !undo.length;
        find("[data-reset]").disabled = !undo.length;
        if (comparing) {
          photo.style.width = 100 * zoom + "%";
          return;
        }
        const fit = Math.min(viewport.clientWidth / (columns + 2), viewport.clientHeight / (rows + 2));
        cell = fit * zoom;
        canvas.style.width = (columns + 2) * cell + "px";
        canvas.style.height = (rows + 2) * cell + "px";
        const pixels = Math.min(80, Math.ceil(cell * 2), Math.floor(2600 / Math.max(columns + 2, rows + 2)));
        canvas.width = (columns + 2) * pixels;
        canvas.height = (rows + 2) * pixels;
        const ctx = canvas.getContext("2d");
        ctx.scale(pixels, pixels);
        ctx.fillStyle = "#ccc7bb";
        for (let x = 0; x < columns + 2; x++) {
          for (let y = 0; y < rows + 2; y++) ctx.fillRect(x + 0.45, y + 0.45, 0.1, 0.1);
        }
        for (const tile of draft) {
          const [x, y, c, s] = tile;
          image.drawTile(ctx, x + 1, y + 1, 1, c, s);
          if (marked.has(at(tile))) {
            image.highlight(ctx, x + 1, y + 1, 1, active.has(at(tile)));
          }
        }
        if (selected) {
          ctx.strokeStyle = "#00cebb";
          ctx.lineWidth = 0.1;
          ctx.strokeRect(selected[0] + 1, selected[1] + 1, 1, 1);
        }
      }

      function resize(value, point) {
        const cx = (viewport.scrollLeft + viewport.clientWidth / 2) / zoom;
        const cy = (viewport.scrollTop + viewport.clientHeight / 2) / zoom;
        zoom = Math.min(10, Math.max(1, value));
        draw();
        viewport.scrollLeft = (point ? (point[0] + 1.5) * cell : cx * zoom) - viewport.clientWidth / 2;
        viewport.scrollTop = (point ? (point[1] + 1.5) * cell : cy * zoom) - viewport.clientHeight / 2;
      }
      find("[data-in]").onclick = () => resize(zoom * 1.55);
      find("[data-out]").onclick = () => resize(zoom / 1.55);
      find("[data-fit]").onclick = () => resize(1);
      find("[data-issue]").onclick = () => {
        if (comparing) find("[data-compare]").click();
        const issue = issues[issueIndex % issues.length];
        const point = issue.cells[Math.floor(issue.cells.length / 2)];
        if (point) resize(Math.max(zoom, 35 * zoom / cell), point);
        issueIndex++;
      };
      function restore(previous) {
        draft = previous.tiles;
        flags = previous.flags;
        issueIndex = 0;
        selected = null;
        draw();
      }
      find("[data-undo]").onclick = () => restore(undo.pop());
      find("[data-reset]").onclick = () => { undo.length = 0; restore(original); };
      find("[data-save]").onclick = save;
      if (find("[data-replace]")) {
        find("[data-replace]").onclick = () => {
          if (undo.length && !confirm("Discard edits and choose another photo?")) return;
          undo.length = 0;
          draft = null;
          replacing = true;
          choose();
        };
        find("[data-remove]").onclick = () => {
          if (!confirm("Remove this board from the saved game?") || !commit(null)) return;
          image.cache(owner, game.id, "delete").catch(() => {});
          close(true);
          refresh();
        };
      }
      function edit(x, y) {
        const current = draft.find(t => at(t) === model.key(x,y));
        if (!current && !draft.some(t => Math.abs(x - t[0]) + Math.abs(y - t[1]) === 1)) {
          return status("Add a tile next to an existing tile.");
        }
        status("");
        pickTile(x, y, current, tile => {
          undo.push({tiles: draft, flags});
          const next = draft.filter(t => t !== current);
          if (tile) next.push(tile);
          const left = Math.min(...next.map(t => t[0])), top = Math.min(...next.map(t => t[1]));
          const pending = flags.filter(p => at(p) !== model.key(x,y)).map(([a,b]) => [a-left,b-top]);
          restore({tiles: model.normalize(next), flags: pending});
        });
      }
      canvas.onclick = event => {
        const rect = canvas.getBoundingClientRect();
        edit(Math.floor((event.clientX - rect.left) / cell) - 1, Math.floor((event.clientY - rect.top) / cell) - 1);
      };
      canvas.onkeydown = event => {
        selected ||= draft[0].slice(0, 2);
        if (event.key === "Enter") return edit(...selected);
        const step = {ArrowUp:[0,-1], ArrowDown:[0,1], ArrowRight:[1,0], ArrowLeft:[-1,0]}[event.key];
        if (!step) return;
        event.preventDefault();
        const {columns, rows} = image.dimensions(draft);
        selected = selected.map((v,i) => Math.max(-1, Math.min(i ? rows : columns, v + step[i])));
        const tile = draft.find(t => at(t) === at(selected));
        status("Row " + (selected[1]+1) + ", column " + (selected[0]+1) + " · " + (tile ? model.name(tile) : "Empty"));
        resize(zoom, selected);
      };
      const observer = new ResizeObserver(draw);
      observer.observe(viewport);
      dialog.addEventListener("close", () => observer.disconnect(), {once:true});
      draw();
    }

    function pickTile(x, y, current, apply) {
      const picker = document.createElement("dialog");
      picker.className = "board-dialog board-picker";
      picker.setAttribute("aria-label", current ? "Edit tile" : "Add tile");
      picker.innerHTML = `
        <div class="board-title"><h2 class="section-title"></h2><button data-dismiss aria-label="Cancel">×</button></div>
        <div class="board-options" role="group" aria-label="Color"></div>
        <div class="board-options" role="group" aria-label="Shape"></div>
        <div class="button-row">
          ${current && draft.length > 1 ? '<button data-delete>Remove</button>' : ""}
          <button class="primary" data-apply>Apply</button>
        </div>`;
      dialog.append(picker);
      const tile = current ? [...current] : [x, y, 0, 0];
      const groups = [...picker.querySelectorAll(".board-options")];
      function update() {
        picker.querySelector("h2").textContent = model.name(tile);
        groups.forEach((group, i) => {
          [...group.children].forEach((button, index) => {
            const ctx = button.firstChild.getContext("2d");
            image.drawTile(ctx, 0, 0, 96, i === 0 ? index : tile[2], i === 1 ? index : tile[3]);
            button.setAttribute("aria-pressed", index === tile[i+2]);
          });
        });
      }
      groups.forEach((group, i) => {
        (i ? model.shapes : model.colors).forEach((name, index) => {
          const button = document.createElement("button");
          button.setAttribute("aria-label", name);
          button.innerHTML = '<canvas width="96" height="96"></canvas>';
          button.onclick = () => { tile[i+2] = index; update(); };
          group.append(button);
        });
      });
      picker.querySelector("[data-dismiss]").onclick = () => picker.close();
      picker.querySelector("[data-apply]").onclick = () => { picker.close(); apply(tile); };
      const remove = picker.querySelector("[data-delete]");
      if (remove) remove.onclick = () => { picker.close(); apply(null); };
      picker.onclose = () => picker.remove();
      update();
      picker.showModal();
    }

    function downloadPanel() {
      panel("Download PNG", `
        <div class="board-preview"></div>
        <div class="board-form">
          <label><input type="radio" name="format" value="plain" checked>Board only</label>
          <label><input type="radio" name="format" value="info">Board + game info</label>
        </div>
        <fieldset hidden class="board-form">
          <label><input type="checkbox" name="date" checked>Date</label>
          <label><input type="checkbox" name="players" checked>Players</label>
          <label><input type="checkbox" name="scores" checked>Final scores</label>
          <label><input type="checkbox" name="winner" ${game.assignsWinner ? "checked" : "disabled"}>Winner</label>
          ${game.assignsWinner ? "" : '<small>No winner assigned for this game.</small>'}
        </fieldset>
        <a class="board-download" download>Download PNG</a>`);
      const link = find("a");
      const title = game.title.normalize().match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu)?.join("-")
        || `Game-${game.id}`;
      const fields = find("fieldset");
      let url;
      function preview() {
        fields.hidden = find("input:checked").value === "plain";
        const options = {};
        if (!fields.hidden) {
          for (const input of fields.querySelectorAll(":checked")) options[input.name] = true;
        }
        const info = Object.keys(options).length > 0;
        const canvas = image.render(game.board.tiles, game, options);
        const holder = find(".board-preview");
        holder.replaceChildren(canvas);
        link.removeAttribute("href");
        link.textContent = "Preparing PNG…";
        const ready = info ? image.encode(canvas) : image.savedPNG(game, owner);
        ready.then(blob => {
          if (!canvas.isConnected) return;
          URL.revokeObjectURL(url);
          url = URL.createObjectURL(blob);
          link.href = url;
          link.download = `${title}-${info ? "results" : "board"}.png`;
          link.textContent = "Download PNG";
        }).catch(() => status("Couldn’t create the PNG. Please try again."));
      }
      dialog.onchange = preview;
      dialog.onclose = () => URL.revokeObjectURL(url);
      preview();
    }

    if (mode === "photo") choose();
    if (mode === "edit") startEdit(game.board.tiles);
    if (mode === "export") downloadPanel();
    if (mode === "view") {
      panel("Final board", `
        <div class="board-viewport"></div>
        <div class="button-row">
          <button data-zoom>Zoom in</button>
          <button data-edit>Edit board</button>
          <button class="primary" data-export>Download PNG</button>
        </div>`);
      const canvas = image.render(game.board.tiles);
      find(".board-viewport").append(canvas);
      find("[data-zoom]").onclick = event => {
        const zoom = canvas.classList.toggle("board-large");
        event.target.textContent = zoom ? "Fit" : "Zoom in";
      };
      find("[data-edit]").onclick = () => startEdit(game.board.tiles);
      find("[data-export]").onclick = downloadPanel;
    }
  }
  return {attach};
})();
