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
import type { Scans } from './assets';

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

/**
 * Convertit une carte de hauteur (canal rouge) en normal map. Avec `base` (normal map existante,
 * par exemple le relief d'un scan de bois), les deux reliefs sont combinés (mélange « whiteout »).
 */
export function heightToNormal(src: HTMLCanvasElement, strength: number, outSize = src.width, base?: HTMLCanvasElement): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(outSize, Math.round((outSize * src.height) / src.width));
  ctx.drawImage(src, 0, 0, c.width, c.height);
  const w = c.width;
  const h = c.height;
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const H = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) H[i] = d[i * 4] / 255;
  let B: Uint8ClampedArray | null = null;
  if (base) {
    ctx.drawImage(base, 0, 0, w, h);
    B = ctx.getImageData(0, 0, w, h).data;
  }
  const out = ctx.createImageData(w, h);
  const o = out.data;
  for (let y = 0; y < h; y++) {
    const y0 = y > 0 ? y - 1 : y;
    const y1 = y < h - 1 ? y + 1 : y;
    for (let x = 0; x < w; x++) {
      const x0 = x > 0 ? x - 1 : x;
      const x1 = x < w - 1 ? x + 1 : x;
      const i = (y * w + x) * 4;
      let nx = -(H[y * w + x1] - H[y * w + x0]) * strength;
      let ny = (H[y1 * w + x] - H[y0 * w + x]) * strength;
      let nz = 1;
      if (B) {
        nx += (B[i] / 255) * 2 - 1;
        ny += (B[i + 1] / 255) * 2 - 1;
        nz *= Math.max(0.05, (B[i + 2] / 255) * 2 - 1);
      }
      const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
      o[i] = ((nx / l) * 0.5 + 0.5) * 255;
      o[i + 1] = ((ny / l) * 0.5 + 0.5) * 255;
      o[i + 2] = ((nz / l) * 0.5 + 0.5) * 255;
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
  /** Rugosité du vernis : traces de doigts, rayures, éclats (null sans les scans). */
  clearcoatRoughnessMap: THREE.Texture | null;
}

interface Layer {
  c: HTMLCanvasElement;
  ctx: Ctx;
}

/** Calque dessiné dans l'espace de l'albedo (S px) quelle que soit sa propre résolution. */
function layer(n: number, S: number, fill: string): Layer {
  const [c, ctx] = makeCanvas(n);
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, n, n);
  ctx.setTransform(n / S, 0, 0, n / S, 0, 0);
  return { c, ctx };
}

/** Teinte d'un bois clair (pigment plus ou moins dilué). */
function stainColor(col: Color, t: number) {
  return mix('#ffffff', PIGMENTS[col], Math.min(1, t + 0.2));
}

/**
 * Détail de rugosité du vernis à partir des imperfections scannées (canal vert, lu par three.js) :
 * base + traces de doigts (R) + rayures (G) + traînées (B).
 */
export function clearcoatDetail(imperf: CanvasImageSource & { width: number; height: number }, w: { base: number; fp: number; sc: number; du: number }, size = 1024): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(size);
  ctx.drawImage(imperf, 0, 0, size, size);
  const d = ctx.getImageData(0, 0, size, size);
  const p = d.data;
  for (let i = 0; i < p.length; i += 4) {
    const v = w.base + (p[i] / 255) * w.fp + (p[i + 1] / 255) * w.sc + (p[i + 2] / 255) * w.du;
    p[i] = 0;
    p[i + 1] = Math.min(255, v * 255);
    p[i + 2] = 0;
    p[i + 3] = 255;
  }
  ctx.putImageData(d, 0, 0);
  return c;
}

/** Poussière (couleur feutrée, alpha = canal B des imperfections). */
function dustCanvas(imperf: CanvasImageSource): HTMLCanvasElement {
  const n = 512;
  const [c, ctx] = makeCanvas(n);
  ctx.drawImage(imperf, 0, 0, n, n);
  const d = ctx.getImageData(0, 0, n, n);
  const p = d.data;
  for (let i = 0; i < p.length; i += 4) {
    const a = Math.max(0, p[i + 2] / 255 - 0.25) * 1.3;
    p[i] = 206;
    p[i + 1] = 196;
    p[i + 2] = 176;
    p[i + 3] = Math.min(255, a * 255);
  }
  ctx.putImageData(d, 0, 0);
  return c;
}

