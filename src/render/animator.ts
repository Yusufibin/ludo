/** Petit moteur d'interpolations, piloté par la boucle de rendu (rendu à la demande). */
export type Ease = (t: number) => number;
export const ease = {
  linear: (t: number) => t,
  inOut: (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
  out: (t: number) => 1 - Math.pow(1 - t, 3),
  in: (t: number) => t * t * t,
  outBack: (t: number) => {
    const c1 = 1.4;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  },
};

interface Tween {
  elapsed: number;
  duration: number;
  update: (t: number) => void;
  ease: Ease;
  resolve: () => void;
  unscaled: boolean;
}

export class Animator {
  private tweens = new Set<Tween>();
  private tickers = new Set<(dt: number) => boolean>();
  /** Facteur de vitesse (ralenti de la capture, accélération quand on passe). */
  timeScale = 1;
  onWake: () => void = () => {};
  private _paused = false;

  /** En pause, plus rien n'avance et la boucle de rendu s'arrête. */
  get paused() {
    return this._paused;
  }
  set paused(p: boolean) {
    this._paused = p;
    if (!p) this.onWake();
  }

  get active() {
    return !this._paused && (this.tweens.size > 0 || this.tickers.size > 0);
  }

  tween(duration: number, update: (t: number) => void, e: Ease = ease.inOut, unscaled = false): Promise<void> {
    return new Promise((resolve) => {
      if (duration <= 0) {
        update(1);
        resolve();
        return;
      }
      this.tweens.add({ elapsed: 0, duration, update, ease: e, resolve, unscaled });
      this.onWake();
    });
  }

  wait(seconds: number): Promise<void> {
    return this.tween(seconds, () => {});
  }

  /** Tâche appelée à chaque image tant qu'elle renvoie true. */
  ticker(fn: (dt: number) => boolean) {
    this.tickers.add(fn);
    this.onWake();
  }

  /** Termine immédiatement toutes les interpolations en cours. */
  finishAll() {
    for (const t of [...this.tweens]) {
      t.update(t.ease(1));
      this.tweens.delete(t);
      t.resolve();
    }
  }

  step(dtReal: number) {
    if (this._paused) return;
    const dtScaled = dtReal * this.timeScale;
    for (const t of [...this.tweens]) {
      t.elapsed += t.unscaled ? dtReal : dtScaled;
      const k = Math.min(1, t.elapsed / t.duration);
      t.update(t.ease(k));
      if (k >= 1) {
        this.tweens.delete(t);
        t.resolve();
      }
    }
    for (const f of [...this.tickers]) if (!f(dtScaled)) this.tickers.delete(f);
  }
}
