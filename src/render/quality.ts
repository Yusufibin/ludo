/** Paliers de qualité adaptatifs. */
export type Tier = 'low' | 'medium' | 'high';

/**
 * Ombres : « hard » = une seule comparaison (BasicShadowMap), « pcf » = filtrage PCF à petit rayon,
 * « soft » = ombres variance (VSM) floutées : pénombre large et douce, réservée au palier haut.
 */
export type ShadowKind = 'hard' | 'pcf' | 'soft';

/** Effets du palier haut que l'utilisateur peut couper un par un (Réglages › Graphismes). */
export interface EffectToggles {
  ao: boolean;
  smaa: boolean;
  softShadows: boolean;
}

export const ALL_EFFECTS: EffectToggles = { ao: true, smaa: true, softShadows: true };

export interface QualitySettings {
  tier: Tier;
  pixelRatio: number;
  boardTexture: number;
  normalMaps: number;
  textureSize: number;
  shadowMapSize: number;
  shadows: ShadowKind;
  /** Occlusion ambiante dynamique en espace écran (GTAO). */
  ao: boolean;
  /** Anticrénelage SMAA après le rendu des tons (complète le MSAA, qui opère avant). */
  smaa: boolean;
  contactShadows: boolean;
  vignette: boolean;
  bloom: boolean;
  dof: boolean;
  fps: number;
  transmission: boolean;
}

export const TIERS: Record<Tier, QualitySettings> = {
  low: {
    tier: 'low', pixelRatio: 1, boardTexture: 1024, normalMaps: 0, textureSize: 512, shadowMapSize: 1024,
    shadows: 'hard', ao: false, smaa: false, contactShadows: true, vignette: false, bloom: false, dof: false, fps: 30, transmission: false,
  },
  medium: {
    tier: 'medium', pixelRatio: 1.5, boardTexture: 2048, normalMaps: 1024, textureSize: 1024, shadowMapSize: 2048,
    shadows: 'pcf', ao: false, smaa: false, contactShadows: true, vignette: true, bloom: false, dof: false, fps: 60, transmission: false,
  },
  high: {
    tier: 'high', pixelRatio: 2, boardTexture: 4096, normalMaps: 2048, textureSize: 1024, shadowMapSize: 2048,
    shadows: 'soft', ao: true, smaa: true, contactShadows: true, vignette: true, bloom: true, dof: true, fps: 60, transmission: true,
  },
};

export const TIER_ORDER: Tier[] = ['low', 'medium', 'high'];

/** iPhone et iPad (y compris iPadOS qui se présente comme un Mac tactile). */
export function isIOS(nav: { userAgent: string; platform?: string; maxTouchPoints?: number } | undefined = globalThis.navigator): boolean {
  if (!nav) return false;
  return /iP(hone|od|ad)/.test(nav.userAgent) || (nav.platform === 'MacIntel' && (nav.maxTouchPoints ?? 0) > 1);
}

/**
 * Plafonds propres à l'appareil. Safari ferme l'onglet au-delà de sa limite de mémoire : sur iPhone,
 * la texture du plateau reste à 2048 px (environ 22 Mo avec mipmaps au lieu de 90 Mo en 4096 px),
 * en attendant la mesure de mémoire sur le panel de téléphones.
 */
export function forDevice(q: QualitySettings, ios = isIOS()): QualitySettings {
  return ios ? { ...q, boardTexture: Math.min(q.boardTexture, 2048) } : q;
}

/** Réglages effectifs : le palier fixe le plafond, l'utilisateur peut couper chaque effet. */
export function withEffects(q: QualitySettings, e: EffectToggles): QualitySettings {
  return {
    ...q,
    ao: q.ao && e.ao,
    smaa: q.smaa && e.smaa,
    shadows: q.shadows === 'soft' && !e.softShadows ? 'pcf' : q.shadows,
  };
}

/**
 * Surveille le temps d'image pendant les animations. Si le téléphone chauffe et que
 * le temps d'image dérive, on baisse d'abord la résolution, puis le palier.
 */
export class FrameMonitor {
  private samples: number[] = [];
  private cooldown = 0;
  constructor(
    private budgetMs: () => number,
    private onDegrade: () => void,
  ) {}

  /** Appelé avec l'intervalle entre deux images consécutives (rendu continu seulement). */
  sample(dtMs: number) {
    if (dtMs > 250) return; // pause, onglet en arrière-plan
    this.samples.push(dtMs);
    if (this.samples.length > 90) this.samples.shift();
    if (this.cooldown > 0) {
      this.cooldown--;
      return;
    }
    if (this.samples.length >= 90) {
      const sorted = [...this.samples].sort((a, b) => a - b);
      const median = sorted[45];
      if (median > this.budgetMs() * 1.3) {
        this.onDegrade();
        this.samples = [];
        this.cooldown = 120;
      }
    }
  }
}

/** Choix initial du palier à partir d'un mini-test (intervalle médian en ms au palier haut). */
export function tierFromBenchmark(medianMs: number): Tier {
  if (medianMs <= 18.5) return 'high';
  if (medianMs <= 30) return 'medium';
  return 'low';
}
