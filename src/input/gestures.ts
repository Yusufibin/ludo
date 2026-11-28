/**
 * Gestes tactiles sur le canvas :
 *  - swipe : lancer le dé (la vitesse donne la force, la direction donne la direction)
 *  - tap : jouer un pion
 *  - pincer : zoomer ; deux doigts : tourner autour du plateau
 *  - double tap : recentrer
 */
export interface SwipeInfo {
  dx: number;
  dy: number;
  /** Vitesse en px/ms à la fin du geste. */
  speed: number;
  startX: number;
  startY: number;
}

export interface GestureHandlers {
  swipe(s: SwipeInfo): void;
  tap(x: number, y: number): void;
  doubleTap(x: number, y: number): void;
  pinchRotate(scale: number, angle: number): void;
  /** Le doigt bouge en cours de geste (pour secouer le dé). */
  drag?(dx: number, dy: number): void;
  dragStart?(x: number, y: number): boolean;
  dragEnd?(): void;
}

interface Pt {
  id: number;
  x: number;
  y: number;
  sx: number;
  sy: number;
  t0: number;
  hist: { x: number; y: number; t: number }[];
}

export class Gestures {
  private pts = new Map<number, Pt>();
  private lastTap = { t: 0, x: 0, y: 0 };
  private multi = false;
  private prevDist = 0;
  private prevAngle = 0;
  private dragging = false;
  enabled = true;

  constructor(
    private el: HTMLElement,
    private h: GestureHandlers,
  ) {
    el.addEventListener('pointerdown', this.down, { passive: false });
    el.addEventListener('pointermove', this.move, { passive: false });
    el.addEventListener('pointerup', this.up);
    el.addEventListener('pointercancel', this.cancel);
    el.addEventListener('wheel', this.wheel, { passive: false });
    el.style.touchAction = 'none';
  }

  private down = (e: PointerEvent) => {
    if (!this.enabled) return;
    e.preventDefault();
    this.el.setPointerCapture?.(e.pointerId);
    const now = performance.now();
    this.pts.set(e.pointerId, { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t0: now, hist: [{ x: e.clientX, y: e.clientY, t: now }] });
    if (this.pts.size === 2) {
      this.multi = true;
      if (this.dragging) {
        this.dragging = false;
        this.h.dragEnd?.();
      }
      const [a, b] = [...this.pts.values()];
      this.prevDist = Math.hypot(b.x - a.x, b.y - a.y);
      this.prevAngle = Math.atan2(b.y - a.y, b.x - a.x);
    } else if (this.pts.size === 1) {
      this.multi = false;
      this.dragging = this.h.dragStart?.(e.clientX, e.clientY) ?? false;
    }
  };

  private move = (e: PointerEvent) => {
    const p = this.pts.get(e.pointerId);
    if (!p) return;
    e.preventDefault();
    p.x = e.clientX;
    p.y = e.clientY;
    const now = performance.now();
    p.hist.push({ x: p.x, y: p.y, t: now });
    while (p.hist.length > 2 && now - p.hist[0].t > 90) p.hist.shift();
    if (this.multi && this.pts.size === 2) {
      const [a, b] = [...this.pts.values()];
      const d = Math.hypot(b.x - a.x, b.y - a.y);
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      let da = ang - this.prevAngle;
      da = Math.atan2(Math.sin(da), Math.cos(da));
      if (this.prevDist > 0) this.h.pinchRotate(d / this.prevDist, da);
      this.prevDist = d;
      this.prevAngle = ang;
    } else if (this.dragging) this.h.drag?.(p.x - p.sx, p.y - p.sy);
  };

  private up = (e: PointerEvent) => {
    const p = this.pts.get(e.pointerId);
    if (!p) return;
    this.pts.delete(e.pointerId);
    if (this.multi) {
      if (this.pts.size === 0) this.multi = false;
      return;
    }
    if (this.dragging) {
      this.dragging = false;
      this.h.dragEnd?.();
    }
    const now = performance.now();
    const dx = p.x - p.sx;
    const dy = p.y - p.sy;
    const dist = Math.hypot(dx, dy);
    const first = p.hist[0];
    const dt = Math.max(1, now - first.t);
    const speed = Math.hypot(p.x - first.x, p.y - first.y) / dt;
    if (dist > 28 && now - p.t0 < 900) {
      // Direction : la fin du geste (derniers 90 ms), plus fidèle au lâcher.
      const ddx = p.x - first.x || dx;
      const ddy = p.y - first.y || dy;
      this.h.swipe({ dx: ddx, dy: ddy, speed, startX: p.sx, startY: p.sy });
      return;
    }
    if (dist < 14 && now - p.t0 < 500) {
      if (now - this.lastTap.t < 320 && Math.hypot(p.x - this.lastTap.x, p.y - this.lastTap.y) < 40) {
        this.lastTap.t = 0;
        this.h.doubleTap(p.x, p.y);
        return;
      }
      this.lastTap = { t: now, x: p.x, y: p.y };
      this.h.tap(p.x, p.y);
    }
  };

  private cancel = (e: PointerEvent) => {
    this.pts.delete(e.pointerId);
    if (this.pts.size === 0) this.multi = false;
    if (this.dragging) {
      this.dragging = false;
      this.h.dragEnd?.();
    }
  };

  private wheel = (e: WheelEvent) => {
    e.preventDefault();
    this.h.pinchRotate(Math.exp(-e.deltaY * 0.0015), e.shiftKey ? e.deltaX * 0.003 : 0);
  };
}

/** Force du lancer à partir de la vitesse du geste, plafonnée. */
export function swipePower(speedPxPerMs: number): number {
  return Math.max(0.1, Math.min(1, (speedPxPerMs - 0.2) / 2.2));
}
