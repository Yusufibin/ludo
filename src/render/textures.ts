/**
 * Textures procédurales générées sur canvas (aucun fichier à télécharger) :
 * bois (noyer, érable, chêne), plateau incrusté, lin, feutre, dé, ombres de contact.
 * Chaque texture produit au besoin une carte de hauteur convertie en normal map,
 * et une carte d'occlusion ambiante « précalculée » (l'équivalent des lightmaps du plan).
 */
import * as THREE from 'three';
import { mulberry32 } from '../core/rng';
import { BASE_CORNER, HOME_CELLS, SAFE_INDICES, START_INDEX, TRACK_CELLS } from '../core/board';
import { BOARD_SIZE, CELL } from '../core/layout';
import { Color, COLORS } from '../core/types';

type Ctx = CanvasRenderingContext2D;

export function makeCanvas(w: number, h = w): [HTMLCanvasElement, Ctx] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  return [c, ctx];
}

/** Teintes de pigments naturels (garance, vert-de-gris, ocre, indigo). */
export const PIGMENTS: Record<Color, string> = {
  red: '#9e2f26',
  green: '#3d6b3f',
  yellow: '#c99a2e',
  blue: '#2b4a7d',
};

export interface WoodStyle {
  base: string;
  dark: string;
  light: string;
  grain: number; // densité de veines
  figure: number; // amplitude des ondulations
}

export const WALNUT: WoodStyle = { base: '#5a3a24', dark: '#2e1b0f', light: '#7a5235', grain: 1.0, figure: 1.0 };
export const MAPLE: WoodStyle = { base: '#e2c99d', dark: '#b8935e', light: '#f1dfbc', grain: 0.7, figure: 0.5 };
export const OAK: WoodStyle = { base: '#a27a4f', dark: '#6b4a2b', light: '#c49c6c', grain: 1.2, figure: 0.8 };
export const DARK_OAK: WoodStyle = { base: '#3b2a1e', dark: '#1d130c', light: '#56402e', grain: 1.1, figure: 0.8 };

