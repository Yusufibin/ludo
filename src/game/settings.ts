import type { AmbianceId } from '../render/ambiance';
import { ALL_EFFECTS, type EffectToggles, type Tier } from '../render/quality';
import { storage } from '../platform/device';

export interface Settings {
  quality: 'auto' | Tier;
  detectedTier: Tier | null;
  batterySaver: 'off' | 'on' | 'auto';
  cinematic: boolean;
  autoPlaySingle: boolean;
  quickThrow: boolean;
  colorblind: boolean;
  resinPawns: boolean;
  haptics: boolean;
  volume: number;
  ambienceVolume: number;
  muted: boolean;
  ambiance: AmbianceId;
  flatMode: boolean;
  playerName: string;
  /** Effets du palier haut : chacun peut être coupé. */
  effects: EffectToggles;
}

export const DEFAULT_SETTINGS: Settings = {
  quality: 'auto',
  detectedTier: null,
  batterySaver: 'auto',
  cinematic: true,
  autoPlaySingle: true,
  quickThrow: true,
  colorblind: false,
  resinPawns: false,
  haptics: true,
  volume: 0.9,
  ambienceVolume: 0.35,
  muted: false,
  ambiance: 'salon',
  flatMode: false,
  playerName: 'Moi',
  effects: { ...ALL_EFFECTS },
};

export function loadSettings(): Settings {
  const saved = storage.get<Partial<Settings>>('settings', {});
  return { ...DEFAULT_SETTINGS, ...saved, effects: { ...ALL_EFFECTS, ...saved.effects } };
}

export function saveSettings(s: Settings) {
  storage.set('settings', s);
}
