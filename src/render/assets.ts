/**
 * Assets scannés (CC0, voir public/assets/CREDITS.md), chargés après le premier écran.
 * Tant qu'ils ne sont pas là (premier lancement lent, hors ligne avant mise en cache),
 * le jeu garde ses textures procédurales : rien ne bloque.
 */
import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { makeCanvas } from './textures';

const BASE = import.meta.env.BASE_URL + 'assets/';
const cache = new Map<string, Promise<unknown>>();

function once<T>(key: string, f: () => Promise<T>): Promise<T> {
  if (!cache.has(key)) {
    const p = f();
    cache.set(key, p);
    p.catch(() => cache.delete(key)); // on pourra réessayer plus tard
  }
  return cache.get(key) as Promise<T>;
}

export function loadImage(name: string): Promise<HTMLImageElement> {
  return once('img:' + name, async () => {
    const img = new Image();
    img.decoding = 'async';
    img.src = BASE + 'tex/' + name + '.webp';
    await img.decode();
    return img;
  });
}

export interface WoodScan {
  col: HTMLImageElement;
  nor: HTMLImageElement;
  /** Normal map dont les vecteurs sont tournés de 90° (pour les incrustations à fil vertical). */
  norRot: HTMLCanvasElement;
  rough: HTMLImageElement;
  /** Largeur physique couverte par la texture (cm). */
  widthCm: number;
}

/** Tourne les vecteurs d'une normal map de +90° (rotation horaire à l'écran) : r' = g, g' = 1 − r. */
function rotateNormals(img: HTMLImageElement): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(img.naturalWidth, img.naturalHeight);
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, c.width, c.height);
  const p = d.data;
  for (let i = 0; i < p.length; i += 4) {
    const r = p[i];
    p[i] = p[i + 1];
    p[i + 1] = 255 - r;
  }
  ctx.putImageData(d, 0, 0);
  return c;
}

async function wood(prefix: string, widthCm: number): Promise<WoodScan> {
  const [col, nor, rough] = await Promise.all([loadImage(prefix + '_col'), loadImage(prefix + '_nor'), loadImage(prefix + '_rough')]);
  return { col, nor, norRot: rotateNormals(nor), rough, widthCm };
}

export interface Scans {
  walnut: WoodScan;
  maple: WoodScan;
  felt: { col: HTMLImageElement; nor: HTMLImageElement };
  /** R = traces de doigts, G = rayures, B = traînées et poussière. */
  imperfections: HTMLImageElement;
}

export function loadScans(): Promise<Scans> {
  return once('scans', async () => {
    const [walnut, maple, feltCol, feltNor, imperfections] = await Promise.all([
      wood('walnut', 70),
      wood('maple', 16), // placage à grain fin : une case de 2,6 cm n'en montre qu'un petit morceau
      loadImage('felt_col'),
      loadImage('felt_nor'),
      loadImage('imperfections'),
    ]);
    return { walnut, maple, felt: { col: feltCol, nor: feltNor }, imperfections };
  });
}

/** Éclairage indirect précalculé dans Blender (table et feutre de la piste). */
export function loadBakedLighting(): Promise<HTMLImageElement> {
  return loadImage('ao_table');
}

export type TableKind = 'linen' | 'wood' | 'darkwood';
const TABLE_FILES: Record<TableKind, { prefix: string; tileCm: number }> = {
  linen: { prefix: 'linen', tileCm: 38 },
  wood: { prefix: 'deck', tileCm: 120 },
  darkwood: { prefix: 'darkwood', tileCm: 90 },
};

export interface TableScan {
  col: HTMLImageElement;
  nor: HTMLImageElement;
  rough: HTMLImageElement;
  tileCm: number;
}

export function loadTable(kind: TableKind): Promise<TableScan> {
  return once('table:' + kind, async () => {
    const f = TABLE_FILES[kind];
    const [col, nor, rough] = await Promise.all([loadImage(f.prefix + '_col'), loadImage(f.prefix + '_nor'), loadImage(f.prefix + '_rough')]);
    return { col, nor, rough, tileCm: f.tileCm };
  });
}

