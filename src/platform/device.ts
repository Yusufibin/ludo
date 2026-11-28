/** Intégrations plateforme : retour haptique, écran allumé, batterie, sauvegarde locale. */

export const haptics = {
  enabled: true,
  get supported() {
    return typeof navigator !== 'undefined' && 'vibrate' in navigator;
  },
  /** Safari iOS ne prend pas en charge l'API Vibration : sans effet, le son compense. */
  pulse(pattern: number | number[]) {
    if (!this.enabled || !this.supported) return;
    try {
      navigator.vibrate(pattern);
    } catch {
      /* ignoré */
    }
  },
  throw() {
    this.pulse(12);
  },
  impact(strength: number) {
    this.pulse(Math.round(4 + strength * 14));
  },
  capture() {
    this.pulse([30, 40, 60]);
  },
};

let lock: WakeLockSentinel | null = null;
let wanted = false;

export async function keepScreenOn(on: boolean) {
  wanted = on;
  if (!('wakeLock' in navigator)) return;
  try {
    if (on && !lock) {
      lock = await navigator.wakeLock.request('screen');
      lock.addEventListener('release', () => (lock = null));
    } else if (!on && lock) {
      await lock.release();
      lock = null;
    }
  } catch {
    /* refusé (économie d'énergie, onglet caché) */
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && wanted) void keepScreenOn(true);
  });
}

/** Renvoie true si la batterie est faible et non branchée (pour le mode économie automatique). */
export async function lowBattery(): Promise<boolean> {
  const nav = navigator as Navigator & { getBattery?: () => Promise<{ level: number; charging: boolean }> };
  if (!nav.getBattery) return false;
  try {
    const b = await nav.getBattery();
    return !b.charging && b.level < 0.2;
  } catch {
    return false;
  }
}

export const storage = {
  get<T>(key: string, fallback: T): T {
    try {
      const v = localStorage.getItem('ludo3d.' + key);
      return v ? (JSON.parse(v) as T) : fallback;
    } catch {
      return fallback;
    }
  },
  set(key: string, value: unknown) {
    try {
      localStorage.setItem('ludo3d.' + key, JSON.stringify(value));
    } catch {
      /* stockage plein ou interdit */
    }
  },
  raw(key: string): string | null {
    try {
      return localStorage.getItem('ludo3d.' + key);
    } catch {
      return null;
    }
  },
  setRaw(key: string, v: string) {
    try {
      localStorage.setItem('ludo3d.' + key, v);
    } catch {
      /* ignoré */
    }
  },
  remove(key: string) {
    try {
      localStorage.removeItem('ludo3d.' + key);
    } catch {
      /* ignoré */
    }
  },
};
