"use strict";

// Isolate bright ink against black tile faces, then measure connected symbols.
// Use chroma instead of brightness so the table and black tile seams drop out.
function symbols({ data, width, height }) {
  const count = width * height;
  const ink = new Uint8Array(count);
  const queue = new Int32Array(count);
  for (let i = 0; i < count; i++) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    const warm = r > g && r > b;
    const cool = b > g && g - r < chroma * 0.36 ? 28 : 46;
    const threshold = warm ? Math.max(92, r * 0.48) : cool;
    if (chroma > threshold && Math.max(r, g, b) > 96) ink[i] = 1;
  }

  const found = [];
  const offsets = [-1, 1, -width, width];
  for (let start = 0; start < count; start++) {
    if (!ink[start]) continue;
    let left = width, right = 0, top = height, bottom = 0;
    let red = 0, green = 0, blue = 0;
    ink[start] = 0;
    queue[0] = start;
    let area = 1;
    for (let k = 0; k < area; k++) {
      const i = queue[k];
      const x = i % width, y = Math.floor(i / width);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      red += data[4 * i];
      green += data[4 * i + 1];
      blue += data[4 * i + 2];
      for (const offset of offsets) {
        const next = i + offset;
        if (ink[next]) {
          ink[next] = 0;
          queue[area++] = next;
        }
      }
    }
    const w = right - left + 1, h = bottom - top + 1;
    const fill = area / (w * h);
    if (area < 48 || Math.min(w, h) < 9 || fill < 0.26 || h < w * 0.34 || w < h * 0.34 ||
        Math.max(w, h) > Math.max(width, height) / 5) continue;
    const x = (left + right) / 2, y = (top + bottom) / 2;
    // Warm wood can cross the pixel threshold, but its average saturation is lower.
    if (red > green && green > blue && red - blue < 119 * area && green - blue > (red - blue) * 0.27) continue;
    const moments = describe(queue, area, width, x, y);
    if (moments.density < 7) continue;
    let dark = 0;
    for (let k = 0; k < 24; k++) {
      const a = Math.PI * k / 12;
      const px = Math.round(x + 2.35 * moments.sx * Math.cos(a));
      const py = Math.round(y + 2.35 * moments.sy * Math.sin(a));
      const p = (py * width + px) * 4;
      if (data[p] + data[p + 1] + data[p + 2] < 300) dark++;
    }
    if (dark >= 9 || (blue > red && blue / area > 165 && dark >= 3)) {
      found.push({ ...moments, x, y, r: red / area, g: green / area, b: blue / area });
    }
  }
  return found;
}

// Whiten the silhouette to compensate for foreshortening. The fourth angular
// moment distinguishes diagonal points from axial lobes. Density separates
// solid shapes from stars, even when the printed symbols differ in size.
function describe(queue, area, width, x, y) {
  let xx = 0, xy = 0, yy = 0;
  for (let k = 0; k < area; k++) {
    const dx = queue[k] % width - x, dy = Math.floor(queue[k] / width) - y;
    xx += dx * dx;
    xy += dx * dy;
    yy += dy * dy;
  }
  const sx = Math.sqrt(xx / area);
  const sy = Math.sqrt((yy - xy * xy / xx) / area);
  let m4 = 0, phase = 0;
  for (let k = 0; k < area; k++) {
    const dx = queue[k] % width - x, dy = Math.floor(queue[k] / width) - y;
    const a = dx / sx, b = (dy - dx * xy / xx) / sy;
    const c = a * a - b * b, s = 2 * a * b;
    const r2 = a * a + b * b || 1;
    const real = (c * c - s * s) / r2;
    const imag = 2 * c * s / r2;
    m4 += real;
    phase += imag;
  }
  return {sx, sy, m4: m4 / area, phase: phase / area, density: area / (sx * sy)};
}

function colorOf({r, g, b}) {
  if (r >= g && r >= b) {
    const warmth = (g - b) / (r - Math.min(g, b));
    if (warmth < 0.27) return 0;
    return warmth < 0.72 ? 1 : 2;
  }
  if (g >= b) return 3;
  return (g - r) / (b - r) > 0.39 ? 4 : 5;
}

function shapeOf(tile, angle) {
  const {m4, phase, density} = tile;
  const strength = Math.hypot(m4, phase);
  const aligned = m4 * Math.cos(4 * angle) + phase * Math.sin(4 * angle);
  if (density > 11.78) {
    if (strength < 0.24) return 0;
    return aligned > 0 ? 2 : 3;
  }
  if (strength < 0.44) return 4;
  return density < 9.75 ? 1 : 5;
}