/** Dessine un grain de bois dans le rectangle (x, y, w, h), veines le long de l'axe x. */
export function drawWood(ctx: Ctx, x: number, y: number, w: number, h: number, st: WoodStyle, seed: number, scale = 1) {
  const rng = mulberry32(seed);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.fillStyle = st.base;
  ctx.fillRect(x, y, w, h);
  // Variations lentes de teinte.
  for (let i = 0; i < 6; i++) {
    const gx = x + rng() * w;
    const gy = y + rng() * h;
    const r = (0.3 + rng() * 0.6) * Math.max(w, h);
    const g = ctx.createRadialGradient(gx, gy, 0, gx, gy, r);
    const col = rng() < 0.5 ? st.dark : st.light;
    g.addColorStop(0, hexA(col, 0.18));
    g.addColorStop(1, hexA(col, 0));
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
  }
  // Veines.
  const n = Math.floor((h / (3 * scale)) * st.grain) + 8;
  const phase = rng() * 10;
  for (let i = 0; i < n; i++) {
    const y0 = y + rng() * h;
    const amp = (2 + rng() * 10) * st.figure * scale;
    const freq = (0.002 + rng() * 0.006) / scale;
    const width = (0.4 + rng() * 2.2) * scale;
    const alpha = 0.04 + rng() * 0.16;
    const col = rng() < 0.75 ? st.dark : st.light;
    ctx.strokeStyle = hexA(col, alpha);
    ctx.lineWidth = width;
    ctx.beginPath();
    for (let px = x - 10; px <= x + w + 10; px += 12 * scale) {
      const py = y0 + Math.sin(px * freq + phase + i * 0.7) * amp + Math.sin(px * freq * 3.1 + i) * amp * 0.25;
      if (px === x - 10) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }
  // Pores.
  const pores = Math.floor((w * h) / (900 * scale * scale));
  ctx.fillStyle = hexA(st.dark, 0.25);
  for (let i = 0; i < pores; i++) {
    const px = x + rng() * w;
    const py = y + rng() * h;
    ctx.fillRect(px, py, (1 + rng() * 4) * scale, 0.6 * scale);
  }
  ctx.restore();
}

function hexA(hex: string, a: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

function mix(hexA_: string, hexB: string, t: number) {
  const a = parseInt(hexA_.slice(1), 16);
  const b = parseInt(hexB.slice(1), 16);
  const r = Math.round(((a >> 16) & 255) * (1 - t) + ((b >> 16) & 255) * t);
  const g = Math.round(((a >> 8) & 255) * (1 - t) + ((b >> 8) & 255) * t);
  const bl = Math.round((a & 255) * (1 - t) + (b & 255) * t);
  return '#' + ((1 << 24) | (r << 16) | (g << 8) | bl).toString(16).slice(1);
}

/** Convertit une carte de hauteur (canal rouge) en normal map. */
export function heightToNormal(src: HTMLCanvasElement, strength: number, outSize = src.width): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(outSize, Math.round((outSize * src.height) / src.width));
  ctx.drawImage(src, 0, 0, c.width, c.height);
  const w = c.width;
  const h = c.height;
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const H = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) H[i] = d[i * 4] / 255;
  const out = ctx.createImageData(w, h);
  const o = out.data;
  for (let y = 0; y < h; y++) {
    const y0 = y > 0 ? y - 1 : y;
    const y1 = y < h - 1 ? y + 1 : y;
    for (let x = 0; x < w; x++) {
      const x0 = x > 0 ? x - 1 : x;
      const x1 = x < w - 1 ? x + 1 : x;
      const dx = (H[y * w + x1] - H[y * w + x0]) * strength;
      const dy = (H[y1 * w + x] - H[y0 * w + x]) * strength;
      const l = Math.sqrt(dx * dx + dy * dy + 1);
      const i = (y * w + x) * 4;
      o[i] = ((-dx / l) * 0.5 + 0.5) * 255;
      o[i + 1] = ((dy / l) * 0.5 + 0.5) * 255;
      o[i + 2] = ((1 / l) * 0.5 + 0.5) * 255;
      o[i + 3] = 255;
    }
  }
  ctx.putImageData(out, 0, 0);
  return c;
}

export function toTexture(c: HTMLCanvasElement, color: boolean, repeat = 1): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (repeat !== 1) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat, repeat);
  }
  t.needsUpdate = true;
  return t;
}

/** Trait « flou » sans ctx.filter (non pris en charge partout) : plusieurs passes élargies. */
function softStroke(ctx: Ctx, path: Path2D, color: string, width: number, spread: number, alpha: number) {
  const steps = 5;
  for (let i = steps; i >= 1; i--) {
    ctx.strokeStyle = hexA(color, (alpha / steps) * 1.4);
    ctx.lineWidth = width + (spread * i) / steps;
    ctx.stroke(path);
  }
}

function starPath(cx: number, cy: number, r: number): Path2D {
  const p = new Path2D();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 === 0 ? r : r * 0.45;
    const x = cx + Math.cos(a) * rr;
    const y = cy + Math.sin(a) * rr;
    if (i === 0) p.moveTo(x, y);
    else p.lineTo(x, y);
  }
  p.closePath();
  return p;
}

export interface BoardMaps {
  map: THREE.Texture;
  normalMap: THREE.Texture | null;
  aoMap: THREE.Texture;
  roughnessMap: THREE.Texture;
}

/**
 * Plateau en noyer avec cases incrustées en érable et bois teinté.
 * `size` : résolution de l'albedo ; `normalSize` : résolution de la normal map (0 = aucune).
 */
