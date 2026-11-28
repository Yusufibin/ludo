/**
 * Scène 3D : met en scène l'état de la partie et ses événements.
 * Rendu à la demande : aucune image n'est calculée quand rien ne bouge.
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { BokehPass } from 'three/examples/jsm/postprocessing/BokehPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { Color, COLORS, GameEvent, GameState, Move, BASE, FINISH } from '../core/types';
import { BOARD_SIZE, BOARD_TOP, DICE_TRAY, gridToBoard, layoutPawns, PAWN_HEIGHT, pawnId } from '../core/layout';
import { gridPosition } from '../core/board';
import type { Impact, ThrowResult } from '../physics/dice';
import { Animator, ease } from './animator';
import { AMBIANCES, AmbianceDef, AmbianceId, buildEnvironment, buildEnvironmentFromHDR, makeLamp } from './ambiance';
import { dominantLight, halfFloatCopy, loadBakedLighting, loadHDR, loadScans, loadTable, Scans } from './assets';
import { mulberry32 } from '../core/rng';
import { ALL_EFFECTS, EffectToggles, forDevice, FrameMonitor, QualitySettings, Tier, TIER_ORDER, TIERS, withEffects } from './quality';
import {
  makeBoard,
  makeDie,
  makeFeltBaseGeometry,
  makeFeltMaterial,
  makePawnGeometry,
  makePawnMaterial,
  makeTable,
  makeTray,
  BoardObjects,
  PAWN_TOP_RADIUS,
  applyTableScan,
  applyTrayScans,
  makeTableStain,
  applyBakedAO,
  makeBakedAO,
} from './objects';
import { makeContactShadow, makeHalo, makeMotif, makePawnClearcoat, PIGMENTS } from './textures';

export interface StageFx {
  pawnHop(): void;
  pawnLand(strength: number): void;
  pawnSlide(): void;
  capture(): void;
  finish(): void;
  diceImpact(im: Impact): void;
  diceShake(): void;
}

export interface StageOptions {
  cinematic: boolean;
  colorblind: boolean;
  resinPawns: boolean;
  flatMode: boolean;
}

interface PawnVis {
  color: Color;
  index: number;
  pos: THREE.Vector3; // repère plateau
  quat: THREE.Quaternion;
  lift: number;
}

const VIGNETTE = {
  uniforms: { tDiffuse: { value: null }, strength: { value: 0.35 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0);} `,
  fragmentShader: `uniform sampler2D tDiffuse; uniform float strength; varying vec2 vUv;
    void main(){ vec4 c = texture2D(tDiffuse, vUv); vec2 d = vUv - 0.5; float v = 1.0 - dot(d, d) * strength * 2.2;
    gl_FragColor = vec4(c.rgb * clamp(v, 0.0, 1.0), c.a); }`,
};

/**
 * Occlusion ambiante en espace écran sans les objets transparents : ombres de contact, halos,
 * pions fantômes et auréole ne doivent pas assombrir le plateau comme s'ils étaient pleins.
 */
class SolidGTAOPass extends GTAOPass {
  private hidden: THREE.Object3D[] = [];
  override render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget, deltaTime: number, maskActive: boolean) {
    this.scene.traverseVisible((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if ((o as THREE.Mesh).isMesh && m && !Array.isArray(m) && m.transparent) this.hidden.push(o);
    });
    for (const o of this.hidden) o.visible = false;
    super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
    for (const o of this.hidden) o.visible = true;
    this.hidden.length = 0;
  }
}