// Neighbor distances measured in symbol radii adapt to perspective across a table.
function grid(tiles) {
  const pairs = [];
  let sin = 0, cos = 0;
  for (const [i, a] of tiles.entries()) {
    a.links = [];
    a.rays = shapeOf(a, 0) === 4;
    for (let j = 0; j < i; j++) {
      const b = tiles[j];
      if (Math.max(a.sx, b.sx) > 2 * Math.min(a.sx, b.sx) ||
          Math.max(a.sy, b.sy) > 2 * Math.min(a.sy, b.sy)) continue;
      const dx = (b.x - a.x) * 2 / (b.sx + a.sx);
      const dy = (b.y - a.y) * 2 / (b.sy + a.sy);
      const length = Math.hypot(dx, dy);
      const smallRays = a.rays || b.rays;
      if (length < 3.7 || length > (smallRays ? 8.9 : 7.1)) continue;
      const angle = Math.atan2(dy, dx);
      pairs.push({a, b, dx, dy});
      if (length < 6.25) {
        sin += Math.sin(4 * angle);
        cos += Math.cos(4 * angle);
      }
    }
  }
  const angle = Math.atan2(sin, cos) / 4;
  for (const {a, b, dx, dy} of pairs) {
    const col = dx * Math.cos(angle) + dy * Math.sin(angle);
    const row = dy * Math.cos(angle) - dx * Math.sin(angle);
    const along = Math.max(Math.abs(col), Math.abs(row));
    const across = Math.min(Math.abs(col), Math.abs(row));
    if (across > 0.4 * along || along < 3.85) continue;
    const x = Math.abs(col) > Math.abs(row) ? Math.sign(col) : 0;
    const y = x ? 0 : Math.sign(row);
    a.links.push({tile:b, x, y});
    b.links.push({tile:a, x:-x, y:-y});
  }

  const groups = [];
  for (const first of tiles) {
    if (first.col !== undefined) continue;
    first.col = first.row = 0;
    const group = [first];
    for (const a of group) {
      for (const {tile, x, y} of a.links) {
        if (tile.col !== undefined) continue;
        tile.col = a.col + x;
        tile.row = a.row + y;
        group.push(tile);
      }
    }
    groups.push(group);
  }
  groups.sort((a,b) => b.length - a.length);
  const board = groups[0] || [];
  const left = Math.min(...board.map(t => t.col));
  const top = Math.min(...board.map(t => t.row));
  const cells = board.map(t => [t.col-left, t.row-top, colorOf(t), shapeOf(t,angle)]);
  return {cells, groups, angle};
}

// Sample high-contrast edges before allocating the full component buffers.
function sharpEnough({ data, width, height }) {
  let sharp = 0, sampled = 0;
  for (let y = 2; y < height - 2; y += 4) {
    for (let x = 2; x < width - 2; x += 4) {
      const i = (y * width + x) * 4;
      if (Math.max(Math.abs(data[i] - data[i+8]), Math.abs(data[i+1] - data[i+9]),
          Math.abs(data[i+2] - data[i+10])) > 65) sharp++;
      sampled++;
    }
  }
  return sharp > sampled * 0.004;
}

function scan(image, progress) {
  if (!sharpEnough(image)) throw Error("The photo lacks detail. Focus on the tiles in brighter light.");
  progress?.();
  const parts = symbols(image);
  const retake = "Photograph the entire board from above. Move loose tiles away and avoid glare.";
  if (parts.length > 350 || parts.length < 6) throw Error(retake);
  const { cells, groups } = grid(parts);
  if (cells.length < 6 || cells.length > 108 || cells.length < parts.length * 0.62 ||
      groups[1]?.length > Math.max(10, cells.length * 0.15)) throw Error(retake);
  const {width, height, data} = image;
  const flags = [];
  for (const [i, tile] of groups[0].entries()) {
    const { x, y, sx, sy, m4, phase, density } = tile;
    if (x < sx * 2 || width - x < sx * 2 || y < sy * 2 || height - y < sy * 2) {
      throw Error("Step back so every tile fits inside the photo.");
    }
    const strength = Math.hypot(m4, phase);
    if (density < 7.7 || (strength > 0.24 && strength < 0.4) || density > 11.62 && density < 11.84) {
      flags.push(cells[i].slice(0, 2));
    }
  }
  // A clipped symbol can drop out of the connected group entirely.
  function edgeInk(start, stride, length, axis, scale) {
    const near = groups[0].filter(t => {
      const distance = axis === "x" ? (start ? height - t.y : t.y) / t.sy :
        (start ? width - t.x : t.x) / t.sx;
      return distance < 9;
    });
    const low = Math.min(...near.map(t => t[axis] - 4 * t[scale]));
    const high = Math.max(...near.map(t => t[axis] + 4 * t[scale]));
    let clipped = 0;
    for (let i = Math.max(0, Math.floor(low)); i < Math.min(high, length); i++) {
      const p = 4 * (start + i * stride);
      const r = data[p], g = data[p + 1], b = data[p + 2];
      if (Math.max(r, g, b) - Math.min(r, g, b) > 130) clipped++;
    }
    return clipped > length * 0.012;
  }
  if (edgeInk(0, width, height, "y", "sy") || edgeInk(width - 1, width, height, "y", "sy") ||
      edgeInk(0, 1, width, "x", "sx") || edgeInk((height - 1) * width, 1, width, "x", "sx")) {
    throw Error("Step back so every tile fits inside the photo.");
  }
  if (flags.length > 6 || new Set(cells.map(([x,y]) => x + "," + y)).size !== cells.length) throw Error(retake);
  return {cells, flags};
}

self.onmessage = event => {
  try {
    self.postMessage(scan(event.data, () => self.postMessage({parsing: true})));
  } catch (error) {
    self.postMessage({error: error.message});
  }
};