export function makeBoardMaps(size: number, normalSize: number): BoardMaps {
  const S = size;
  const pxPerCm = S / BOARD_SIZE;
  const k = S / 2048;
  const [c, ctx] = makeCanvas(S);
  const [hc, hctx] = makeCanvas(S);
  const [ac, actx] = makeCanvas(S);
  const [rc, rctx] = makeCanvas(S);
  hctx.fillStyle = '#808080';
  hctx.fillRect(0, 0, S, S);
  actx.fillStyle = '#ffffff';
  actx.fillRect(0, 0, S, S);
  rctx.fillStyle = 'rgb(0,110,0)';
  rctx.fillRect(0, 0, S, S);

  drawWood(ctx, 0, 0, S, S, WALNUT, 11, k * 1.6);

  const cellPx = CELL * pxPerCm;
  const origin = (S - 15 * cellPx) / 2;
  const cellRect = (gx: number, gy: number, w = 1, h = 1): [number, number, number, number] => [
    origin + gx * cellPx,
    origin + gy * cellPx,
    w * cellPx,
    h * cellPx,
  ];

  const stained = (col: Color, t = 0.62) => ({
    base: mix(MAPLE.base, PIGMENTS[col], t),
    dark: mix(MAPLE.dark, PIGMENTS[col], Math.min(1, t + 0.2)),
    light: mix(MAPLE.light, PIGMENTS[col], t - 0.15),
    grain: 0.8,
    figure: 0.6,
  });

  let seed = 100;
  const inlay = (x: number, y: number, w: number, h: number, st: WoodStyle, vertical = false) => {
    if (vertical) {
      ctx.save();
      ctx.translate(x + w, y);
      ctx.rotate(Math.PI / 2);
      drawWood(ctx, 0, 0, h, w, st, seed++, k);
      ctx.restore();
    } else drawWood(ctx, x, y, w, h, st, seed++, k);
    const p = new Path2D();
    p.rect(x, y, w, h);
    // Rainure de l'incrustation.
    ctx.strokeStyle = 'rgba(30,18,10,0.55)';
    ctx.lineWidth = 2.2 * k;
    ctx.stroke(p);
    hctx.strokeStyle = '#000';
    hctx.lineWidth = 3 * k;
    hctx.stroke(p);
    softStroke(actx, p, '#000000', 2 * k, 14 * k, 0.22);
  };

  // Bases (zones 6x6 teintées avec un carré intérieur en érable).
  for (const col of COLORS) {
    const [bx, by] = BASE_CORNER[col];
    const [x, y, w, h] = cellRect(bx, by, 6, 6);
    inlay(x + 3 * k, y + 3 * k, w - 6 * k, h - 6 * k, stained(col, 0.7));
    const [ix, iy, iw, ih] = cellRect(bx + 0.75, by + 0.75, 4.5, 4.5);
    inlay(ix, iy, iw, ih, MAPLE);
    // Logements creusés des pions.
    for (const [ox, oy] of [
      [1.75, 1.75],
      [4.25, 1.75],
      [1.75, 4.25],
      [4.25, 4.25],
    ]) {
      const cx = origin + (bx + ox) * cellPx;
      const cy = origin + (by + oy) * cellPx;
      const r = cellPx * 0.48;
      const g = ctx.createRadialGradient(cx, cy - r * 0.2, r * 0.2, cx, cy, r);
      g.addColorStop(0, mix(MAPLE.base, PIGMENTS[col], 0.5));
      g.addColorStop(0.85, mix(MAPLE.dark, PIGMENTS[col], 0.75));
      g.addColorStop(1, 'rgba(90,60,35,0.55)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      const hg = hctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      hg.addColorStop(0, '#303030');
      hg.addColorStop(0.8, '#383838');
      hg.addColorStop(1, '#808080');
      hctx.fillStyle = hg;
      hctx.beginPath();
      hctx.arc(cx, cy, r, 0, Math.PI * 2);
      hctx.fill();
      const ag = actx.createRadialGradient(cx, cy, r * 0.5, cx, cy, r);
      ag.addColorStop(0, 'rgba(0,0,0,0.05)');
      ag.addColorStop(1, 'rgba(0,0,0,0.35)');
      actx.fillStyle = ag;
      actx.beginPath();
      actx.arc(cx, cy, r, 0, Math.PI * 2);
      actx.fill();
    }
  }

  // Circuit.
  const startCells = new Map<string, Color>();
  for (const col of COLORS) startCells.set(TRACK_CELLS[START_INDEX[col]].join(','), col);
  TRACK_CELLS.forEach(([gx, gy], idx) => {
    const [x, y, w, h] = cellRect(gx, gy);
    const start = startCells.get(`${gx},${gy}`);
    const vertical = gx >= 6 && gx <= 8;
    inlay(x + 1.5 * k, y + 1.5 * k, w - 3 * k, h - 3 * k, start ? stained(start, 0.68) : MAPLE, vertical);
    if (SAFE_INDICES.has(idx) && !start) {
      const sp = starPath(x + w / 2, y + h / 2, w * 0.32);
      ctx.fillStyle = 'rgba(70,45,25,0.35)';
      ctx.fill(sp);
      ctx.strokeStyle = 'rgba(50,30,15,0.7)';
      ctx.lineWidth = 2.5 * k;
      ctx.stroke(sp);
      hctx.fillStyle = '#505050';
      hctx.fill(sp);
      hctx.strokeStyle = '#202020';
      hctx.lineWidth = 2.5 * k;
      hctx.stroke(sp);
    }
    if (start) {
      // Flèche gravée indiquant le sens de départ.
      const dirs: Record<Color, number> = { red: 0, green: Math.PI / 2, yellow: Math.PI, blue: -Math.PI / 2 };
      const p = new Path2D();
      const cx = x + w / 2,
        cy = y + h / 2,
        r = w * 0.28;
      const a = dirs[start];
      p.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      p.lineTo(cx + Math.cos(a + 2.5) * r, cy + Math.sin(a + 2.5) * r);
      p.lineTo(cx + Math.cos(a - 2.5) * r, cy + Math.sin(a - 2.5) * r);
      p.closePath();
      ctx.fillStyle = 'rgba(255,240,210,0.35)';
      ctx.fill(p);
      hctx.fillStyle = '#505050';
      hctx.fill(p);
    }
  });
  // Couloirs finaux.
  for (const col of COLORS) {
    for (const [gx, gy] of HOME_CELLS[col]) {
      const [x, y, w, h] = cellRect(gx, gy);
      inlay(x + 1.5 * k, y + 1.5 * k, w - 3 * k, h - 3 * k, stained(col, 0.68), gx === 7);
    }
  }
  // Centre : quatre triangles teintés.
  const [cx0, cy0] = [origin + 6 * cellPx, origin + 6 * cellPx];
  const cw = 3 * cellPx;
  const mid: [number, number] = [cx0 + cw / 2, cy0 + cw / 2];
  const tri: Record<Color, [number, number][]> = {
    red: [[cx0, cy0], [cx0, cy0 + cw], mid],
    green: [[cx0, cy0], [cx0 + cw, cy0], mid],
    yellow: [[cx0 + cw, cy0], [cx0 + cw, cy0 + cw], mid],
    blue: [[cx0, cy0 + cw], [cx0 + cw, cy0 + cw], mid],
  };
  for (const col of COLORS) {
    const p = new Path2D();
    tri[col].forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)));
    p.closePath();
    ctx.save();
    ctx.clip(p);
    drawWood(ctx, cx0, cy0, cw, cw, stained(col, 0.72), seed++, k);
    ctx.restore();
    ctx.strokeStyle = 'rgba(30,18,10,0.6)';
    ctx.lineWidth = 2.2 * k;
    ctx.stroke(p);
    hctx.strokeStyle = '#000';
    hctx.lineWidth = 3 * k;
    hctx.stroke(p);
    softStroke(actx, p, '#000000', 2 * k, 12 * k, 0.2);
  }

  // Usure des bords : vernis éclairci et plus rugueux.
  const rng = mulberry32(7);
  const border = origin;
  for (let i = 0; i < 260; i++) {
    const side = Math.floor(rng() * 4);
    const t = rng() * S;
    const d = Math.pow(rng(), 2.5) * border * 0.9;
    const [x, y] = side === 0 ? [t, d] : side === 1 ? [S - d, t] : side === 2 ? [t, S - d] : [d, t];
    const len = (4 + rng() * 26) * k;
    const ang = rng() * Math.PI;
    ctx.strokeStyle = `rgba(200,160,120,${0.03 + rng() * 0.08})`;
    ctx.lineWidth = (0.6 + rng() * 1.5) * k;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
    rctx.strokeStyle = `rgba(0,${160 + rng() * 60},0,0.6)`;
    rctx.lineWidth = ctx.lineWidth * 2;
    rctx.stroke(new Path2D(`M${x},${y}L${x + Math.cos(ang) * len},${y + Math.sin(ang) * len}`));
  }
  const edge = ctx.createLinearGradient(0, 0, border, 0);
  edge.addColorStop(0, 'rgba(190,150,110,0.10)');
  edge.addColorStop(1, 'rgba(190,150,110,0)');
  for (let r = 0; r < 4; r++) {
    ctx.save();
    ctx.translate(S / 2, S / 2);
    ctx.rotate((r * Math.PI) / 2);
    ctx.translate(-S / 2, -S / 2);
    ctx.fillStyle = edge;
    ctx.fillRect(0, 0, border, S);
    ctx.restore();
  }
  // Occlusion le long du bord surélevé.
  const ao = actx.createLinearGradient(0, 0, 10 * k, 0);
  for (let r = 0; r < 4; r++) {
    actx.save();
    actx.translate(S / 2, S / 2);
    actx.rotate((r * Math.PI) / 2);
    actx.translate(-S / 2, -S / 2);
    ao.addColorStop(0, 'rgba(0,0,0,0.25)');
    ao.addColorStop(1, 'rgba(0,0,0,0)');
    actx.fillStyle = ao;
    actx.fillRect(0, 0, 10 * k, S);
    actx.restore();
  }

  const map = toTexture(c, true);
  map.anisotropy = 8;
  const normalMap = normalSize > 0 ? toTexture(heightToNormal(hc, 6 * (normalSize / 2048) + 2, normalSize), false) : null;
  return { map, normalMap, aoMap: toTexture(ac, false), roughnessMap: toTexture(rc, false) };
}

