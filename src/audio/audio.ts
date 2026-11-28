/**
 * Son : Web Audio, activé au premier toucher.
 * Les échantillons (dé sur bois/feutre à plusieurs vitesses, pion posé, glissé, capture)
 * sont synthétisés une fois au démarrage par modélisation physique simple (bruit filtré +
 * modes résonants du bois). Des enregistrements réels peuvent les remplacer :
 * déposer des fichiers dans public/audio/<nom>.ogg (voir SAMPLE_NAMES).
 * Le volume et l'échantillon dépendent de la vitesse réelle d'impact fournie par la physique,
 * avec de petites variations de hauteur pour éviter la répétition.
 */
import type { Impact } from '../physics/dice';
import type { AmbianceId } from '../render/ambiance';

export const SAMPLE_NAMES = [
  'dice-wood-soft', 'dice-wood-mid', 'dice-wood-hard',
  'dice-felt-soft', 'dice-felt-mid', 'dice-felt-hard',
  'pawn-tap', 'pawn-land', 'pawn-slide', 'capture', 'finish', 'shake',
] as const;
type SampleName = (typeof SAMPLE_NAMES)[number];

/** Format des enregistrements : Ogg Vorbis si le navigateur le lit, sinon AAC. */
export function recordedExtension(canPlay = (t: string) => document.createElement('audio').canPlayType(t)): '.ogg' | '.m4a' {
  return canPlay('audio/ogg; codecs="vorbis"') ? '.ogg' : '.m4a';
}

function rand(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

/** Impact de bois : modes résonants amortis + transitoire de bruit. */
function woodHit(ctx: BaseAudioContext, opts: { modes: [number, number, number][]; noise: number; noiseDecay: number; dur: number; lowpass: number; seed: number }) {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * opts.dur);
  const buf = ctx.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  const r = rand(opts.seed);
  let lp = 0;
  const a = Math.exp((-2 * Math.PI * opts.lowpass) / sr);
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    let v = 0;
    for (const [f, amp, decay] of opts.modes) v += Math.sin(2 * Math.PI * f * t) * amp * Math.exp(-t * decay);
    const n = (r() * 2 - 1) * opts.noise * Math.exp(-t * opts.noiseDecay);
    lp = lp * a + n * (1 - a);
    d[i] = v + lp;
  }
  // Normalisation.
  let peak = 0;
  for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(d[i]));
  for (let i = 0; i < len; i++) d[i] /= peak || 1;
  return buf;
}

function synthSamples(ctx: BaseAudioContext): Record<SampleName, AudioBuffer> {
  const dice = (felt: boolean, hard: number, seed: number) =>
    woodHit(ctx, {
      modes: felt
        ? [[420 + hard * 80, 0.5, 90], [1150, 0.15, 140]]
        : [[1850 + hard * 300, 0.6, 55], [3100 + hard * 400, 0.35, 70], [5200, 0.2, 110], [780, 0.25, 60]],
      noise: felt ? 0.8 : 1.4,
      noiseDecay: felt ? 160 : 260,
      dur: felt ? 0.09 : 0.16,
      lowpass: felt ? 1800 : 9000,
      seed,
    });
  const slide = (() => {
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * 0.35);
    const buf = ctx.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    const r = rand(77);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const env = Math.sin(Math.PI * Math.min(1, t / 0.35)) * 0.6;
      lp = lp * 0.85 + (r() * 2 - 1) * 0.15;
      d[i] = lp * env * (0.7 + 0.3 * Math.sin(t * 90));
    }
    return buf;
  })();
  const capture = woodHit(ctx, {
    modes: [[220, 0.8, 18], [540, 0.5, 30], [1320, 0.3, 45], [95, 0.6, 12]],
    noise: 1.2,
    noiseDecay: 40,
    dur: 0.5,
    lowpass: 5000,
    seed: 13,
  });
  const finish = (() => {
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * 0.9);
    const buf = ctx.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    // Petit carillon de bois (marimba).
    const notes = [523.25, 659.25, 783.99];
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      let v = 0;
      notes.forEach((f, k) => {
        const tt = t - k * 0.11;
        if (tt > 0) v += (Math.sin(2 * Math.PI * f * tt) + 0.3 * Math.sin(2 * Math.PI * f * 4 * tt) * Math.exp(-tt * 30)) * Math.exp(-tt * 6);
      });
      d[i] = v * 0.3;
    }
    return buf;
  })();
  const shake = woodHit(ctx, { modes: [[2400, 0.3, 80], [3600, 0.2, 90]], noise: 1, noiseDecay: 120, dur: 0.08, lowpass: 7000, seed: 3 });
  return {
    'dice-wood-soft': dice(false, 0, 1),
    'dice-wood-mid': dice(false, 0.5, 2),
    'dice-wood-hard': dice(false, 1, 3),
    'dice-felt-soft': dice(true, 0, 4),
    'dice-felt-mid': dice(true, 0.5, 5),
    'dice-felt-hard': dice(true, 1, 6),
    'pawn-tap': woodHit(ctx, { modes: [[900, 0.6, 70], [2100, 0.3, 90]], noise: 0.6, noiseDecay: 300, dur: 0.1, lowpass: 6000, seed: 8 }),
    'pawn-land': woodHit(ctx, { modes: [[310, 0.7, 35], [760, 0.45, 50], [1700, 0.25, 70]], noise: 0.8, noiseDecay: 200, dur: 0.22, lowpass: 4000, seed: 9 }),
    'pawn-slide': slide,
    capture,
    finish,
    shake,
  };
}

