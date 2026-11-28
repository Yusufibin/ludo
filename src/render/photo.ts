/**
 * Images fixes par lancer de rayons (three-gpu-pathtracer) : photo de fin de partie et fond du menu.
 * Rendu sur un canevas à part (le jeu n'est pas touché), échantillon par échantillon en laissant
 * respirer l'interface ; la bibliothèque n'est chargée qu'à la première photo.
 */
import * as THREE from 'three';
import type { Stage } from './stage';

export interface PhotoOptions {
  width: number;
  height: number;
  /** Échantillons par pixel visés (le bruit baisse comme 1/√n). */
  samples: number;
  /**
   * Budget de temps (ms) : on s'arrête là si au moins `minSamples` sont faits. Les cartes graphiques
   * des téléphones vont de 1 à 50 en vitesse : le temps borne la durée, pas la qualité visée.
   */
  budgetMs?: number;
  minSamples?: number;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

/** Le lancer de rayons exige WebGL2 et des cibles de rendu flottantes. */
export function photoSupported(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    const ok = !!gl && !!gl.getExtension('EXT_color_buffer_float');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return ok;
  } catch {
    return false;
  }
}

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

export async function renderPhoto(stage: Stage, o: PhotoOptions): Promise<Blob> {
  const built = stage.buildPhotoScene(o.width / o.height);
  if (!built) throw new Error('Environnement photographié pas encore chargé');
  const { WebGLPathTracer } = await import('three-gpu-pathtracer');
  const canvas = document.createElement('canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(1);
  renderer.setSize(o.width, o.height, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = stage.renderer.toneMapping;
  renderer.toneMappingExposure = stage.renderer.toneMappingExposure;
  const pt = new WebGLPathTracer(renderer);
  try {
    pt.renderDelay = 0;
    pt.minSamples = 1;
    pt.fadeDuration = 0;
    pt.rasterizeScene = false;
    pt.bounces = 5;
    pt.filterGlossyFactor = 0.5; // atténue les lucioles sur le vernis
    pt.tiles.set(2, 2); // une tuile par image : l'interface reste fluide
    pt.setScene(built.scene, built.camera); // BVH construit sur le fil principal (environ 60 000 triangles)
    const t0 = performance.now();
    const budget = o.budgetMs ?? Infinity;
    const min = Math.min(o.minSamples ?? 1, o.samples);
    while (pt.samples < o.samples) {
      if (o.signal?.aborted) throw new DOMException('Photo annulée', 'AbortError');
      const elapsed = performance.now() - t0;
      if (elapsed > budget && pt.samples >= min) break;
      pt.renderSample();
      o.onProgress?.(Math.min(1, Math.max(pt.samples / o.samples, elapsed / budget)));
      await nextFrame();
    }
    return await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Encodage impossible'))), 'image/jpeg', 0.92));
  } finally {
    pt.dispose();
    built.scene.traverse((x) => {
      const m = (x as THREE.Mesh).material as THREE.Material | undefined;
      // Seules les matières recopiées (teinte des pions) appartiennent à la photo.
      if (m && (m as THREE.MeshPhysicalMaterial).userData.photoCopy) m.dispose();
    });
    renderer.dispose();
    renderer.forceContextLoss();
  }
}

/** Fond du menu : une photo par ambiance, taille d'écran et disposition des pions, gardée en cache. */
const MENU_CACHE = 'ludo-photos-v1';

function menuKey(stage: Stage) {
  const w = Math.round(stage.canvas.clientWidth);
  const h = Math.round(stage.canvas.clientHeight);
  return { w, h, key: `/photo-menu/${stage.ambiance}/${w}x${h}/${stage.layoutSignature()}` };
}

const openCache = () => ('caches' in window ? caches.open(MENU_CACHE).catch(() => null) : Promise.resolve(null));

/** Photo du menu déjà calculée pour cette vue (lue sans attendre l'environnement photographié). */
export async function cachedMenuPhoto(stage: Stage): Promise<string | null> {
  const hit = await (await openCache())?.match(menuKey(stage).key);
  return hit ? URL.createObjectURL(await hit.blob()) : null;
}

export async function renderMenuPhoto(stage: Stage, signal: AbortSignal): Promise<string> {
  const { w, h, key } = menuKey(stage);
  const cache = await openCache();
  const blob = await renderPhoto(stage, { width: w, height: h, samples: 96, minSamples: 24, budgetMs: 10000, signal });
  if (cache) {
    for (const k of await cache.keys()) await cache.delete(k); // une seule photo de menu gardée
    await cache.put(key, new Response(blob, { headers: { 'content-type': 'image/jpeg' } }));
  }
  return URL.createObjectURL(blob);
}