const FACING_ANGLE: Record<Color, number> = {
  red: Math.PI / 2,
  green: Math.PI,
  yellow: -Math.PI / 2,
  blue: 0,
};

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(32, 1, 1, 800);
  readonly animator = new Animator();
  /** Racine monde (mise à l'échelle en réalité augmentée). */
  readonly world = new THREE.Group();
  /** Plateau et pions : pivote vers le joueur actif. */
  readonly boardRoot = new THREE.Group();
  quality: QualitySettings = TIERS.medium;
  /** Effets du palier haut laissés actifs par l'utilisateur. */
  private effects: EffectToggles = { ...ALL_EFFECTS };
  options: StageOptions = { cinematic: true, colorblind: false, resinPawns: false, flatMode: false };
  fx: StageFx | null = null;
  onQualityChange: (t: Tier) => void = () => {};
  onFps: (fps: number) => void = () => {};
  private fpsAcc = { n: 0, t: 0 };

  private board!: BoardObjects;
  private table: THREE.Mesh | null = null;
  private tray!: THREE.Group;
  private die!: THREE.Mesh;
  private key: THREE.DirectionalLight | THREE.SpotLight | null = null;
  private lamp: THREE.Group | null = null;
  private envTex: THREE.Texture | null = null;
  private ambianceId: AmbianceId = 'salon';
  private keyFrom: [number, number, number] = [0, 60, 0];
  /** Assets réels (scans CC0, environnements HDR) : null tant qu'ils ne sont pas chargés. */
  private scans: Scans | null = null;
  private realAssets = false;
  private stain: THREE.Mesh | null = null;
  /** Éclairage indirect précalculé (Blender), partagé par la table et le feutre de la piste. */
  private bakedAO: THREE.DataTexture | null = null;
  private bakedAOImage: HTMLImageElement | null = null;
  /** Environnement photographié d'origine (équirectangulaire) : requis par le lancer de rayons. */
  private hdrEquirect: THREE.DataTexture | null = null;
  private pawnClearcoat: THREE.Texture | null = null;
  /** Petites différences d'un pion à l'autre (tournage à la main) : échelle, orientation, teinte, décalage. */
  private pawnJitter = new Map<string, { sx: number; sy: number; yaw: THREE.Quaternion; dx: number; dz: number; tint: number }>();

  private pawnGeo = makePawnGeometry();
  private bodies = new Map<Color, THREE.InstancedMesh>();
  private medallions = new Map<Color, THREE.InstancedMesh>();
  private felts!: THREE.InstancedMesh;
  private shadows!: THREE.InstancedMesh;
  private halos!: THREE.InstancedMesh;
  private ghosts!: THREE.InstancedMesh;
  private ghostMat!: THREE.MeshPhysicalMaterial;
  private pawns: PawnVis[] = [];
  private pawnCount = 4;
  private present = new Set<Color>();
  private highlighted: { move: Move; ghost: THREE.Vector3 }[] = [];

  private composer: EffectComposer | null = null;
  private bokeh: BokehPass | null = null;
  private vignette: ShaderPass | null = null;
  private bloom: UnrealBloomPass | null = null;
  private gtao: SolidGTAOPass | null = null;

  private raf = 0;
  private lastFrame = 0;
  private lastRenderTime = 0;
  private continuousFrames = 0;
  private monitor: FrameMonitor;
  private pixelRatioScale = 1;
  private dirty = true;
  private xrActive = false;

  // Caméra
  private camAzimuth = 0;
  private userAzimuth = 0;
  private userZoom = 1;
  private elevation = 0.95;
  private fitDistance = 100;
  private camTarget = new THREE.Vector3(0, 0, 6);
  private cine: { target: THREE.Vector3; distance: number; elevation: number; k: number } | null = null;
  private boardAngle = 0;

  private tmpM = new THREE.Matrix4();
  private tmpV = new THREE.Vector3();
  private tmpQ = new THREE.Quaternion();
  private tmpS = new THREE.Vector3(1, 1, 1);
  private tmpColor = new THREE.Color();

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', alpha: false });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.AgXToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = true;
    this.animator.onWake = () => this.requestRender();
    this.monitor = new FrameMonitor(
      () => 1000 / this.quality.fps,
      () => this.degrade(),
    );
    this.scene.add(this.world);
    this.world.add(this.boardRoot);
    window.addEventListener('resize', () => this.resize());
    window.visualViewport?.addEventListener('resize', () => this.resize());
  }

  get isWebGL2() {
    return this.renderer.capabilities.isWebGL2;
  }

  /** Construction rapide : plateau léger d'abord, textures HD ensuite (voir upgradeTextures). */
  build(tier: Tier, ambiance: AmbianceId) {
    this.quality = TIERS[tier];
    this.board = makeBoard(512, 0);
    this.boardRoot.add(this.board.group);
    this.tray = makeTray(512);
    this.world.add(this.tray);
    this.die = makeDie(128);
    this.die.position.set(DICE_TRAY.cx + 8, DICE_TRAY.floorY + 0.8, DICE_TRAY.cz + 1);
    this.die.quaternion.setFromEuler(new THREE.Euler(0, 0.4, 0));
    this.world.add(this.die);
    this.buildPawns();
    this.setAmbiance(ambiance, true);
    this.applyQuality(tier, true);
    this.resize();
  }

  /** Remplace les textures légères par la version du palier (en arrière-plan). */
  upgradeTextures() {
    const q = this.quality;
    this.board.setResolution(q.boardTexture, q.normalMaps);
    const die = makeDie(q.tier === 'low' ? 128 : 256, this.scans?.imperfections ?? null);
    (this.die.material as THREE.Material).dispose();
    this.die.material = die.material;
    this.dirty = true;
    this.requestRender();
  }

  /**
   * Charge en arrière-plan les assets réels : bois et feutre scannés, imperfections, tables,
   * environnement photographié. En cas d'échec (hors ligne au premier lancement), le rendu procédural reste.
   */
  async loadRealAssets() {
    this.realAssets = true;
    try {
      const scans = await loadScans();
      this.scans = scans;
      const q = this.quality;
      this.board.applyScans(scans, q.boardTexture, q.normalMaps);
      applyTrayScans(this.tray, scans);
      this.pawnClearcoat = makePawnClearcoat(scans.imperfections);
      this.rebuildPawnMaterials();
      this.upgradeTextures();
    } catch (e) {
      console.warn('Textures scannées indisponibles : bois procéduraux conservés.', e);
    }
    try {
      this.bakedAOImage = await loadBakedLighting();
      this.applyBakedLighting();
    } catch (e) {
      console.warn('Éclairage précalculé indisponible : occlusion peinte conservée.', e);
    }
    await this.applyAmbianceAssets(this.ambianceId);
  }

  private async applyAmbianceAssets(id: AmbianceId) {
    const def = AMBIANCES[id];
    try {
      const [table, hdr] = await Promise.all([loadTable(def.table), loadHDR(def.hdr.file)]);
      if (this.ambianceId !== id) return; // l'ambiance a changé entre-temps
      if (this.table) applyTableScan(this.table, table, def.table);
      this.applyHDR(def, hdr);
    } catch (e) {
      console.warn('Environnement photographié indisponible : environnement procédural conservé.', e);
    }
  }

  /**
   * Environnement photographié. On le fait tourner pour que sa source la plus lumineuse
   * (fenêtre, soleil, lampes) arrive du même côté que la lumière principale : ombres et reflets
   * restent cohérents. La lumière principale prend la couleur mesurée de cette source.
   */
  private applyHDR(def: AmbianceDef, hdr: THREE.DataTexture) {
    // La carte graphique reçoit une copie en demi-flottants, libérée sitôt l'environnement préfiltré.
    const gpuHdr = halfFloatCopy(hdr);
    const env = buildEnvironmentFromHDR(this.renderer, gpuHdr);
    gpuHdr.dispose();
    this.envTex?.dispose();
    this.envTex = env;
    this.hdrEquirect = hdr;
    const { dir, color, avgLum } = dominantLight(hdr);
    const [fx, fy, fz] = def.key.from;
    const want = Math.atan2(-fz, fx);
    const have = Math.atan2(-dir.z, dir.x);
    const alpha = want - have; // three.js échantillonne l'environnement avec la rotation inverse
    const intensity = THREE.MathUtils.clamp(def.hdr.targetLum / avgLum, 0.02, 30);
    this.scene.environment = env;
    this.scene.environmentRotation.set(0, alpha, 0);
    this.scene.environmentIntensity = intensity;
    if (!this.xrActive) {
      this.scene.background = env;
      this.scene.backgroundRotation.set(0, alpha, 0);
      this.scene.backgroundBlurriness = def.blur;
      this.scene.backgroundIntensity = intensity * 0.85;
    }
    if (this.key instanceof THREE.DirectionalLight) {
      const el = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1)), def.hdr.minElevation, 1.1);
      const r = Math.hypot(fx, fy, fz);
      this.keyFrom = [Math.cos(el) * Math.cos(want) * r, Math.sin(el) * r, -Math.cos(el) * Math.sin(want) * r];
      this.key.color.set(def.key.color).lerp(color, 0.5);
      this.placeKeyLight();
    }
    this.requestRender();
  }

  /** (Re)crée la texture d'éclairage précalculé à la taille du palier et la pose. */
  private applyBakedLighting() {
    if (!this.bakedAOImage) return;
    const size = this.quality.tier === 'low' ? 512 : 1024;
    if (!this.bakedAO || this.bakedAO.image.width !== size) {
      const prev = this.bakedAO;
      this.bakedAO = makeBakedAO(this.bakedAOImage, size);
      prev?.dispose();
    }
    applyBakedAO(this.table, this.tray, this.bakedAO);
    this.requestRender();
  }

  // ---------------------------------------------------------------- qualité

  /** Coupe ou rétablit les effets du palier haut (réglages). */
  setEffects(e: EffectToggles) {
    if (e.ao === this.effects.ao && e.smaa === this.effects.smaa && e.softShadows === this.effects.softShadows) return;
    this.effects = { ...e };
    this.applyQuality(this.quality.tier, true);
  }

  applyQuality(tier: Tier, initial = false) {
    const prevTier = this.quality.tier;
    const q = (this.quality = forDevice(withEffects(TIERS[tier], this.effects)));
    this.pixelRatioScale = 1;
    const shadowType = q.shadows === 'soft' ? THREE.VSMShadowMap : q.shadows === 'pcf' ? THREE.PCFShadowMap : THREE.BasicShadowMap;
    if (this.renderer.shadowMap.type !== shadowType) {
      this.renderer.shadowMap.type = shadowType;
      this.scene.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | undefined;
        if (m) m.needsUpdate = true;
      });
    }
    if (this.key) this.configureShadow(this.key);
    this.shadows.visible = q.contactShadows;
    this.setupComposer();
    this.resize();
    if (!initial && prevTier !== tier) {
      this.upgradeTextures();
      this.rebuildPawnMaterials();
      this.applyBakedLighting();
    }
    this.onQualityChange(tier);
    this.requestRender();
  }

  /** Dégradation progressive : résolution d'abord, puis palier. */
  private degrade() {
    if (this.pixelRatioScale > 0.75) {
      this.pixelRatioScale -= 0.25;
      this.resize();
      return;
    }
    const i = TIER_ORDER.indexOf(this.quality.tier);
    if (i > 0) this.applyQuality(TIER_ORDER[i - 1]);
  }

  private setupComposer() {
    this.composer?.dispose();
    this.composer = null;
    this.bokeh = null;
    this.vignette = null;
    this.bloom = null;
    this.gtao = null;
    const q = this.quality;
    if (!q.vignette && !q.bloom && !q.dof && !q.ao && !q.smaa) return;
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(Math.max(1, size.x), Math.max(1, size.y), {
      type: THREE.HalfFloatType,
      samples: this.isWebGL2 ? 4 : 0,
    });
    const composer = new EffectComposer(this.renderer, rt);
    composer.addPass(new RenderPass(this.scene, this.camera));
    if (q.ao) {
      // Unités de la scène : le cm. Rayon de l'ordre de la hauteur d'un pion, limité au plateau et à la piste.
      const gtao = new SolidGTAOPass(this.scene, this.camera, size.x, size.y);
      gtao.updateGtaoMaterial({ radius: 2.2, distanceExponent: 1.5, thickness: 1.5, scale: 1, samples: 12, distanceFallOff: 1 });
      gtao.updatePdMaterial({ radius: 6, rings: 2, samples: 12 });
      gtao.blendIntensity = 0.85;
      gtao.setSceneClipBox(new THREE.Box3(new THREE.Vector3(-30, -1, -30), new THREE.Vector3(30, 12, DICE_TRAY.cz + DICE_TRAY.halfZ + 6)));
      this.gtao = gtao;
      composer.addPass(gtao);
    }
    if (q.dof) {
      this.bokeh = new BokehPass(this.scene, this.camera, { focus: 60, aperture: 0.0006, maxblur: 0.008 });
      this.bokeh.enabled = false;
      composer.addPass(this.bokeh);
    }
    if (q.bloom) {
      this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.18, 0.4, 0.92);
      composer.addPass(this.bloom);
    }
    if (q.vignette) {
      this.vignette = new ShaderPass(VIGNETTE);
      composer.addPass(this.vignette);
    }
    composer.addPass(new OutputPass());
    // Le MSAA lisse les arêtes avant le rendu des tons ; le SMAA reprend celles des reflets très lumineux, après.
    if (q.smaa) composer.addPass(new SMAAPass());
    this.composer = composer;
  }

  private configureShadow(light: THREE.DirectionalLight | THREE.SpotLight) {
    const q = this.quality;
    light.castShadow = true;
    light.shadow.mapSize.set(q.shadowMapSize, q.shadowMapSize);
    light.shadow.map?.dispose();
    light.shadow.map = null as unknown as THREE.WebGLRenderTarget;
    // Décalage normal modéré : à 0,12 un filet de lumière passait sous l'arête du plateau et de la piste,
    // à 0,02 l'acné réapparaît sous le plateau (café). Vérifié dans les trois ambiances.
    light.shadow.bias = -0.0005;
    light.shadow.normalBias = 0.04;
    // VSM : pénombre floutée (rayon en texels de la carte d'ombre) ; PCF : petit rayon.
    light.shadow.radius = q.shadows === 'soft' ? 9 : q.shadows === 'pcf' ? 4 : 1;
    light.shadow.blurSamples = 16;
    if (q.shadows === 'soft') light.shadow.bias = -0.0002;
    if (light instanceof THREE.DirectionalLight) {
      const c = light.shadow.camera;
      c.left = -34;
      c.right = 34;
      c.top = 34;
      c.bottom = -34;
      c.near = 20;
      c.far = 220;
      c.updateProjectionMatrix();
    } else {
      light.shadow.camera.near = 20;
      light.shadow.camera.far = 160;
    }
  }

  /** Mini-test de 2 s au palier haut : renvoie l'intervalle médian entre images (ms). */
  benchmark(durationMs = 2000): Promise<number> {
    return new Promise((resolve) => {
      const prev = this.quality.tier;
      this.applyQuality('high', true);
      const samples: number[] = [];
      let last = performance.now();
      const start = last;
      const step = () => {
        const now = performance.now();
        samples.push(now - last);
        last = now;
        this.userAzimuth = Math.sin((now - start) / 600) * 0.05;
        this.updateCamera();
        this.renderFrame();
        if (now - start < durationMs) requestAnimationFrame(step);
        else {
          this.userAzimuth = 0;
          samples.sort((a, b) => a - b);
          const med = samples[Math.floor(samples.length / 2)] ?? 33;
          this.applyQuality(prev, true);
          resolve(med);
        }
      };
      requestAnimationFrame(step);
    });
  }

  // ---------------------------------------------------------------- ambiance

  setAmbiance(id: AmbianceId, initial = false) {
    const def = AMBIANCES[id];
    this.ambianceId = id;
    this.envTex?.dispose();
    this.envTex = buildEnvironment(this.renderer, def);
    this.scene.environment = this.envTex;
    this.scene.environmentIntensity = def.envIntensity;
    if (!this.xrActive) {
      this.scene.background = this.envTex;
      this.scene.backgroundBlurriness = def.blur;
      this.scene.backgroundIntensity = 0.6;
    }
    this.renderer.toneMappingExposure = def.exposure;

    if (this.key) {
      this.world.remove(this.key);
      if (this.key instanceof THREE.DirectionalLight || this.key instanceof THREE.SpotLight) {
        this.world.remove(this.key.target);
        this.key.shadow.map?.dispose();
        this.key.dispose();
      }
    }
    const k = def.key;
    let light: THREE.DirectionalLight | THREE.SpotLight;
    if (k.kind === 'dir') light = new THREE.DirectionalLight(k.color, k.intensity);
    else {
      const s = new THREE.SpotLight(k.color, k.intensity, 0, 0.62, 0.55, 0);
      light = s;
    }
    this.keyFrom = k.from;
    light.position.set(...k.from);
    light.target.position.set(0, 0, 6);
    this.world.add(light, light.target);
    this.key = light;
    this.configureShadow(light);
    this.placeKeyLight();

    if (this.lamp) {
      this.world.remove(this.lamp);
      this.lamp = null;
    }
    if (def.lamp) {
      this.lamp = makeLamp();
      this.lamp.position.set(k.from[0], k.from[1] + 2, k.from[2]);
      this.lamp.visible = !this.options.flatMode;
      this.world.add(this.lamp);
    }
    if (this.table) {
      this.world.remove(this.table);
      this.table.geometry.dispose();
      const m = this.table.material as THREE.MeshPhysicalMaterial;
      m.map?.dispose();
      m.normalMap?.dispose();
      if (m.aoMap !== this.bakedAO) m.aoMap?.dispose();
      m.dispose();
    }
    this.table = makeTable(def.table, initial ? 512 : this.quality.textureSize, this.bakedAO);
    this.table.visible = !this.xrActive;
    this.world.add(this.table);
    // Auréole d'un verre sur les tables en bois.
    if (!this.stain) this.stain = makeTableStain();
    if (def.table !== 'linen') this.world.add(this.stain);
    else this.world.remove(this.stain);
    if (this.realAssets) void this.applyAmbianceAssets(id);
    this.requestRender();
  }

  /**
   * Vue de dessus (mode à plat) sous une suspension : la caméra serait pile dans l'axe du reflet
   * de la lampe sur le vernis. On déplace alors la lampe sur le côté pour que le reflet tombe hors du plateau.
   */
  private placeKeyLight() {
    const k = this.key;
    if (!k) return;
    const [x, y, z] = this.keyFrom;
    if (k instanceof THREE.SpotLight && this.options.flatMode) k.position.set(-45, y, -40);
    else k.position.set(x, y, z);
    this.requestRender();
  }

  get ambiance() {
    return this.ambianceId;
  }

  // ---------------------------------------------------------------- pions

  private buildPawns() {
    const feltGeo = makeFeltBaseGeometry();
    this.felts = new THREE.InstancedMesh(feltGeo, makeFeltMaterial(), 16);
    this.felts.castShadow = false;
    this.boardRoot.add(this.felts);

    const shadowGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      color: '#000',
      alphaMap: makeContactShadow(),
      transparent: true,
      depthWrite: false,
      opacity: 0.75,
    });
    shadowMat.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace(
        '#include <alphamap_fragment>',
        `#include <alphamap_fragment>
        #ifdef USE_INSTANCING_COLOR
          diffuseColor.a *= vColor.r;
        #endif
        diffuseColor.rgb = vec3(0.0);`,
      );
    };
    this.shadows = new THREE.InstancedMesh(shadowGeo, shadowMat, 16);
    this.shadows.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(16 * 3).fill(1), 3);
    this.shadows.renderOrder = 1;
    this.boardRoot.add(this.shadows);

    const haloGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const haloMat = new THREE.MeshBasicMaterial({
      color: '#ffe8b0',
      alphaMap: makeHalo(),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      opacity: 0.85,
    });
    this.halos = new THREE.InstancedMesh(haloGeo, haloMat, 16);
    this.halos.count = 0;
    this.halos.renderOrder = 2;
    this.boardRoot.add(this.halos);

    this.ghostMat = new THREE.MeshPhysicalMaterial({ color: '#ffffff', transparent: true, opacity: 0.32, depthWrite: false, roughness: 0.4 });
    this.ghosts = new THREE.InstancedMesh(this.pawnGeo, this.ghostMat, 16);
    this.ghosts.count = 0;
    this.ghosts.renderOrder = 3;
    this.boardRoot.add(this.ghosts);

    const medGeo = new THREE.CircleGeometry(PAWN_TOP_RADIUS * 0.98, 24).rotateX(-Math.PI / 2);
    for (const c of COLORS) {
      const body = new THREE.InstancedMesh(this.pawnGeo, makePawnMaterial(c, false, false), 4);
      body.castShadow = true;
      body.receiveShadow = true;
      body.name = 'pawns-' + c;
      this.bodies.set(c, body);
      this.boardRoot.add(body);
      const med = new THREE.InstancedMesh(
        medGeo,
        new THREE.MeshPhysicalMaterial({ color: PIGMENTS[c], normalMap: makeMotif(c), normalScale: new THREE.Vector2(1.6, 1.6), roughness: 0.4, clearcoat: 1 }),
        4,
      );
      med.visible = false;
      this.medallions.set(c, med);
      this.boardRoot.add(med);
    }
    for (const b of [this.felts, this.shadows, this.halos, this.ghosts, ...this.bodies.values(), ...this.medallions.values()]) {
      b.frustumCulled = false;
    }
  }

  private rebuildPawnMaterials() {
    for (const c of COLORS) {
      const b = this.bodies.get(c)!;
      (b.material as THREE.Material).dispose();
      b.material = makePawnMaterial(c, this.options.resinPawns, this.quality.transmission, this.options.resinPawns ? null : this.pawnClearcoat);
    }
    this.requestRender();
  }

  setOptions(o: Partial<StageOptions>) {
    const prev = { ...this.options };
    this.options = { ...this.options, ...o };
    if (prev.resinPawns !== this.options.resinPawns) this.rebuildPawnMaterials();
    for (const m of this.medallions.values()) m.visible = this.options.colorblind;
    if (this.lamp) this.lamp.visible = !this.options.flatMode && !this.xrActive;
    this.placeKeyLight();
    if (prev.flatMode !== this.options.flatMode) {
      void this.faceColor(null, false);
      this.layoutCamera();
    }
    this.requestRender();
  }

  /** Positionne instantanément tous les pions selon l'état. */
  syncPawns(s: GameState) {
    this.present = new Set(s.config.players.map((p) => p.color));
    this.pawnCount = s.config.pawnsPerPlayer;
    this.pawns = [];
    const spots = layoutPawns(s);
    for (const sp of spots) {
      this.pawns.push({
        color: sp.color,
        index: sp.pawn,
        pos: new THREE.Vector3(sp.x, BOARD_TOP, sp.z),
        quat: new THREE.Quaternion(),
        lift: 0,
      });
    }
    this.writeInstances();
    this.requestRender();
  }

  private vis(c: Color, i: number) {
    return this.pawns.find((p) => p.color === c && p.index === i)!;
  }

  private jitter(c: Color, i: number) {
    const key = c + i;
    let j = this.pawnJitter.get(key);
    if (!j) {
      const r = mulberry32(COLORS.indexOf(c) * 31 + i * 7 + 3);
      j = {
        sx: 1 + (r() - 0.5) * 0.035,
        sy: 1 + (r() - 0.5) * 0.045,
        yaw: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), r() * Math.PI * 2),
        dx: (r() - 0.5) * 0.24,
        dz: (r() - 0.5) * 0.24,
        tint: 1 + (r() - 0.5) * 0.09,
      };
      this.pawnJitter.set(key, j);
    }
    return j;
  }

  private writeInstances() {
    let fi = 0;
    const scale = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const pos = new THREE.Vector3();
    for (const c of COLORS) {
      const body = this.bodies.get(c)!;
      const med = this.medallions.get(c)!;
      const list = this.present.has(c) ? this.pawns.filter((p) => p.color === c) : [];
      body.count = list.length;
      med.count = list.length;
      list.forEach((p, i) => {
        // Pions tournés à la main : jamais tout à fait identiques ni parfaitement centrés.
        const j = this.jitter(c, p.index);
        q.copy(p.quat).multiply(j.yaw);
        pos.set(p.pos.x + j.dx, p.pos.y, p.pos.z + j.dz);
        scale.set(j.sx, j.sy, j.sx);
        this.tmpM.compose(pos, q, scale);
        body.setMatrixAt(i, this.tmpM);
        body.setColorAt(i, this.tmpColor.setScalar(j.tint));
        this.tmpV.set(0, PAWN_HEIGHT * j.sy + 0.004, 0).applyQuaternion(q).add(pos);
        this.tmpM.compose(this.tmpV, q, scale);
        med.setMatrixAt(i, this.tmpM);
        this.tmpM.compose(pos, q, scale);
        this.felts.setMatrixAt(fi, this.tmpM);
        const h = Math.max(0, p.pos.y - BOARD_TOP);
        const sc = 2.5 * (1 + h * 0.12);
        this.tmpV.set(p.pos.x, BOARD_TOP + 0.03, p.pos.z);
        this.tmpQ.identity();
        this.tmpM.compose(this.tmpV, this.tmpQ, new THREE.Vector3(sc, 1, sc));
        this.shadows.setMatrixAt(fi, this.tmpM);
        const a = Math.max(0, 1 - h * 0.25);
        this.shadows.setColorAt(fi, new THREE.Color(a, a, a));
        fi++;
      });
      body.instanceMatrix.needsUpdate = true;
      if (body.instanceColor) body.instanceColor.needsUpdate = true;
      med.instanceMatrix.needsUpdate = true;
    }
    this.felts.count = fi;
    this.shadows.count = fi;
    this.felts.instanceMatrix.needsUpdate = true;
    this.shadows.instanceMatrix.needsUpdate = true;
    if (this.shadows.instanceColor) this.shadows.instanceColor.needsUpdate = true;
    this.dirty = true;
  }

  // ---------------------------------------------------------------- surbrillance

  highlight(s: GameState, moves: Move[]) {
    this.highlighted = [];
    const seen = new Set<string>();
    let n = 0;
    const color = moves[0]?.color;
    if (color) this.ghostMat.color.set(PIGMENTS[color]).lerp(new THREE.Color('#ffffff'), 0.35);
    for (const m of moves) {
      const p = this.vis(m.color, m.pawn);
      const [gx, gy] = gridPosition(m.color, m.to, m.pawn);
      const [x, z] = gridToBoard(gx, gy);
      const ghost = new THREE.Vector3(x, BOARD_TOP, z);
      this.highlighted.push({ move: m, ghost });
      const key = `${p.pos.x.toFixed(1)},${p.pos.z.toFixed(1)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      this.tmpM.compose(new THREE.Vector3(p.pos.x, BOARD_TOP + 0.05, p.pos.z), this.tmpQ.identity(), new THREE.Vector3(3.6, 1, 3.6));
      this.halos.setMatrixAt(n, this.tmpM);
      this.tmpM.compose(ghost, this.tmpQ.identity(), this.tmpS);
      this.ghosts.setMatrixAt(n, this.tmpM);
      n++;
    }
    this.halos.count = n;
    this.ghosts.count = n;
    this.halos.instanceMatrix.needsUpdate = true;
    this.ghosts.instanceMatrix.needsUpdate = true;
    // Respiration douce et brève du halo, puis halo fixe (économie de batterie).
    const mat = this.halos.material as THREE.MeshBasicMaterial;
    void this.animator.tween(1.6, (t) => (mat.opacity = 0.55 + 0.35 * Math.sin(t * Math.PI * 2)), ease.linear, true);
    this.requestRender();
  }

  clearHighlight() {
    this.highlighted = [];
    this.halos.count = 0;
    this.ghosts.count = 0;
    this.requestRender();
  }

  /** Sélection tactile élargie : renvoie le pion jouable le plus proche du doigt. */
  pick(clientX: number, clientY: number): number | null {
    if (!this.highlighted.length) return null;
    const rect = this.canvas.getBoundingClientRect();
    let best: number | null = null;
    let bestD = Infinity;
    const minRadius = 34; // px CSS : zone d'au moins 48 px de côté
    for (const h of this.highlighted) {
      const p = this.vis(h.move.color, h.move.pawn);
      for (const [pt, bonus] of [
        [p.pos, 0],
        [h.ghost, 6],
      ] as [THREE.Vector3, number][]) {
        const world = this.tmpV.set(pt.x, pt.y + PAWN_HEIGHT * 0.55, pt.z).applyMatrix4(this.boardRoot.matrixWorld);
        const ndc = world.clone().project(this.camera);
        const sx = rect.left + ((ndc.x + 1) / 2) * rect.width;
        const sy = rect.top + ((1 - ndc.y) / 2) * rect.height;
        // Rayon apparent du pion à l'écran.
        const edge = new THREE.Vector3(pt.x + 1.2, pt.y, pt.z).applyMatrix4(this.boardRoot.matrixWorld).project(this.camera);
        const r = Math.max(minRadius, Math.abs(edge.x - ndc.x) * rect.width * 0.5 * 1.4);
        const d = Math.hypot(clientX - sx, clientY - sy) + bonus;
        if (d < r && d < bestD) {
          bestD = d;
          best = h.move.pawn;
        }
      }
    }
    return best;
  }

  // ---------------------------------------------------------------- orientation

  /** Fait pivoter le plateau pour que `color` soit du côté du joueur. */
  faceColor(c: Color | null, animate = true): Promise<void> {
    const target = c && !this.options.flatMode ? FACING_ANGLE[c] : 0;
    let delta = target - this.boardAngle;
    delta = Math.atan2(Math.sin(delta), Math.cos(delta));
    if (Math.abs(delta) < 1e-3) return Promise.resolve();
    const from = this.boardAngle;
    if (!animate) {
      this.boardAngle = from + delta;
      this.boardRoot.rotation.y = this.boardAngle;
      this.requestRender();
      return Promise.resolve();
    }
    return this.animator.tween(0.9, (t) => {
      this.boardAngle = from + delta * t;
      this.boardRoot.rotation.y = this.boardAngle;
    });
  }

  /** Convertit une direction de geste à l'écran en direction dans le plan de la table. */
  screenToGround(dx: number, dy: number, space: 'world' | 'board'): [number, number] {
    const fwd = new THREE.Vector3();
    this.camera.getWorldDirection(fwd);
    fwd.y = 0;
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1);
    fwd.normalize();
    const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();
    const v = right.multiplyScalar(dx).add(fwd.multiplyScalar(-dy));
    if (space === 'board') v.applyAxisAngle(new THREE.Vector3(0, 1, 0), -this.boardAngle);
    return [v.x, v.z];
  }

  // ---------------------------------------------------------------- dé

  /** Rejoue un lancer précalculé. `space` : piste devant le plateau ou plateau (mode adresse). */
  playThrow(res: ThrowResult, space: 'world' | 'board'): Promise<void> {
    const parent = space === 'board' ? this.boardRoot : this.world;
    if (this.die.parent !== parent) parent.add(this.die);
    this.die.visible = true;
    const frames = res.frames;
    const n = res.frameCount;
    const impacts = [...res.impacts];
    const obs = Object.entries(res.obstacleFrames).map(([id, f]) => {
      const [c, i] = id.split(':');
      return { p: this.vis(c as Color, +i), f };
    });
    let f = 0;
    let lastF = -1;
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const q2 = new THREE.Quaternion();
    return new Promise((resolve) => {
      this.animator.ticker((dt) => {
        f = Math.min(n - 1, f + dt * 60);
        const i0 = Math.floor(f);
        const i1 = Math.min(n - 1, i0 + 1);
        const t = f - i0;
        const jump = res.rethrowFrames.includes(i1);
        const a = i0 * 7;
        const b = (jump ? i0 : i1) * 7;
        p.set(
          frames[a] + (frames[b] - frames[a]) * t,
          frames[a + 1] + (frames[b + 1] - frames[a + 1]) * t,
          frames[a + 2] + (frames[b + 2] - frames[a + 2]) * t,
        );
        q.set(frames[a + 3], frames[a + 4], frames[a + 5], frames[a + 6]);
        q2.set(frames[b + 3], frames[b + 4], frames[b + 5], frames[b + 6]);
        q.slerp(q2, t);
        this.die.position.copy(p);
        this.die.quaternion.copy(q);
        for (const o of obs) {
          const k = Math.min(i0, o.f.length / 7 - 1) * 7;
          o.p.pos.set(o.f[k], o.f[k + 1] - PAWN_HEIGHT / 2, o.f[k + 2]);
          o.p.quat.set(o.f[k + 3], o.f[k + 4], o.f[k + 5], o.f[k + 6]);
        }
        if (obs.length) this.writeInstances();
        const cur = Math.floor(f);
        while (impacts.length && impacts[0].frame <= cur) {
          const im = impacts.shift()!;
          if (im.frame > lastF) this.fx?.diceImpact(im);
        }
        lastF = cur;
        this.dirty = true;
        if (f >= n - 1) {
          resolve();
          return false;
        }
        return true;
      });
    });
  }

  /** Après un lancer sur le plateau (mode adresse), le dé retourne dans la piste. */
  async parkDie() {
    if (this.die.parent === this.world) return;
    const wp = this.die.getWorldPosition(new THREE.Vector3());
    const wq = this.die.getWorldQuaternion(new THREE.Quaternion());
    this.world.add(this.die);
    this.die.position.copy(wp);
    this.die.quaternion.copy(wq);
    const from = wp.clone();
    const to = new THREE.Vector3(DICE_TRAY.cx + 9, DICE_TRAY.floorY + 0.8, DICE_TRAY.cz + 2);
    await this.animator.tween(0.6, (t) => {
      this.die.position.lerpVectors(from, to, t);
      this.die.position.y += Math.sin(t * Math.PI) * 6;
    });
  }

  /** Remet en place les pions bousculés (avant application des règles). */
  async settle(s: GameState, duration = 0.25) {
    const spots = layoutPawns(s);
    const starts = this.pawns.map((p) => ({ p: p.pos.clone(), q: p.quat.clone() }));
    const targets = spots.map((sp) => new THREE.Vector3(sp.x, BOARD_TOP, sp.z));
    const id = new THREE.Quaternion();
    await this.animator.tween(duration, (t) => {
      this.pawns.forEach((p, i) => {
        const sp = spots.find((x) => x.color === p.color && x.pawn === p.index)!;
        const target = targets[spots.indexOf(sp)];
        p.pos.lerpVectors(starts[i].p, target, t);
        p.quat.slerpQuaternions(starts[i].q, id, t);
      });
      this.writeInstances();
    });
  }

  // ---------------------------------------------------------------- événements

  private skipRequested = false;
  /** Passe la capture cinématique (tap). */
  skip() {
    this.skipRequested = true;
    this.animator.timeScale = 5;
  }

  /** Met en scène les événements d'une action. `after` : état résultant. */
  async animateEvents(events: GameEvent[], after: GameState) {
    this.skipRequested = false;
    for (let i = 0; i < events.length; i++) {
      const e = events[i];
      if (e.type === 'moved') {
        const captures = events.filter((x) => x.type === 'captured') as Extract<GameEvent, { type: 'captured' }>[];
        await this.animateMove(e.move, e.path, captures, after);
      } else if (e.type === 'nudged') {
        this.fx?.pawnSlide();
      }
    }
    this.animator.timeScale = 1;
    await this.settle(after, 0.18);
  }

  private hop(p: PawnVis, to: THREE.Vector3, dur: number, height: number, spin = 0): Promise<void> {
    const from = p.pos.clone();
    const q0 = p.quat.clone();
    return this.animator.tween(
      dur,
      (t) => {
        p.pos.lerpVectors(from, to, t);
        p.pos.y = from.y + (to.y - from.y) * t + Math.sin(t * Math.PI) * height;
        if (spin) p.quat.copy(q0).multiply(this.tmpQ.setFromAxisAngle(new THREE.Vector3(0, 1, 0), spin * t));
        this.writeInstances();
      },
      ease.inOut,
    );
  }

  private async landBounce(p: PawnVis) {
    const base = p.pos.y;
    await this.animator.tween(
      0.16,
      (t) => {
        p.pos.y = base + Math.sin(t * Math.PI) * 0.25 * (1 - t);
        this.writeInstances();
      },
      ease.linear,
    );
  }

  private async animateMove(m: Move, path: number[], captures: Extract<GameEvent, { type: 'captured' }>[], after: GameState) {
    this.clearHighlight();
    const p = this.vis(m.color, m.pawn);
    const spots = layoutPawns(after);
    const finalSpot = spots.find((s) => s.color === m.color && s.pawn === m.pawn)!;
    // Soulever le pion.
    const lift = p.pos.clone();
    lift.y = BOARD_TOP + 0.6;
    await this.animator.tween(0.12, (t) => {
      p.pos.y = BOARD_TOP + 0.6 * t;
      this.writeInstances();
    });
    for (let k = 0; k < path.length; k++) {
      const last = k === path.length - 1;
      const [gx, gy] = gridPosition(m.color, path[k], m.pawn);
      let [x, z] = gridToBoard(gx, gy);
      if (last) [x, z] = [finalSpot.x, finalSpot.z];
      const target = new THREE.Vector3(x, last ? BOARD_TOP : BOARD_TOP + 0.6, z);
      const exit = m.from === BASE;
      const capture = last && captures.length > 0;
      if (capture && this.options.cinematic && !this.skipRequested) {
        this.startCinematic(target);
        this.animator.timeScale = 0.35;
      }
      this.fx?.pawnHop();
      await this.hop(p, target, exit ? 0.45 : last ? 0.24 : 0.17, exit ? 3.2 : 1.1, path[k] === FINISH ? Math.PI * 2 : 0);
      if (!last) {
        this.fx?.pawnLand(0.35);
      } else {
        this.fx?.pawnLand(capture ? 1 : 0.75);
        if (capture) await this.animateCaptures(captures, after);
        else await this.landBounce(p);
        if (m.to === FINISH) this.fx?.finish();
      }
    }
    this.animator.timeScale = 1;
    if (this.cine) await this.endCinematic();
  }

  private async animateCaptures(caps: Extract<GameEvent, { type: 'captured' }>[], after: GameState) {
    this.fx?.capture();
    const spots = layoutPawns(after);
    await Promise.all(
      caps.map(async (c, i) => {
        const v = this.vis(c.color, c.pawn);
        const from = v.pos.clone();
        const sp = spots.find((s) => s.color === c.color && s.pawn === c.pawn)!;
        const home = new THREE.Vector3(sp.x, BOARD_TOP, sp.z);
        // Le pion est chassé : il bascule et s'envole un peu.
        const away = from.clone().add(new THREE.Vector3((home.x - from.x) * 0.12, 3.5, (home.z - from.z) * 0.12));
        const axis = new THREE.Vector3(home.z - from.z, 0, -(home.x - from.x)).normalize();
        await this.animator.wait(i * 0.05);
        await this.animator.tween(0.35, (t) => {
          v.pos.lerpVectors(from, away, ease.out(t));
          v.quat.setFromAxisAngle(axis, t * 2.4);
          this.writeInstances();
        });
        this.animator.timeScale = Math.max(this.animator.timeScale, 1);
        await this.animator.tween(0.7, (t) => {
          v.pos.lerpVectors(away, home, t);
          v.pos.y = away.y + (home.y - away.y) * t + Math.sin(t * Math.PI) * 4;
          v.quat.setFromAxisAngle(axis, 2.4 + t * (Math.PI * 2 - 2.4));
          this.writeInstances();
        });
        v.quat.identity();
        this.fx?.pawnLand(0.6);
      }),
    );
  }

  private startCinematic(boardPoint: THREE.Vector3) {
    const wp = boardPoint.clone().applyMatrix4(this.boardRoot.matrixWorld);
    this.cine = { target: wp, distance: this.fitDistance * 0.55, elevation: 0.75, k: 0 };
    const c = this.cine;
    void this.animator.tween(0.5, (t) => (c.k = t), ease.inOut, true);
    if (this.bokeh) {
      this.bokeh.enabled = true;
      (this.bokeh.uniforms as Record<string, THREE.IUniform>).focus.value = c.distance;
    }
  }

  private async endCinematic() {
    const c = this.cine;
    if (!c) return;
    await this.animator.tween(0.45, (t) => (c.k = 1 - t), ease.inOut, true);
    this.cine = null;
    if (this.bokeh) this.bokeh.enabled = false;
  }

  // ---------------------------------------------------------------- caméra

  /** Zoom (pincer) et rotation (deux doigts). */
  adjustCamera(zoomFactor: number, rotate: number) {
    this.userZoom = THREE.MathUtils.clamp(this.userZoom / zoomFactor, 0.45, 1.3);
    this.userAzimuth = THREE.MathUtils.clamp(this.userAzimuth + rotate, -Math.PI, Math.PI);
    this.requestRender();
  }

  recenter() {
    const z0 = this.userZoom;
    const a0 = this.userAzimuth;
    void this.animator.tween(0.4, (t) => {
      this.userZoom = z0 + (1 - z0) * t;
      this.userAzimuth = a0 * (1 - t);
    });
  }

  /** Hauteur occupée par l'interface en haut et en bas (px CSS) : le plateau se cadre entre les deux. */
  private insets = { top: 0, bottom: 0 };
  setInsets(top: number, bottom: number) {
    if (Math.abs(top - this.insets.top) < 2 && Math.abs(bottom - this.insets.bottom) < 2) return;
    this.insets = { top, bottom };
    this.layoutCamera();
  }

  private layoutCamera() {
    const flat = this.options.flatMode;
    // Portrait étroit : un peu plus de plongée, le plateau occupe mieux la hauteur.
    this.elevation = flat ? Math.PI / 2 - 0.001 : this.camera.aspect < 0.62 ? 1.02 : 0.86;
    this.camTarget.set(0, 0, flat ? (DICE_TRAY.cz + DICE_TRAY.halfZ - BOARD_SIZE / 2) / 2 : 7);
    this.camAzimuth = 0;
    this.camera.clearViewOffset();
    this.fitDistance = this.computeFit();
    this.centerInFreeArea();
    this.requestRender();
  }

  /** Points englobant le plateau et la piste de dés. */
  private framePoints(): THREE.Vector3[] {
    const pts: THREE.Vector3[] = [];
    const h = BOARD_SIZE / 2 + 0.5;
    for (const x of [-h, h]) for (const z of [-h, h]) pts.push(new THREE.Vector3(x, 2.5, z), new THREE.Vector3(x, 0, z));
    const t = DICE_TRAY;
    for (const x of [t.cx - t.halfX - 1.3, t.cx + t.halfX + 1.3]) pts.push(new THREE.Vector3(x, 3, t.cz + t.halfZ + 1.3), new THREE.Vector3(x, 0, t.cz + t.halfZ + 1.3));
    return pts;
  }

  /** Boîte englobante à l'écran (px CSS) des points, pour la caméra actuelle. */
  private screenBox(pts: THREE.Vector3[]) {
    const W = Math.max(1, this.canvas.clientWidth);
    const H = Math.max(1, this.canvas.clientHeight);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    let behind = false;
    for (const p of pts) {
      const n = p.clone().project(this.camera);
      if (n.z >= 1) behind = true;
      const x = ((n.x + 1) / 2) * W;
      const y = ((1 - n.y) / 2) * H;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    return { minX, maxX, minY, maxY, W, H, behind };
  }

  private freeHeight(H: number) {
    return Math.max(H * 0.4, H - this.insets.top - this.insets.bottom);
  }

  /** Distance minimale pour que plateau et piste tiennent dans la zone libre de l'écran. */
  private computeFit(): number {
    const pts = this.framePoints();
    const mx = this.options.flatMode ? 0.92 : 0.97;
    let lo = 20;
    let hi = 600;
    for (let it = 0; it < 30; it++) {
      const mid = (lo + hi) / 2;
      this.placeCamera(mid, this.elevation, this.camAzimuth, this.camTarget);
      this.camera.updateMatrixWorld();
      const b = this.screenBox(pts);
      const fits = !b.behind && b.maxX - b.minX <= b.W * mx && b.maxY - b.minY <= this.freeHeight(b.H) * 0.97;
      if (fits) hi = mid;
      else lo = mid;
    }
    return hi;
  }

  /** Décale la projection pour centrer le plateau entre l'interface du haut et celle du bas. */
  private centerInFreeArea() {
    this.placeCamera(this.fitDistance, this.elevation, this.camAzimuth, this.camTarget);
    this.camera.updateMatrixWorld();
    const b = this.screenBox(this.framePoints());
    const want = this.insets.top + this.freeHeight(b.H) / 2;
    const offY = (b.minY + b.maxY) / 2 - want;
    this.camera.setViewOffset(b.W, b.H, 0, offY, b.W, b.H);
  }

  private placeCamera(dist: number, elev: number, az: number, target: THREE.Vector3) {
    const ce = Math.cos(elev);
    this.camera.position.set(target.x + Math.sin(az) * ce * dist, target.y + Math.sin(elev) * dist, target.z + Math.cos(az) * ce * dist);
    this.camera.up.set(0, 1, 0);
    if (elev > 1.55) this.camera.up.set(0, 0, -1);
    this.camera.lookAt(target);
  }

  private updateCamera() {
    let dist = this.fitDistance * this.userZoom;
    let elev = this.elevation;
    const target = this.camTarget.clone();
    if (this.cine) {
      const k = this.cine.k;
      dist = dist + (this.cine.distance - dist) * k;
      elev = elev + (this.cine.elevation - elev) * k;
      target.lerp(this.cine.target, k);
    }
    this.placeCamera(dist, elev, this.camAzimuth + this.userAzimuth, target);
  }

  resize() {
    const w = Math.max(1, this.canvas.clientWidth);
    const h = Math.max(1, this.canvas.clientHeight);
    const pr = Math.min(window.devicePixelRatio || 1, this.quality.pixelRatio) * this.pixelRatioScale;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.composer?.setPixelRatio(pr);
    this.composer?.setSize(w, h);
    this.layoutCamera();
  }

  // ---------------------------------------------------------------- boucle

  requestRender() {
    this.dirty = true;
    if (this.xrActive) return;
    if (!this.raf) this.raf = requestAnimationFrame(this.loop);
  }

  private loop = (now: number) => {
    this.raf = 0;
    const minInterval = 1000 / this.quality.fps - 2;
    if (this.animator.active && now - this.lastRenderTime < minInterval) {
      this.raf = requestAnimationFrame(this.loop);
      return;
    }
    const dt = this.lastFrame ? Math.min(0.1, (now - this.lastFrame) / 1000) : 1 / 60;
    if (this.continuousFrames > 2) {
      const iv = now - this.lastRenderTime;
      this.monitor.sample(iv);
      this.fpsAcc.n++;
      this.fpsAcc.t += iv;
      if (this.fpsAcc.n >= 180) {
        this.onFps(Math.round((1000 * this.fpsAcc.n) / this.fpsAcc.t));
        this.fpsAcc = { n: 0, t: 0 };
      }
    }
    this.lastFrame = now;
    this.lastRenderTime = now;
    this.animator.step(dt);
    this.updateCamera();
    this.renderFrame();
    if (this.animator.active) {
      this.continuousFrames++;
      this.raf = requestAnimationFrame(this.loop);
    } else {
      this.continuousFrames = 0;
      this.lastFrame = 0;
    }
  };

  /** Appels de dessin et triangles d'une image complète (toutes passes, ombres comprises). */
  measureFrame(): { calls: number; triangles: number } {
    const info = this.renderer.info;
    info.autoReset = false;
    info.reset();
    this.renderer.shadowMap.needsUpdate = true;
    this.renderFrame();
    const r = { calls: info.render.calls, triangles: info.render.triangles };
    info.autoReset = true;
    return r;
  }

  renderFrame() {
    this.dirty = false;
    if (this.composer && !this.xrActive) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  // ---------------------------------------------------------------- réalité augmentée

  /** Bascule la scène en mode RA : plateau à l'échelle réelle, sans table ni décor. */
  enterXR(active: boolean) {
    this.xrActive = active;
    this.world.scale.setScalar(active ? 0.01 : 1);
    if (this.table) this.table.visible = !active;
    this.tray.visible = true;
    if (this.lamp) this.lamp.visible = !active;
    this.scene.background = active ? null : this.envTex;
    if (!active) {
      this.world.position.set(0, 0, 0);
      this.world.quaternion.identity();
      this.requestRender();
    }
  }

  /** Avance l'animation d'une image (utilisé par la boucle WebXR). */
  xrStep(dt: number) {
    this.animator.step(dt);
  }

  /** Sélection par rayon (réalité augmentée). */
  pickRay(origin: THREE.Vector3, dir: THREE.Vector3): number | null {
    let best: number | null = null;
    let bestD = Infinity;
    const ray = new THREE.Ray(origin, dir.clone().normalize());
    for (const h of this.highlighted) {
      const p = this.vis(h.move.color, h.move.pawn);
      for (const pt of [p.pos, h.ghost]) {
        const w = new THREE.Vector3(pt.x, pt.y + PAWN_HEIGHT * 0.5, pt.z).applyMatrix4(this.boardRoot.matrixWorld);
        const d = ray.distanceToPoint(w);
        if (d < 0.03 && d < bestD) {
          bestD = d;
          best = h.move.pawn;
        }
      }
    }
    return best;
  }

  // ---------------------------------------------------------------- photo (lancer de rayons)

  /**
   * Copie de la scène pour le lancer de rayons (three-gpu-pathtracer) : objets opaques visibles,
   * pions instanciés dépliés en maillages (avec leur teinte propre), lumière principale et
   * environnement photographié équirectangulaire. Les décalques (ombres de contact, halos,
   * pions fantômes, auréole) sont omis : les ombres y sont calculées pour de vrai.
   * Renvoie null tant que l'environnement photographié n'est pas chargé.
   */
  buildPhotoScene(aspect: number): { scene: THREE.Scene; camera: THREE.PerspectiveCamera } | null {
    if (!this.hdrEquirect || this.xrActive) return null;
    const scene = new THREE.Scene();
    scene.environment = this.hdrEquirect;
    scene.environmentRotation.copy(this.scene.environmentRotation);
    scene.environmentIntensity = this.scene.environmentIntensity;
    scene.background = this.hdrEquirect;
    scene.backgroundRotation.copy(this.scene.backgroundRotation);
    scene.backgroundBlurriness = this.scene.backgroundBlurriness;
    scene.backgroundIntensity = this.scene.backgroundIntensity;
    this.scene.updateMatrixWorld(true);
    const place = (o: THREE.Object3D, m: THREE.Matrix4) => {
      o.matrixAutoUpdate = false;
      o.matrix.copy(m);
      scene.add(o);
    };
    const m = new THREE.Matrix4();
    const c = new THREE.Color();
    this.world.traverseVisible((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mat = mesh.material as THREE.Material;
      if (Array.isArray(mat) || mat.transparent) return;
      const im = o as THREE.InstancedMesh;
      if (im.isInstancedMesh) {
        for (let i = 0; i < im.count; i++) {
          im.getMatrixAt(i, m);
          let instMat = mat;
          if (im.instanceColor) {
            im.getColorAt(i, c);
            instMat = (mat as THREE.MeshPhysicalMaterial).clone();
            instMat.userData.photoCopy = true;
            (instMat as THREE.MeshPhysicalMaterial).color.multiply(c);
          }
          place(new THREE.Mesh(im.geometry, instMat), m.premultiply(im.matrixWorld));
        }
      } else place(new THREE.Mesh(mesh.geometry, mat), mesh.matrixWorld.clone());
    });
    if (this.key) {
      const k = this.key.clone();
      k.position.setFromMatrixPosition(this.key.matrixWorld);
      k.target = new THREE.Object3D();
      k.target.position.setFromMatrixPosition(this.key.target.matrixWorld);
      scene.add(k, k.target);
    }
    const camera = this.camera.clone();
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    return { scene, camera };
  }

  /** Prêt pour le lancer de rayons (environnement photographié chargé). */
  get photoReady() {
    return !!this.hdrEquirect && !this.xrActive;
  }

  /** Empreinte de ce que montre la scène (pions, orientation du plateau) pour le cache des photos. */
  layoutSignature(): string {
    let h = 2166136261;
    const str = this.pawns.map((p) => `${p.color}${p.index}:${p.pos.x.toFixed(1)},${p.pos.z.toFixed(1)}`).join('|') + '|' + this.boardAngle.toFixed(2) + '|' + this.quality.tier;
    for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
    return (h >>> 0).toString(36);
  }

  get dieObject() {
    return this.die;
  }
}