/** Environnement photographié (HDR équirectangulaire, 1K). */
export function loadHDR(id: string): Promise<THREE.DataTexture> {
  return once('hdr:' + id, async () => {
    const loader = new HDRLoader().setDataType(THREE.FloatType);
    const tex = await loader.loadAsync(BASE + 'hdri/' + id + '.hdr');
    tex.mapping = THREE.EquirectangularReflectionMapping;
    return tex;
  });
}

/**
 * Copie en demi-flottants d'un HDR lu en float32, pour la carte graphique : le filtrage linéaire
 * des textures float32 est facultatif (OES_texture_float_linear, absent sur iPhone) alors que celui
 * des demi-flottants est garanti en WebGL2. Moitié moins de mémoire graphique aussi.
 * Le float32 reste côté processeur pour mesurer la source de lumière (dominantLight).
 */
export function halfFloatCopy(hdr: THREE.DataTexture): THREE.DataTexture {
  const { width, height, data } = hdr.image as { width: number; height: number; data: Float32Array };
  const half = new Uint16Array(data.length);
  for (let i = 0; i < data.length; i++) half[i] = THREE.DataUtils.toHalfFloat(Math.min(data[i], 65000));
  const t = new THREE.DataTexture(half, width, height, THREE.RGBAFormat, THREE.HalfFloatType); // HDRLoader : RGBA
  t.colorSpace = hdr.colorSpace;
  t.mapping = hdr.mapping;
  t.flipY = hdr.flipY;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

/** Texture three.js à partir d'une image déjà chargée. */
export function imageTexture(img: TexImageSource, color: boolean, repeat = 1): THREE.Texture {
  const t = new THREE.Texture(img as HTMLImageElement);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.needsUpdate = true;
  return t;
}

/**
 * Direction et couleur de la source la plus lumineuse d'un HDR équirectangulaire
 * (soleil, fenêtre, lampe), dans le repère de l'environnement.
 */
export function dominantLight(tex: THREE.DataTexture): { dir: THREE.Vector3; color: THREE.Color; avgLum: number } {
  const { width: W, height: H, data } = tex.image as { width: number; height: number; data: Float32Array };
  const bw = 64;
  const bh = 32;
  const bins = new Float32Array(bw * bh);
  let total = 0;
  let totalArea = 0;
  const rgb = new Float32Array(bw * bh * 3);
  for (let y = 0; y < H; y++) {
    const lat = (0.5 - (y + 0.5) / H) * Math.PI;
    const area = Math.cos(lat);
    const by = Math.min(bh - 1, Math.floor((y / H) * bh));
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const l = (0.2126 * r + 0.7152 * g + 0.0722 * b) * area;
      const k = by * bw + Math.min(bw - 1, Math.floor((x / W) * bw));
      bins[k] += l;
      total += l;
      totalArea += area;
      rgb[k * 3] += r * area;
      rgb[k * 3 + 1] += g * area;
      rgb[k * 3 + 2] += b * area;
    }
  }
  let best = 0;
  for (let k = 1; k < bins.length; k++) if (bins[k] > bins[best]) best = k;
  const bx = best % bw;
  const byy = Math.floor(best / bw);
  // Convention three.js : u = atan2(z, x) / 2π + 0.5 ; v = asin(y) / π + 0.5 (haut de l'image = +y).
  const u = (bx + 0.5) / bw;
  const v = 1 - (byy + 0.5) / bh;
  const phi = (u - 0.5) * 2 * Math.PI;
  const lat = (v - 0.5) * Math.PI;
  const dir = new THREE.Vector3(Math.cos(phi) * Math.cos(lat), Math.sin(lat), Math.sin(phi) * Math.cos(lat));
  const c = new THREE.Color(rgb[best * 3], rgb[best * 3 + 1], rgb[best * 3 + 2]);
  const m = Math.max(c.r, c.g, c.b) || 1;
  c.multiplyScalar(1 / m);
  return { dir, color: c, avgLum: total / Math.max(1e-6, totalArea) };
}