export class AudioEngine {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfx!: GainNode;
  private amb!: GainNode;
  private samples: Record<string, AudioBuffer> = {};
  private ambNodes: AudioNode[] = [];
  private ambTimer = 0;
  private currentAmb: AmbianceId | null = null;
  volume = 0.9;
  ambienceVolume = 0.35;
  muted = false;

  /** À appeler dans un gestionnaire de toucher (exigence des navigateurs mobiles). */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC({ latencyHint: 'interactive' });
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : this.volume;
    this.master.connect(this.ctx.destination);
    this.sfx = this.ctx.createGain();
    this.sfx.connect(this.master);
    this.amb = this.ctx.createGain();
    this.amb.gain.value = this.ambienceVolume;
    this.amb.connect(this.master);
    this.samples = synthSamples(this.ctx);
    void this.loadRecorded();
    if (this.currentAmb) this.setAmbience(this.currentAmb, true);
  }

  /**
   * Remplace les sons synthétisés par de vrais enregistrements s'ils sont fournis
   * (scripts/assets/build_audio.py). Ogg Vorbis par défaut, AAC (.m4a) pour les navigateurs
   * qui ne décodent pas l'Ogg (Safari ancien). Un son qui échoue garde sa version synthétisée.
   */
  private async loadRecorded() {
    let names: string[];
    try {
      const res = await fetch(import.meta.env.BASE_URL + 'audio/manifest.json');
      if (!res.ok) return;
      names = await res.json();
    } catch {
      return; // pas d'enregistrements : on garde la synthèse
    }
    const ext = recordedExtension();
    await Promise.allSettled(
      names.map(async (n) => {
        const r = await fetch(import.meta.env.BASE_URL + 'audio/' + n + ext);
        if (r.ok && this.ctx) this.samples[n] = await this.ctx.decodeAudioData(await r.arrayBuffer());
      }),
    );
  }

  setVolume(v: number) {
    this.volume = v;
    if (this.master) this.master.gain.value = this.muted ? 0 : v;
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : this.volume;
  }

  play(name: SampleName, gain = 1, rate = 1, pan = 0) {
    if (!this.ctx || !this.samples[name]) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.samples[name];
    src.playbackRate.value = rate * (0.94 + Math.random() * 0.12);
    const g = this.ctx.createGain();
    g.gain.value = gain;
    let node: AudioNode = g;
    if (pan && this.ctx.createStereoPanner) {
      const p = this.ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan));
      g.connect(p);
      node = p;
    }
    src.connect(g);
    node.connect(this.sfx);
    src.start();
  }

  diceImpact(im: Impact, panX = 0) {
    const sp = im.speed;
    const surf = im.surface === 'felt' ? 'felt' : 'wood';
    const layer = sp < 25 ? 'soft' : sp < 70 ? 'mid' : 'hard';
    const gain = Math.min(1, 0.12 + sp / 120);
    if (im.surface === 'pawn') this.play('pawn-tap', gain, 1.1, panX);
    else this.play(`dice-${surf}-${layer}` as SampleName, gain, 1, panX);
  }

  // ------------------------------------------------------------ ambiances

  setAmbience(id: AmbianceId, force = false) {
    if (this.currentAmb === id && !force) return;
    this.currentAmb = id;
    if (!this.ctx) return;
    for (const n of this.ambNodes) {
      try {
        (n as AudioScheduledSourceNode).stop?.();
      } catch {
        /* déjà arrêté */
      }
      n.disconnect();
    }
    this.ambNodes = [];
    clearInterval(this.ambTimer);
    const ctx = this.ctx;
    // Fond : bruit brun filtré (pièce, vent, brouhaha).
    const len = ctx.sampleRate * 4;
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let last = 0;
      for (let i = 0; i < len; i++) {
        last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
        d[i] = last * 3.5;
      }
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const filt = ctx.createBiquadFilter();
    filt.type = id === 'cafe' ? 'bandpass' : 'lowpass';
    filt.frequency.value = id === 'cafe' ? 550 : id === 'terrasse' ? 900 : 300;
    filt.Q.value = id === 'cafe' ? 0.7 : 0.5;
    const g = ctx.createGain();
    g.gain.value = id === 'cafe' ? 0.5 : id === 'terrasse' ? 0.25 : 0.12;
    src.connect(filt).connect(g).connect(this.amb);
    src.start();
    this.ambNodes.push(src, filt, g);
    // Brouhaha du café : modulation lente façon conversations.
    if (id === 'cafe') {
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.27;
      const lg = ctx.createGain();
      lg.gain.value = 180;
      lfo.connect(lg).connect(filt.frequency);
      lfo.start();
      this.ambNodes.push(lfo, lg);
    }
    // Évènements ponctuels : oiseaux (terrasse), tasses (café), horloge (salon).
    this.ambTimer = window.setInterval(() => {
      if (!this.ctx || this.ctx.state !== 'running') return;
      const r = Math.random();
      if (id === 'terrasse' && r < 0.35) this.bird();
      if (id === 'cafe' && r < 0.15) this.clink();
      if (id === 'salon' && r < 0.04) this.creak();
    }, 900);
  }

  private bird() {
    const ctx = this.ctx!;
    const t0 = ctx.currentTime;
    const n = 2 + Math.floor(Math.random() * 4);
    const base = 2600 + Math.random() * 1800;
    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.random() * 2 - 1;
    pan.connect(this.amb);
    for (let i = 0; i < n; i++) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      const t = t0 + i * (0.09 + Math.random() * 0.05);
      o.frequency.setValueAtTime(base, t);
      o.frequency.exponentialRampToValueAtTime(base * (1.2 + Math.random() * 0.4), t + 0.05);
      o.frequency.exponentialRampToValueAtTime(base * 0.9, t + 0.08);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.05, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
      o.connect(g).connect(pan);
      o.start(t);
      o.stop(t + 0.1);
    }
  }

  private clink() {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.random() * 1.6 - 0.8;
    pan.connect(this.amb);
    for (const f of [3150, 4720, 6900]) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f * (0.95 + Math.random() * 0.1);
      g.gain.setValueAtTime(0.025, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
      o.connect(g).connect(pan);
      o.start(t);
      o.stop(t + 0.6);
    }
  }

  private creak() {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 700;
    f.Q.value = 6;
    const g = ctx.createGain();
    o.frequency.setValueAtTime(70, t);
    o.frequency.linearRampToValueAtTime(95, t + 0.4);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.015, t + 0.1);
    g.gain.linearRampToValueAtTime(0.0001, t + 0.45);
    o.connect(f).connect(g).connect(this.amb);
    o.start(t);
    o.stop(t + 0.5);
  }

  suspend() {
    void this.ctx?.suspend();
  }
  resume() {
    void this.ctx?.resume();
  }
}