/** Bois générique répétable (corps du plateau, piste de dés, table). */
export function makeWoodMaps(size: number, st: WoodStyle, seed: number, planks = 0): { map: THREE.Texture; normalMap: THREE.Texture } {
  const [c, ctx] = makeCanvas(size);
  const [hc, hctx] = makeCanvas(size);
  hctx.fillStyle = '#808080';
  hctx.fillRect(0, 0, size, size);
  const k = size / 1024;
  if (planks > 0) {
    const ph = size / planks;
    for (let i = 0; i < planks; i++) {
      drawWood(ctx, 0, i * ph, size, ph, { ...st, base: mix(st.base, i % 2 ? st.light : st.dark, 0.12) }, seed + i, k);
      ctx.fillStyle = 'rgba(15,8,4,0.55)';
      ctx.fillRect(0, i * ph, size, 2 * k);
      hctx.fillStyle = '#000';
      hctx.fillRect(0, i * ph - 1 * k, size, 4 * k);
    }
  } else drawWood(ctx, 0, 0, size, size, st, seed, k);
  // Relief du grain à partir de la luminance de l'albedo.
  hctx.globalAlpha = 0.35;
  hctx.drawImage(c, 0, 0);
  hctx.globalAlpha = 1;
  return { map: toTexture(c, true), normalMap: toTexture(heightToNormal(hc, 3, Math.min(size, 1024)), false) };
}

