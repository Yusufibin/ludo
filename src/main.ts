import './ui/styles.css';
import { Stage } from './render/stage';
import { AudioEngine } from './audio/audio';
import { Game } from './game/game';
import { loadSettings, saveSettings, Settings } from './game/settings';
import { mountUI } from './ui/app';
import { Gestures } from './input/gestures';
import { tierFromBenchmark, Tier } from './render/quality';
import { haptics, lowBattery } from './platform/device';
import { metrics } from './game/metrics';
import { renderPhoto, type PhotoOptions } from './render/photo';

metrics.startSession();
let settings = loadSettings();
const canvas = document.getElementById('scene') as HTMLCanvasElement;
const stage = new Stage(canvas);
const audio = new AudioEngine();

async function effectiveTier(s: Settings): Promise<Tier> {
  const forced = new URLSearchParams(location.search).get('q') as Tier | null;
  if (forced && ['low', 'medium', 'high'].includes(forced)) return forced;
  if (s.batterySaver === 'on' || (s.batterySaver === 'auto' && (await lowBattery()))) return 'low';
  if (s.quality !== 'auto') return s.quality;
  return s.detectedTier ?? 'medium';
}

function applySettings(s: Settings, prev: Settings | null) {
  // Le mode à plat ne s'applique qu'au passe-et-joue : géré par Game.syncFlat().
  stage.setOptions({ cinematic: s.cinematic, colorblind: s.colorblind, resinPawns: s.resinPawns });
  stage.setEffects(s.effects);
  audio.setVolume(s.volume);
  audio.setMuted(s.muted);
  audio.ambienceVolume = s.ambienceVolume;
  haptics.enabled = s.haptics;
  if (prev && prev.ambiance !== s.ambiance) {
    stage.setAmbiance(s.ambiance);
    audio.setAmbience(s.ambiance);
  }
  if (prev && (prev.quality !== s.quality || prev.batterySaver !== s.batterySaver)) {
    void effectiveTier(s).then((t) => t !== stage.quality.tier && stage.applyQuality(t));
  }
}

async function boot() {
  // 1. Plateau léger et premier rendu immédiat.
  const tier = await effectiveTier(settings);
  stage.build(tier, settings.ambiance);
  applySettings(settings, null);
  stage.renderFrame();
  document.body.classList.add('ready');

  const game = new Game(stage, audio, settings);
  // Point d'entrée de test automatisé (?debug).
  if (new URLSearchParams(location.search).has('debug')) Object.assign(window, { ludo: { game, stage, renderPhoto: (o: PhotoOptions) => renderPhoto(stage, o) } });
  mountUI(document.getElementById('ui')!, {
    game,
    settings,
    onSettings: (s) => {
      const prev = settings;
      settings = s;
      game.settings = s;
      applySettings(s, prev);
      game.syncFlat();
    },
  });

  new Gestures(canvas, {
    swipe: (sw) => {
      audio.unlock();
      if (sw.dy < -10 || Math.abs(sw.dx) > 10) game.humanSwipe(sw);
    },
    tap: (x, y) => {
      audio.unlock();
      if (game.humanTap(x, y)) return;
      // Lancer rapide : un simple tap dans le tiers bas de l'écran.
      if (settings.quickThrow && y > window.innerHeight * 0.6) game.quickRoll();
    },
    doubleTap: () => stage.recenter(),
    pinchRotate: (scale, angle) => stage.adjustCamera(scale, -angle),
  });
  window.addEventListener('pointerdown', () => audio.unlock(), { once: false, passive: true });
  audio.setAmbience(settings.ambiance);
  // Application en arrière-plan : on met la partie en pause, et on la relance au retour
  // seulement si c'est nous qui l'avions mise en pause.
  let pausedByVisibility = false;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      audio.suspend();
      if (!game.isPaused) {
        game.setPaused(true);
        pausedByVisibility = true;
      }
    } else {
      if (pausedByVisibility) game.setPaused(false);
      else if (!game.isPaused) audio.resume();
      pausedByVisibility = false;
    }
  });

  stage.onFps = (fps) => metrics.fps(fps);

  // 2. En arrière-plan (la physique WASM est déjà en cours de chargement par Game) : textures HD, mini-test de performance au premier lancement.
  const idle = (fn: () => void) => ('requestIdleCallback' in window ? requestIdleCallback(fn, { timeout: 1500 }) : setTimeout(fn, 300));
  idle(async () => {
    if (!new URLSearchParams(location.search).get('q') && settings.quality === 'auto' && !settings.detectedTier && settings.batterySaver !== 'on') {
      const med = await stage.benchmark(2000);
      settings = { ...settings, detectedTier: tierFromBenchmark(med) };
      saveSettings(settings);
      game.settings = settings;
      const t = await effectiveTier(settings);
      if (t !== stage.quality.tier) stage.applyQuality(t);
    }
    stage.upgradeTextures();
    stage.setAmbiance(settings.ambiance);
    // 3. Assets réels (bois et feutre scannés, imperfections, environnement photographié).
    void stage.loadRealAssets();
  });
}

void boot();

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void import('virtual:pwa-register').then(({ registerSW }) => registerSW({ immediate: true }));
}
