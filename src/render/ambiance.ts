/**
 * Ambiances : éclairage d'environnement (HDRI procédurale préfiltrée par PMREM),
 * lumière principale unique avec ombres, table et fond flou.
 */
import * as THREE from 'three';

export type AmbianceId = 'salon' | 'terrasse' | 'cafe';

export interface Panel {
  /** Direction (sera normalisée) depuis le centre. */
  dir: [number, number, number];
  w: number;
  h: number;
  color: string;
  intensity: number;
  round?: boolean;
}

export interface AmbianceDef {
  id: AmbianceId;
  label: string;
  sky: { top: string; horizon: string; bottom: string; intensity: number };
  panels: Panel[];
  envIntensity: number;
  key: { kind: 'dir' | 'spot'; color: string; intensity: number; from: [number, number, number] };
  table: 'linen' | 'wood' | 'darkwood';
  /** Environnement photographié (public/assets/hdri/<id>.hdr) et luminance moyenne visée. */
  hdr: { file: string; targetLum: number; minElevation: number };
  exposure: number;
  blur: number;
  lamp: boolean;
}

export const AMBIANCES: Record<AmbianceId, AmbianceDef> = {
  salon: {
    id: 'salon',
    label: 'Salon, fin d’après-midi',
    sky: { top: '#e9dccb', horizon: '#a88a6c', bottom: '#4a3526', intensity: 0.55 },
    panels: [
      { dir: [-1, 0.45, -0.4], w: 70, h: 90, color: '#fff1dc', intensity: 9 },
      { dir: [0.9, 0.3, 0.6], w: 18, h: 18, color: '#ffc985', intensity: 3, round: true },
      { dir: [0, 1, 0], w: 60, h: 60, color: '#f3e7d6', intensity: 0.8 },
    ],
    envIntensity: 0.55,
    key: { kind: 'dir', color: '#ffdcae', intensity: 3.4, from: [-60, 48, -30] },
    table: 'linen',
    hdr: { file: 'salon', targetLum: 0.42, minElevation: 0.55 },
    exposure: 0.92,
    blur: 0.55,
    lamp: false,
  },
  terrasse: {
    id: 'terrasse',
    label: 'Terrasse au coucher du soleil',
    sky: { top: '#4c6a9a', horizon: '#f2a066', bottom: '#5d4a35', intensity: 1.0 },
    panels: [
      { dir: [0.9, 0.16, -0.5], w: 22, h: 22, color: '#ffb46b', intensity: 30, round: true },
      { dir: [0.9, 0.12, -0.5], w: 120, h: 30, color: '#ff9a5a', intensity: 2.2 },
    ],
    envIntensity: 0.9,
    key: { kind: 'dir', color: '#ffb072', intensity: 3.4, from: [75, 26, -40] },
    table: 'wood',
    hdr: { file: 'terrasse', targetLum: 0.5, minElevation: 0.62 }, // soleil bas mais pas rasant : ombres des pions longues sans devenir des stries
    exposure: 1.05,
    blur: 0.45,
    lamp: false,
  },
  cafe: {
    id: 'cafe',
    label: 'Café la nuit',
    sky: { top: '#1a120c', horizon: '#2a1c12', bottom: '#0c0806', intensity: 0.5 },
    panels: [
      // Abat-jour vu du dessous : large et diffus (un disque petit et intense laissait une tache dans le vernis).
      { dir: [0, 1, 0], w: 34, h: 34, color: '#ffd08a', intensity: 3.5, round: true },
      { dir: [-0.8, 0.2, -0.6], w: 10, h: 10, color: '#ffb060', intensity: 5, round: true },
      { dir: [0.7, 0.15, -0.7], w: 8, h: 8, color: '#ff9c50', intensity: 4, round: true },
      { dir: [0.5, 0.25, 0.8], w: 30, h: 14, color: '#d07a3c', intensity: 1.6 },
    ],
    envIntensity: 0.6,
    key: { kind: 'spot', color: '#ffcf8f', intensity: 5.5, from: [4, 75, 6] },
    table: 'darkwood',
    hdr: { file: 'cafe', targetLum: 0.22, minElevation: 0.5 },
    exposure: 1.1,
    blur: 0.5,
    lamp: true,
  },
};

/** Construit la scène d'environnement à préfiltrer. */
function envScene(def: AmbianceDef): THREE.Scene {
  const s = new THREE.Scene();
  const geo = new THREE.SphereGeometry(100, 48, 24);
  const top = new THREE.Color(def.sky.top);
  const hor = new THREE.Color(def.sky.horizon);
  const bot = new THREE.Color(def.sky.bottom);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { top: { value: top }, hor: { value: hor }, bot: { value: bot }, k: { value: def.sky.intensity } },
    vertexShader: `varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0);} `,
    fragmentShader: `uniform vec3 top; uniform vec3 hor; uniform vec3 bot; uniform float k; varying vec3 vP;
      void main(){ float y = vP.y; vec3 c = y > 0.0 ? mix(hor, top, pow(y, 0.6)) : mix(hor, bot, pow(-y, 0.4));
      gl_FragColor = vec4(c * k, 1.0); }`,
  });
  s.add(new THREE.Mesh(geo, mat));
  for (const p of def.panels) {
    const g = p.round ? new THREE.CircleGeometry(p.w / 2, 24) : new THREE.PlaneGeometry(p.w, p.h);
    const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(p.color).multiplyScalar(p.intensity), side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(g, m);
    const d = new THREE.Vector3(...p.dir).normalize();
    mesh.position.copy(d.multiplyScalar(90));
    mesh.lookAt(0, 0, 0);
    s.add(mesh);
  }
  return s;
}

export function buildEnvironment(renderer: THREE.WebGLRenderer, def: AmbianceDef): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const scene = envScene(def);
  const rt = pmrem.fromScene(scene, 0.02);
  pmrem.dispose();
  scene.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  });
  return rt.texture;
}

/** Suspension du café (abat-jour + ampoule). */
export function makeLamp(): THREE.Group {
  const g = new THREE.Group();
  const shade = new THREE.Mesh(
    new THREE.ConeGeometry(9, 7, 32, 1, true),
    new THREE.MeshStandardMaterial({ color: '#2b3a2e', metalness: 0.6, roughness: 0.35, side: THREE.DoubleSide }),
  );
  shade.position.y = 3.5;
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(2.2, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffd9a0').multiplyScalar(4) }));
  bulb.position.y = 0.8;
  const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 80, 6), new THREE.MeshBasicMaterial({ color: '#111' }));
  cord.position.y = 47;
  g.add(shade, bulb, cord);
  g.traverse((o) => ((o as THREE.Mesh).castShadow = false));
  return g;
}

/** Environnement préfiltré à partir d'un HDR photographié. */
export function buildEnvironmentFromHDR(renderer: THREE.WebGLRenderer, hdr: THREE.Texture): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromEquirectangular(hdr);
  pmrem.dispose();
  return rt.texture;
}