/** Nappe en lin : tissage fin + irrégularités. */
export function makeLinenMaps(size: number): { map: THREE.Texture; normalMap: THREE.Texture } {
  const [c, ctx] = makeCanvas(size);
  const [hc, hctx] = makeCanvas(size);
  ctx.fillStyle = '#b9aa90';
  ctx.fillRect(0, 0, size, size);
  hctx.fillStyle = '#808080';
  hctx.fillRect(0, 0, size, size);
  const rng = mulberry32(3);
  const step = Math.max(2, size / 256);
  for (let i = 0; i < size; i += step) {
    const a = 0.04 + rng() * 0.08;
    ctx.fillStyle = `rgba(120,100,70,${a})`;
    ctx.fillRect(0, i, size, step * 0.5);
    ctx.fillStyle = `rgba(255,250,240,${a})`;
    ctx.fillRect(i, 0, step * 0.5, size);
    hctx.fillStyle = `rgba(0,0,0,${0.25 + rng() * 0.2})`;
    hctx.fillRect(0, i, size, step * 0.5);
    hctx.fillStyle = `rgba(255,255,255,${0.2 + rng() * 0.2})`;
    hctx.fillRect(i, 0, step * 0.5, size);
  }
  // Fils irréguliers (slubs).
  for (let i = 0; i < 300; i++) {
    const y = rng() * size;
    const x = rng() * size;
    ctx.fillStyle = `rgba(110,90,60,${0.05 + rng() * 0.1})`;
    ctx.fillRect(x, y, 20 + rng() * 80, step * 0.6);
  }
  return { map: toTexture(c, true, 1), normalMap: toTexture(heightToNormal(hc, 2.5), false) };
}