/**
 * Plateau en noyer avec cases incrustées en érable et bois teinté.
 * `size` : résolution de l'albedo ; `normalSize` : résolution de la normal map (0 = aucune).
 * Avec `scans`, les bois sont de vrais scans (Poly Haven, CC0) et le vernis porte des imperfections
 * scannées (ambientCG, CC0) ; sinon, bois procéduraux (premier écran, hors ligne).
 */
export function makeBoardMaps(size: number, normalSize: number, scans: Scans | null = null): BoardMaps {
  const S = size;
  const pxPerCm = S / BOARD_SIZE;
  const k = S / 2048;
  const L = {
    col: layer(S, S, '#000'),
    h: layer(Math.max(normalSize, 8), S, '#808080'),
    nb: scans && normalSize > 0 ? layer(normalSize, S, '#8080ff') : null,
    ao: layer(Math.min(S, 1024), S, '#ffffff'),
    r: layer(Math.min(S, 1024), S, 'rgb(0,110,0)'),
    cc: scans ? layer(Math.min(S, 2048), S, '#000') : null,
  };
  const ctx = L.col.ctx;
  const hctx = L.h.ctx;
  const actx = L.ao.ctx;
  const rctx = L.r.ctx;
  const rng = mulberry32(7);
  const grooves: Path2D[] = [];

  /** Remplit une zone de bois : scan (couleur, relief, rugosité) ou bois procédural. */
  const woodFill = (x: number, y: number, w: number, h: number, which: 'walnut' | 'maple', stain: string | null, vertical: boolean, seed: number, clip?: Path2D) => {
    if (!scans) {
      const st: WoodStyle =
        which === 'walnut'
          ? WALNUT
          : stain
            ? { base: mixMul(MAPLE.base, stain), dark: mixMul(MAPLE.dark, stain), light: mixMul(MAPLE.light, stain), grain: 0.8, figure: 0.6 }
            : MAPLE;
      ctx.save();
      if (clip) ctx.clip(clip);
      if (vertical) {
        ctx.translate(x + w, y);
        ctx.rotate(Math.PI / 2);
        drawWood(ctx, 0, 0, h, w, st, seed, which === 'walnut' ? k * 1.6 : k);
      } else drawWood(ctx, x, y, w, h, st, seed, which === 'walnut' ? k * 1.6 : k);
      ctx.restore();
      return;
    }
    const sc = scans[which];
    const iw = sc.col.naturalWidth;
    const scale = (sc.widthCm * pxPerCm) / iw;
    const ox = rng() * iw;
    const oy = rng() * iw;
    const jobs: [Ctx, CanvasImageSource, number][] = [[ctx, sc.col, iw]];
    if (L.nb) jobs.push([L.nb.ctx, vertical ? sc.norRot : sc.nor, sc.nor.naturalWidth]);
    jobs.push([rctx, sc.rough, sc.rough.naturalWidth]);
    for (const [c, img, n] of jobs) {
      const f = iw / n; // les cartes peuvent être plus petites que la couleur
      const pat = c.createPattern(img, 'repeat')!;
      let m = new DOMMatrix().translateSelf(x, y);
      if (vertical) m = m.rotateSelf(90);
      m = m.scaleSelf(scale * f, scale * f).translateSelf(-ox / f, -oy / f);
      pat.setTransform(m);
      c.save();
      const area = clip ?? new Path2D();
      if (!clip) area.rect(x, y, w, h);
      c.fillStyle = pat;
      c.fill(area);
      if (stain && c === ctx) {
        // Teinture : la couleur du pigment sur la luminance du bois (le grain reste visible),
        // puis une lasure légère pour la profondeur. Les quatre couleurs restent bien distinctes.
        c.globalCompositeOperation = 'color';
        c.globalAlpha = 0.9;
        c.fillStyle = stain;
        c.fill(area);
        c.globalCompositeOperation = 'multiply';
        c.globalAlpha = 1;
        c.fillStyle = mix('#ffffff', stain, 0.45);
        c.fill(area);
      }
      c.restore();
    }
  };

  woodFill(0, 0, S, S, 'walnut', null, false, 11);

  const cellPx = CELL * pxPerCm;
  const origin = (S - 15 * cellPx) / 2;
  const cellRect = (gx: number, gy: number, w = 1, h = 1): [number, number, number, number] => [
    origin + gx * cellPx,
    origin + gy * cellPx,
    w * cellPx,
    h * cellPx,
  ];

  const groove = (p: Path2D, spread = 14) => {
    grooves.push(p);
    ctx.strokeStyle = 'rgba(30,18,10,0.55)';
    ctx.lineWidth = 2.2 * k;
    ctx.stroke(p);
    hctx.strokeStyle = '#000';
    hctx.lineWidth = 3 * k;
    hctx.stroke(p);
    softStroke(actx, p, '#000000', 2 * k, spread * k, 0.22);
  };

  let seed = 100;
  const inlay = (x: number, y: number, w: number, h: number, stain: string | null, vertical = false) => {
    woodFill(x, y, w, h, 'maple', stain, vertical, seed++);
    const p = new Path2D();
    p.rect(x, y, w, h);
    groove(p);
  };

  // Bases (zones 6x6 teintées avec un carré intérieur en érable).
  for (const col of COLORS) {
    const [bx, by] = BASE_CORNER[col];
    const [x, y, w, h] = cellRect(bx, by, 6, 6);
    inlay(x + 3 * k, y + 3 * k, w - 6 * k, h - 6 * k, stainColor(col, 0.78));
    const [ix, iy, iw, ih] = cellRect(bx + 0.75, by + 0.75, 4.5, 4.5);
    inlay(ix, iy, iw, ih, null);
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
      g.addColorStop(0, hexA(mix(MAPLE.base, PIGMENTS[col], 0.5), 0.55));
      g.addColorStop(0.85, hexA(mix(MAPLE.dark, PIGMENTS[col], 0.75), 0.75));
      g.addColorStop(1, 'rgba(90,60,35,0.6)');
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
      const wp = new Path2D();
      wp.arc(cx, cy, r, 0, Math.PI * 2);
      grooves.push(wp);
    }
  }

  // Circuit.
  const startCells = new Map<string, Color>();
  for (const col of COLORS) startCells.set(TRACK_CELLS[START_INDEX[col]].join(','), col);
  TRACK_CELLS.forEach(([gx, gy], idx) => {
    const [x, y, w, h] = cellRect(gx, gy);
    const start = startCells.get(`${gx},${gy}`);
    const vertical = gx >= 6 && gx <= 8;
    inlay(x + 1.5 * k, y + 1.5 * k, w - 3 * k, h - 3 * k, start ? stainColor(start, 0.75) : null, vertical);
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
      grooves.push(sp);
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
      inlay(x + 1.5 * k, y + 1.5 * k, w - 3 * k, h - 3 * k, stainColor(col, 0.75), gx === 7);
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
    woodFill(cx0, cy0, cw, cw, 'maple', stainColor(col, 0.8), col === 'green' || col === 'blue', seed++, p);
    groove(p, 12);
  }

  // Poussière prise dans les rainures.
  if (scans) {
    const dust = ctx.createPattern(dustCanvas(scans.imperfections), 'repeat')!;
    dust.setTransform(new DOMMatrix().scaleSelf((25 * pxPerCm) / 512));
    ctx.save();
    ctx.globalAlpha = 0.6;
    ctx.strokeStyle = dust;
    ctx.lineWidth = 6 * k;
    for (const p of grooves) ctx.stroke(p);
    ctx.restore();
  }

  // Vernis : traces de doigts, rayures, traînées (rugosité du vernis).
  if (L.cc && scans) {
    const det = clearcoatDetail(scans.imperfections, { base: 0.06, fp: 0.32, sc: 0.5, du: 0.12 });
    const pat = L.cc.ctx.createPattern(det, 'repeat')!;
    pat.setTransform(new DOMMatrix().scaleSelf((36 * pxPerCm) / det.width));
    L.cc.ctx.fillStyle = pat;
    L.cc.ctx.fillRect(0, 0, S, S);
  }

  // Usure des bords : vernis éclairci et plus rugueux.
  const border = origin;
  for (let i = 0; i < 260; i++) {
    const side = Math.floor(rng() * 4);
    const t = rng() * S;
    const d = Math.pow(rng(), 2.5) * border * 0.9;
    const [x, y] = side === 0 ? [t, d] : side === 1 ? [S - d, t] : side === 2 ? [t, S - d] : [d, t];
    const len = (4 + rng() * 26) * k;
    const ang = rng() * Math.PI;
    const path = new Path2D(`M${x},${y}L${x + Math.cos(ang) * len},${y + Math.sin(ang) * len}`);
    const lw = (0.6 + rng() * 1.5) * k;
    ctx.strokeStyle = `rgba(200,160,120,${0.03 + rng() * 0.08})`;
    ctx.lineWidth = lw;
    ctx.stroke(path);
    rctx.strokeStyle = `rgba(0,${160 + rng() * 60},0,0.6)`;
    rctx.lineWidth = lw * 2;
    rctx.stroke(path);
    if (L.cc) {
      L.cc.ctx.strokeStyle = `rgba(0,${120 + rng() * 80},0,0.7)`;
      L.cc.ctx.lineWidth = lw * 2;
      L.cc.ctx.stroke(path);
    }
  }
  // Éclats du vernis et du bois sur l'arête extérieure : rares, petits, déchiquetés, jamais réguliers.
  for (let i = 0; i < 9; i++) {
    const side = Math.floor(rng() * 4);
    const t = 0.06 * S + rng() * 0.88 * S;
    const d = (1.5 + rng() * 5) * k; // légèrement en retrait : l'éclat entame le bord sans être coupé net
    const [x, y] = side === 0 ? [t, d] : side === 1 ? [S - d, t] : side === 2 ? [t, S - d] : [d, t];
    const r = (0.08 + rng() * 0.18) * pxPerCm;
    const along = 1.2 + rng() * 1.6; // allongé le long de l'arête
    const rot = (rng() - 0.5) * 0.6;
    const chip = new Path2D();
    const n = 13;
    for (let j = 0; j < n; j++) {
      const a = (j / n) * Math.PI * 2;
      const rr = r * (0.35 + rng() * 0.8);
      let ex = Math.cos(a) * rr * (side % 2 ? 0.7 : along);
      let ey = Math.sin(a) * rr * (side % 2 ? along : 0.7);
      [ex, ey] = [ex * Math.cos(rot) - ey * Math.sin(rot), ex * Math.sin(rot) + ey * Math.cos(rot)];
      if (j) chip.lineTo(x + ex, y + ey);
      else chip.moveTo(x + ex, y + ey);
    }
    chip.closePath();
    ctx.fillStyle = `rgba(${150 + rng() * 25},${108 + rng() * 20},${72 + rng() * 15},${0.45 + rng() * 0.3})`; // bois nu
    ctx.fill(chip);
    ctx.strokeStyle = 'rgba(40,24,12,0.35)';
    ctx.lineWidth = 0.6 * k;
    ctx.stroke(chip);
    hctx.fillStyle = '#6a6a6a';
    hctx.fill(chip);
    rctx.fillStyle = 'rgb(0,230,0)';
    rctx.fill(chip);
    if (L.cc) {
      L.cc.ctx.fillStyle = 'rgb(0,250,0)';
      L.cc.ctx.fill(chip);
    }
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
  for (let r = 0; r < 4; r++) {
    actx.save();
    actx.translate(S / 2, S / 2);
    actx.rotate((r * Math.PI) / 2);
    actx.translate(-S / 2, -S / 2);
    const ao = actx.createLinearGradient(0, 0, 10 * k, 0);
    ao.addColorStop(0, 'rgba(0,0,0,0.25)');
    ao.addColorStop(1, 'rgba(0,0,0,0)');
    actx.fillStyle = ao;
    actx.fillRect(0, 0, 10 * k, S);
    actx.restore();
  }

  const map = toTexture(L.col.c, true);
  map.anisotropy = 8;
  const normalMap = normalSize > 0 ? toTexture(heightToNormal(L.h.c, 6 * (normalSize / 2048) + 2, normalSize, L.nb?.c), false) : null;
  return {
    map,
    normalMap,
    aoMap: toTexture(L.ao.c, false),
    roughnessMap: toTexture(L.r.c, false),
    clearcoatRoughnessMap: L.cc ? toTexture(L.cc.c, false) : null,
  };
}

/** Multiplie une couleur par une teinte (version hexadécimale de la lasure). */
function mixMul(a: string, b: string) {
  const x = parseInt(a.slice(1), 16);
  const y = parseInt(b.slice(1), 16);
  const ch = (s: number) => Math.round((((x >> s) & 255) * ((y >> s) & 255)) / 255);
  return '#' + ((1 << 24) | (ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).slice(1);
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
export function makeDiceMaps(
  face: number,
  imperf: HTMLImageElement | null = null,
): { map: THREE.Texture; normalMap: THREE.Texture; roughnessMap: THREE.Texture; clearcoatRoughnessMap: THREE.Texture | null } {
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
    // Crasse accumulée le long des arêtes de chaque face (le dé a servi).
    const edge = ctx.createRadialGradient(ox + face / 2, oy + face / 2, face * 0.42, ox + face / 2, oy + face / 2, face * 0.75);
    edge.addColorStop(0, 'rgba(120,100,70,0)');
    edge.addColorStop(1, 'rgba(120,100,70,0.16)');
    ctx.fillStyle = edge;
    ctx.fillRect(ox, oy, face, face);
    const r0 = face * (v === 1 ? 0.12 : 0.085);
    for (const [px0, py0] of pips[v]) {
      // Points percés et peints à la main : jamais parfaitement alignés ni identiques.
      const px = px0 + (rng() - 0.5) * 0.022;
      const py = py0 + (rng() - 0.5) * 0.022;
      const r = r0 * (0.94 + rng() * 0.1);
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
      // Peinture : petit manque ou débord sur certains points.
      if (rng() < 0.35) {
        const a = rng() * Math.PI * 2;
        ctx.fillStyle = rng() < 0.5 ? 'rgba(239,230,210,0.85)' : v === 1 ? 'rgba(110,30,22,0.7)' : 'rgba(40,30,24,0.7)';
        ctx.beginPath();
        ctx.arc(x + Math.cos(a) * r * 0.8, y + Math.sin(a) * r * 0.8, r * (0.12 + rng() * 0.12), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  return {
    map: toTexture(c, true),
    normalMap: toTexture(heightToNormal(hc, 5), false),
    roughnessMap: toTexture(rc, false),
    clearcoatRoughnessMap: imperf ? toTexture(clearcoatDetail(imperf, { base: 0.05, fp: 0.35, sc: 0.25, du: 0.05 }, 512), false) : null,
  };
}

/** Vernis des pions : traces de doigts et micro-rayures (rugosité du vernis). */
export function makePawnClearcoat(imperf: HTMLImageElement): THREE.Texture {
  return toTexture(clearcoatDetail(imperf, { base: 0.07, fp: 0.4, sc: 0.3, du: 0.05 }, 512), false);
}

/** Auréole laissée par un verre sur la table (décalque assombrissant). */
export function makeRingStain(): THREE.Texture {
  const n = 256;
  const [c, ctx] = makeCanvas(n);
  // Masque lu par three.js dans le canal vert : fond noir opaque, sinon tout pixel
  // un tant soit peu visible compterait comme opaque (couleurs non prémultipliées).
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, n, n);
  const rng = mulberry32(31);
  const m = n / 2;
  // Anneau irrégulier : bord plus marqué (le liquide sèche sur le pourtour), intérieur léger.
  for (let i = 0; i < 260; i++) {
    const a = (i / 260) * Math.PI * 2;
    const r = n * 0.38 * (1 + Math.sin(a * 3 + 1) * 0.015 + (rng() - 0.5) * 0.02);
    ctx.fillStyle = `rgba(255,255,255,${0.25 + rng() * 0.35})`;
    ctx.beginPath();
    ctx.arc(m + Math.cos(a) * r, m + Math.sin(a) * r, n * (0.008 + rng() * 0.01), 0, Math.PI * 2);
    ctx.fill();
  }
  const g = ctx.createRadialGradient(m, m, n * 0.05, m, m, n * 0.38);
  g.addColorStop(0, 'rgba(255,255,255,0.02)');
  g.addColorStop(0.85, 'rgba(255,255,255,0.08)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, n, n);
  return toTexture(c, false);
}

/** Décalque flou d'ombre de contact. */
export function makeContactShadow(): THREE.Texture {
  const [c, ctx] = makeCanvas(128);
  // Masque lu par three.js dans le canal vert : fond noir opaque, sinon tout pixel
  // un tant soit peu visible compterait comme opaque (couleurs non prémultipliées).
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, 128, 128);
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
  // Masque lu par three.js dans le canal vert : fond noir opaque, sinon tout pixel
  // un tant soit peu visible compterait comme opaque (couleurs non prémultipliées).
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, 128, 128);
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