/** Feutre : bruit fin. */
export function makeFeltMaps(size: number, color: string): { map: THREE.Texture; normalMap: THREE.Texture } {
  const [c, ctx] = makeCanvas(size);
  const img = ctx.createImageData(size, size);
  const n = parseInt(color.slice(1), 16);
  const [r0, g0, b0] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const rng = mulberry32(5);
  const [hc, hctx] = makeCanvas(size);
  const himg = hctx.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const v = (rng() - 0.5) * 26;
    img.data[i * 4] = r0 + v;
    img.data[i * 4 + 1] = g0 + v;
    img.data[i * 4 + 2] = b0 + v;
    img.data[i * 4 + 3] = 255;
    const hv = 128 + (rng() - 0.5) * 120;
    himg.data[i * 4] = himg.data[i * 4 + 1] = himg.data[i * 4 + 2] = hv;
    himg.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  hctx.putImageData(himg, 0, 0);
  return { map: toTexture(c, true), normalMap: toTexture(heightToNormal(hc, 1.2), false) };
}

/** Atlas 3x2 des faces du dé (résine ivoire, points creusés et peints). */
export function makeDiceMaps(face: number): { map: THREE.Texture; normalMap: THREE.Texture; roughnessMap: THREE.Texture } {
  const [c, ctx] = makeCanvas(face * 3, face * 2);
  const [hc, hctx] = makeCanvas(face * 3, face * 2);
  const [rc, rctx] = makeCanvas(face * 3, face * 2);
  ctx.fillStyle = '#efe6d2';
  ctx.fillRect(0, 0, c.width, c.height);
  hctx.fillStyle = '#808080';
  hctx.fillRect(0, 0, c.width, c.height);
  rctx.fillStyle = 'rgb(0,70,0)';
  rctx.fillRect(0, 0, c.width, c.height);
  const rng = mulberry32(9);
  // Légères inclusions dans la résine.
  for (let i = 0; i < 400; i++) {
    ctx.fillStyle = `rgba(${rng() < 0.5 ? '200,180,140' : '255,255,245'},${0.05 + rng() * 0.1})`;
    ctx.beginPath();
    ctx.arc(rng() * c.width, rng() * c.height, rng() * face * 0.02, 0, Math.PI * 2);
    ctx.fill();
  }
  const pips: Record<number, [number, number][]> = {
    1: [[0.5, 0.5]],
    2: [[0.27, 0.27], [0.73, 0.73]],
    3: [[0.27, 0.27], [0.5, 0.5], [0.73, 0.73]],
    4: [[0.27, 0.27], [0.73, 0.27], [0.27, 0.73], [0.73, 0.73]],
    5: [[0.27, 0.27], [0.73, 0.27], [0.5, 0.5], [0.27, 0.73], [0.73, 0.73]],
    6: [[0.27, 0.25], [0.73, 0.25], [0.27, 0.5], [0.73, 0.5], [0.27, 0.75], [0.73, 0.75]],
  };
  for (let v = 1; v <= 6; v++) {
    const ox = ((v - 1) % 3) * face;
    const oy = Math.floor((v - 1) / 3) * face;
    const r = face * (v === 1 ? 0.12 : 0.085);
    for (const [px, py] of pips[v]) {
      const x = ox + px * face;
      const y = oy + py * face;
      const g = ctx.createRadialGradient(x - r * 0.25, y - r * 0.25, r * 0.1, x, y, r);
      const ink = v === 1 ? ['#8a2a22', '#5a160f'] : ['#3a2c24', '#16100c'];
      g.addColorStop(0, ink[0]);
      g.addColorStop(0.9, ink[1]);
      g.addColorStop(1, '#a89c86');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      const hg = hctx.createRadialGradient(x, y, 0, x, y, r * 1.05);
      hg.addColorStop(0, '#000');
      hg.addColorStop(0.7, '#202020');
      hg.addColorStop(1, '#808080');
      hctx.fillStyle = hg;
      hctx.beginPath();
      hctx.arc(x, y, r * 1.05, 0, Math.PI * 2);
      hctx.fill();
      rctx.fillStyle = 'rgb(0,150,0)';
      rctx.beginPath();
      rctx.arc(x, y, r, 0, Math.PI * 2);
      rctx.fill();
    }
  }
  return { map: toTexture(c, true), normalMap: toTexture(heightToNormal(hc, 5), false), roughnessMap: toTexture(rc, false) };
}

/** Décalque flou d'ombre de contact. */
export function makeContactShadow(): THREE.Texture {
  const [c, ctx] = makeCanvas(128);
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.45, 'rgba(255,255,255,0.7)');
  g.addColorStop(0.75, 'rgba(255,255,255,0.18)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return toTexture(c, false);
}

/** Halo doux des coups jouables. */
export function makeHalo(): THREE.Texture {
  const [c, ctx] = makeCanvas(128);
  const g = ctx.createRadialGradient(64, 64, 20, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.55, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.7, 'rgba(255,255,255,0.5)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return toTexture(c, false);
}

/** Motifs gravés pour l'option daltonisme : un motif par couleur. */
export function makeMotif(col: Color): THREE.Texture {
  const S = 256;
  const [c, ctx] = makeCanvas(S);
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, S, S);
  ctx.fillStyle = '#000';
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 18;
  const m = S / 2;
  if (col === 'red') {
    ctx.beginPath();
    ctx.arc(m, m, 70, 0, Math.PI * 2);
    ctx.fill();
  } else if (col === 'green') {
    ctx.beginPath();
    ctx.moveTo(m, m - 85);
    ctx.lineTo(m + 80, m + 60);
    ctx.lineTo(m - 80, m + 60);
    ctx.closePath();
    ctx.fill();
  } else if (col === 'yellow') {
    ctx.fillRect(m - 85, m - 20, 170, 40);
    ctx.fillRect(m - 20, m - 85, 40, 170);
  } else {
    ctx.beginPath();
    ctx.arc(m, m, 80, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(m, m, 36, 0, Math.PI * 2);
    ctx.stroke();
  }
  return toTexture(heightToNormal(c, 4), false);
}

/** Ombre précalculée du plateau et de la piste sur la table (carte d'occlusion). */
export function makeTableAO(size: number, extent: number, rects: { x: number; z: number; w: number; d: number }[]): THREE.Texture {
  const [c, ctx] = makeCanvas(size);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, size, size);
  const toPx = (v: number) => ((v + extent / 2) / extent) * size;
  for (const r of rects) {
    const x0 = toPx(r.x - r.w / 2);
    const x1 = toPx(r.x + r.w / 2);
    const y0 = toPx(r.z - r.d / 2);
    const y1 = toPx(r.z + r.d / 2);
    const spread = (6 / extent) * size;
    for (let i = 12; i >= 1; i--) {
      const s = (spread * i) / 12;
      ctx.fillStyle = 'rgba(0,0,0,0.075)';
      roundRect(ctx, x0 - s, y0 - s, x1 - x0 + 2 * s, y1 - y0 + 2 * s, s + 2);
    }
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
  }
  return toTexture(c, false);
}

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  ctx.fill();
}
