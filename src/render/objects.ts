/** Géométries et matériaux des objets de la scène. */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BOARD_EDGE_RADIUS, BOARD_SIZE, BOARD_THICKNESS, DICE_TRAY, PAWN_HEIGHT, PAWN_RADIUS, TABLE_EXTENT, TRAY_EDGE_RADIUS, TRAY_WALL } from '../core/layout';
import { Color } from '../core/types';
import { DIE_SIZE } from '../physics/constants';
import {
  DARK_OAK,
  makeBoardMaps,
  makeDiceMaps,
  makeFeltMaps,
  makeLinenMaps,
  makeTableAO,
  makeWoodMaps,
  OAK,
  PIGMENTS,
  WALNUT,
  makeRingStain,
  clearcoatDetail,
  toTexture,
  makeCanvas,
} from './textures';
import { imageTexture, Scans, TableScan } from './assets';

export { TABLE_EXTENT };
export const PAWN_TOP_RADIUS = 0.3;

/**
 * Éclairage indirect précalculé dans Blender (scripts/assets/bake_lighting.py) : part de la lumière
 * d'environnement qui atteint la table et le feutre de la piste. Une seule composante (R8) :
 * en 1024 px, la même mémoire graphique que l'ancienne occlusion peinte en 512 px RGBA.
 * L'image a sa ligne 0 au fond de la table (z = -extent/2) ; la texture, au premier plan (v = 0).
 */
export function makeBakedAO(img: CanvasImageSource, size: number): THREE.DataTexture {
  const [c, ctx] = makeCanvas(size);
  ctx.drawImage(img, 0, 0, size, size);
  const rgba = ctx.getImageData(0, 0, size, size).data;
  const r = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) {
    const src = (size - 1 - y) * size * 4;
    for (let x = 0; x < size; x++) r[y * size + x] = rgba[src + x * 4];
  }
  c.width = c.height = 0;
  const t = new THREE.DataTexture(r, size, size, THREE.RedFormat, THREE.UnsignedByteType);
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** Coordonnées dans la texture d'éclairage de la table (repère monde, xz → uv), pour le canal uv1. */
function tableUV1(geo: THREE.BufferGeometry, offsetX: number, offsetZ: number) {
  const p = geo.attributes.position;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    uv[i * 2] = (p.getX(i) + offsetX + TABLE_EXTENT / 2) / TABLE_EXTENT;
    uv[i * 2 + 1] = (TABLE_EXTENT / 2 - (p.getZ(i) + offsetZ)) / TABLE_EXTENT;
  }
  geo.setAttribute('uv1', new THREE.BufferAttribute(uv, 2));
}

/** Pose l'éclairage précalculé sur la table et sur le feutre de la piste (même texture). */
export function applyBakedAO(table: THREE.Mesh | null, tray: THREE.Group, ao: THREE.Texture) {
  if (table) {
    const m = table.material as THREE.MeshPhysicalMaterial;
    if (m.aoMap !== ao) m.aoMap?.dispose();
    m.aoMap = ao;
    m.needsUpdate = true;
  }
  const floor = tray.children[1] as THREE.Mesh;
  const fm = floor.material as THREE.MeshPhysicalMaterial;
  fm.aoMap = ao;
  fm.aoMap.channel = 1;
  fm.aoMapIntensity = 1;
  fm.needsUpdate = true;
}

export function makeTable(kind: 'linen' | 'wood' | 'darkwood', texSize: number, bakedAO: THREE.Texture | null = null): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(TABLE_EXTENT, TABLE_EXTENT);
  geo.rotateX(-Math.PI / 2);
  geo.setAttribute('uv1', geo.attributes.uv.clone());
  const maps =
    kind === 'linen' ? makeLinenMaps(texSize) : makeWoodMaps(texSize, kind === 'wood' ? OAK : DARK_OAK, 21, 5);
  const rep = kind === 'linen' ? 10 : 4;
  for (const t of [maps.map, maps.normalMap]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(rep, rep);
  }
  // Occlusion peinte en attendant l'éclairage précalculé (premier écran, hors ligne).
  const ao =
    bakedAO ??
    makeTableAO(512, TABLE_EXTENT, [
      { x: 0, z: 0, w: BOARD_SIZE, d: BOARD_SIZE },
      { x: DICE_TRAY.cx, z: DICE_TRAY.cz, w: DICE_TRAY.halfX * 2 + 3, d: DICE_TRAY.halfZ * 2 + 3 },
    ]);
  ao.channel = 1;
  const mat = new THREE.MeshPhysicalMaterial({
    map: maps.map,
    normalMap: maps.normalMap,
    normalScale: new THREE.Vector2(0.6, 0.6),
    aoMap: ao,
    aoMapIntensity: 1,
    roughness: kind === 'linen' ? 0.92 : 0.6,
    sheen: kind === 'linen' ? 0.5 : 0,
    sheenRoughness: 0.8,
    sheenColor: new THREE.Color('#ffffff'),
    clearcoat: kind === 'linen' ? 0 : 0.25,
    clearcoatRoughness: 0.4,
  });
  const m = new THREE.Mesh(geo, mat);
  m.receiveShadow = true;
  m.name = 'table';
  return m;
}

/** Remplace la matière procédurale de la table par un scan (CC0). */
export function applyTableScan(table: THREE.Mesh, scan: TableScan, kind: 'linen' | 'wood' | 'darkwood') {
  const mat = table.material as THREE.MeshPhysicalMaterial;
  const rep = TABLE_EXTENT / scan.tileCm;
  for (const k of ['map', 'normalMap', 'roughnessMap'] as const) mat[k]?.dispose();
  mat.map = imageTexture(scan.col, true, rep);
  mat.normalMap = imageTexture(scan.nor, false, rep);
  mat.roughnessMap = imageTexture(scan.rough, false, rep);
  mat.normalScale.set(1, 1);
  // Vernis de table usé et satiné : un vernis brillant renverrait la suspension du café en tache éblouissante.
  mat.clearcoat = kind === 'darkwood' ? 0.25 : kind === 'wood' ? 0.1 : 0;
  mat.clearcoatRoughness = 0.55;
  // Le scan de table vernie est très lisse : on le patine (la rugosité multiplie la carte).
  mat.roughness = kind === 'darkwood' ? 1.8 : 1;
  mat.specularIntensity = kind === 'darkwood' ? 0.5 : 1;
  mat.needsUpdate = true;
}

/**
 * Auréole d'un verre posé un jour sur la table (bois seulement) : un détail de vécu,
 * un seul petit décalque, rien en jeu.
 */
export function makeTableStain(): THREE.Mesh {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(8.5, 8.5).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: '#2a1a0e', alphaMap: makeRingStain(), transparent: true, opacity: 0.55, depthWrite: false }),
  );
  m.position.set(-15, 0.02, 43); // devant la piste de dés, dans le champ
  m.rotation.y = 0.7;
  m.renderOrder = 1;
  m.name = 'stain';
  return m;
}

export interface BoardObjects {
  group: THREE.Group;
  top: THREE.Mesh;
  topMaterial: THREE.MeshPhysicalMaterial;
  setResolution(size: number, normal: number): void;
  /** Passe aux bois scannés et aux imperfections du vernis. */
  applyScans(scans: Scans, size: number, normal: number): void;
}

export function makeBoard(initialSize: number, normalSize: number): BoardObjects {
  const group = new THREE.Group();
  const wood = makeWoodMaps(512, WALNUT, 31);
  const bodyMat = new THREE.MeshPhysicalMaterial({
    map: wood.map,
    normalMap: wood.normalMap,
    roughness: 0.45,
    clearcoat: 0.8,
    clearcoatRoughness: 0.12,
  });
  const body = new THREE.Mesh(new RoundedBoxGeometry(BOARD_SIZE, BOARD_THICKNESS, BOARD_SIZE, 3, BOARD_EDGE_RADIUS), bodyMat);
  body.position.y = BOARD_THICKNESS / 2;
  body.castShadow = true;
  body.receiveShadow = true;

  const inner = BOARD_SIZE - 0.9;
  const topGeo = new THREE.PlaneGeometry(inner, inner);
  topGeo.rotateX(-Math.PI / 2);
  const maps = makeBoardMaps(initialSize, normalSize);
  const topMaterial = new THREE.MeshPhysicalMaterial({
    map: maps.map,
    normalMap: maps.normalMap,
    normalScale: new THREE.Vector2(0.8, 0.8),
    aoMap: maps.aoMap,
    aoMapIntensity: 1,
    roughnessMap: maps.roughnessMap,
    roughness: 1,
    clearcoat: 0.9,
    clearcoatRoughness: 0.16, // vernis satiné : reflets nets mais sans point brûlé
    specularIntensity: 0.6,
  });
  const top = new THREE.Mesh(topGeo, topMaterial);
  top.position.y = BOARD_THICKNESS + 0.002;
  top.receiveShadow = true;
  top.name = 'boardTop';
  group.add(body, top);
  // Le plateau ne bouge jamais : on fige ses matrices.
  group.traverse((o) => {
    o.updateMatrix();
    o.matrixAutoUpdate = false;
  });

  let current = initialSize;
  let scanned: Scans | null = null;
  const rebuild = (size: number, normal: number) => {
    current = size;
    const m = makeBoardMaps(size, normal, scanned);
    for (const k of ['map', 'normalMap', 'aoMap', 'roughnessMap', 'clearcoatRoughnessMap'] as const) {
      topMaterial[k]?.dispose();
      topMaterial[k] = m[k];
    }
    // Avec la carte d'imperfections, la rugosité du vernis vient entièrement de la texture.
    topMaterial.clearcoatRoughness = m.clearcoatRoughnessMap ? 1 : 0.16;
    topMaterial.needsUpdate = true;
  };
  return {
    group,
    top,
    topMaterial,
    setResolution(size: number, normal: number) {
      if (size === current && (normal > 0) === !!topMaterial.normalMap) return;
      rebuild(size, normal);
    },
    applyScans(scans: Scans, size: number, normal: number) {
      scanned = scans;
      rebuild(size, normal);
      applyWalnut(bodyMat, scans, BOARD_SIZE);
    },
  };
}

/** Noyer scanné (CC0) pour les pièces massives : corps du plateau, cadre de la piste. */
export function applyWalnut(mat: THREE.MeshPhysicalMaterial, scans: Scans, sizeCm: number) {
  const rep = sizeCm / scans.walnut.widthCm;
  for (const k of ['map', 'normalMap', 'roughnessMap', 'clearcoatRoughnessMap'] as const) mat[k]?.dispose();
  mat.map = imageTexture(scans.walnut.col, true, rep);
  mat.normalMap = imageTexture(scans.walnut.nor, false, rep);
  mat.roughnessMap = imageTexture(scans.walnut.rough, false, rep);
  mat.roughness = 1;
  mat.clearcoatRoughnessMap = toTexture(clearcoatDetail(scans.imperfections, { base: 0.08, fp: 0.3, sc: 0.45, du: 0.1 }, 512), false, 1);
  mat.clearcoatRoughness = 1;
  mat.needsUpdate = true;
}

/** Piste de dés : cadre en noyer scanné, fond en feutre scanné (teinté vert). */
export function applyTrayScans(tray: THREE.Group, scans: Scans) {
  const frame = tray.children[0] as THREE.Mesh;
  const floor = tray.children[1] as THREE.Mesh;
  applyWalnut(frame.material as THREE.MeshPhysicalMaterial, scans, 30);
  const fm = floor.material as THREE.MeshPhysicalMaterial;
  fm.map?.dispose();
  fm.normalMap?.dispose();
  fm.map = imageTexture(scans.felt.col, true, 1);
  fm.map.repeat.set(3, 1.4);
  fm.normalMap = imageTexture(scans.felt.nor, false, 1);
  fm.normalMap.repeat.set(3, 1.4);
  fm.color.set('#4f7a5c'); // multiplié par la luminance du feutre scanné
  fm.needsUpdate = true;
}

/** Piste de dés bordée : cadre en noyer et fond en feutre. */
export function makeTray(texSize: number): THREE.Group {
  const g = new THREE.Group();
  const t = DICE_TRAY;
  const wall = TRAY_WALL;
  const h = t.wallHeight + t.floorY;
  const parts: THREE.BufferGeometry[] = [];
  const add = (w: number, d: number, x: number, z: number) => {
    const b = new RoundedBoxGeometry(w, h, d, 2, TRAY_EDGE_RADIUS);
    b.translate(x, h / 2, z);
    parts.push(b);
  };
  add(t.halfX * 2 + wall * 2, wall, t.cx, t.cz - t.halfZ - wall / 2);
  add(t.halfX * 2 + wall * 2, wall, t.cx, t.cz + t.halfZ + wall / 2);
  add(wall, t.halfZ * 2, t.cx - t.halfX - wall / 2, t.cz);
  add(wall, t.halfZ * 2, t.cx + t.halfX + wall / 2, t.cz);
  const frameGeo = mergeGeometries(parts)!;
  const wood = makeWoodMaps(512, WALNUT, 41);
  const frame = new THREE.Mesh(
    frameGeo,
    new THREE.MeshPhysicalMaterial({ map: wood.map, normalMap: wood.normalMap, roughness: 0.45, clearcoat: 0.8, clearcoatRoughness: 0.15 }),
  );
  frame.castShadow = true;
  frame.receiveShadow = true;
  const felt = makeFeltMaps(Math.min(texSize, 512), '#2f4a3a');
  felt.map.wrapS = felt.map.wrapT = felt.normalMap.wrapS = felt.normalMap.wrapT = THREE.RepeatWrapping;
  felt.map.repeat.set(3, 1.4);
  felt.normalMap.repeat.set(3, 1.4);
  const floorGeo = new THREE.PlaneGeometry(t.halfX * 2, t.halfZ * 2);
  floorGeo.rotateX(-Math.PI / 2);
  const floor = new THREE.Mesh(
    floorGeo,
    new THREE.MeshPhysicalMaterial({
      map: felt.map,
      normalMap: felt.normalMap,
      roughness: 1,
      sheen: 1,
      sheenRoughness: 0.6,
      sheenColor: new THREE.Color('#9fbfa8'),
    }),
  );
  floor.position.set(t.cx, t.floorY, t.cz);
  tableUV1(floorGeo, t.cx, t.cz);
  floor.receiveShadow = true;
  const base = new THREE.Mesh(new THREE.BoxGeometry(t.halfX * 2, t.floorY, t.halfZ * 2), frame.material);
  base.position.set(t.cx, t.floorY / 2 - 0.01, t.cz);
  g.add(frame, floor, base);
  g.name = 'tray';
  return g;
}

/** Profil tourné d'un pion (cm). */
export function makePawnGeometry(): THREE.BufferGeometry {
  const R = PAWN_RADIUS;
  const H = PAWN_HEIGHT;
  const pts: THREE.Vector2[] = [];
  const raw: [number, number][] = [
    [0.0, 0.08],
    [R * 0.98, 0.08],
    [R, 0.16],
    [R * 0.97, 0.3],
    [R * 0.86, 0.4],
    [R * 0.66, 0.52],
    [R * 0.52, 0.72],
    [R * 0.42, 1.0],
    [R * 0.36, 1.3],
    [R * 0.38, 1.46],
    [R * 0.55, 1.52],
    [R * 0.56, 1.58],
    [R * 0.36, 1.66],
  ];
  for (const [x, y] of raw) pts.push(new THREE.Vector2(x, y));
  // Tête sphérique, tronquée en haut par un méplat (qui reçoit le motif gravé en option daltonisme).
  const hr = 0.44;
  const aTop = Math.acos(PAWN_TOP_RADIUS / hr);
  const hc = H - Math.sin(aTop) * hr;
  const a0 = -1.02;
  for (let i = 0; i <= 10; i++) {
    const a = a0 + (i / 10) * (aTop - a0);
    pts.push(new THREE.Vector2(Math.cos(a) * hr, hc + Math.sin(a) * hr));
  }
  pts.push(new THREE.Vector2(PAWN_TOP_RADIUS * 0.6, H));
  pts.push(new THREE.Vector2(0, H));
  const g = new THREE.LatheGeometry(pts, 32);
  g.computeVertexNormals();
  return g;
}

export function makeFeltBaseGeometry(): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(PAWN_RADIUS * 0.97, PAWN_RADIUS * 0.97, 0.09, 32).translate(0, 0.045, 0);
}

export function makePawnMaterial(c: Color, resin: boolean, transmission: boolean, clearcoatMap: THREE.Texture | null = null): THREE.MeshPhysicalMaterial {
  const color = new THREE.Color(PIGMENTS[c]);
  if (resin) {
    return new THREE.MeshPhysicalMaterial({
      color: color.clone().lerp(new THREE.Color('#ffffff'), 0.15),
      roughness: 0.12,
      clearcoat: 1,
      clearcoatRoughness: 0.05,
      transmission: transmission ? 0.65 : 0,
      thickness: 1.2,
      attenuationColor: color,
      attenuationDistance: 1.5,
      ior: 1.5,
      transparent: !transmission,
      opacity: transmission ? 1 : 0.92,
    });
  }
  return new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.38,
    clearcoat: 1,
    // Traces de doigts et micro-rayures du laqué (pions manipulés à chaque tour).
    clearcoatRoughness: clearcoatMap ? 1 : 0.1,
    clearcoatRoughnessMap: clearcoatMap,
    sheen: 0.15,
    sheenColor: color.clone().lerp(new THREE.Color('#ffffff'), 0.5),
  });
}

export function makeFeltMaterial(): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({ color: '#1f2a22', roughness: 1, sheen: 1, sheenRoughness: 0.5, sheenColor: new THREE.Color('#6d8a72') });
}

/** Dé en résine ivoire aux coins arrondis. Une seule matière grâce à l'atlas des faces. */
export function makeDie(faceRes: number, imperf: HTMLImageElement | null = null): THREE.Mesh {
  const geo = new RoundedBoxGeometry(DIE_SIZE, DIE_SIZE, DIE_SIZE, 4, 0.22);
  // Groupes de BoxGeometry : +x, -x, +y, -y, +z, -z → valeurs 2, 5, 1, 6, 3, 4 (opposées = 7).
  const values = [2, 5, 1, 6, 3, 4];
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  const idx = geo.index; // RoundedBoxGeometry est non indexée : les groupes portent sur les sommets.
  const done = new Set<number>();
  geo.groups.forEach((grp, gi) => {
    const v = values[gi];
    const col = (v - 1) % 3;
    const row = Math.floor((v - 1) / 3);
    for (let i = grp.start; i < grp.start + grp.count; i++) {
      const vi = idx ? idx.getX(i) : i;
      if (done.has(vi)) continue;
      done.add(vi);
      uv.setXY(vi, (col + uv.getX(vi)) / 3, 1 - (row + 1 - uv.getY(vi)) / 2);
    }
  });
  geo.clearGroups();
  const maps = makeDiceMaps(faceRes, imperf);
  const mat = new THREE.MeshPhysicalMaterial({
    map: maps.map,
    normalMap: maps.normalMap,
    roughnessMap: maps.roughnessMap,
    roughness: 1,
    clearcoat: 1,
    clearcoatRoughness: maps.clearcoatRoughnessMap ? 1 : 0.08,
    clearcoatRoughnessMap: maps.clearcoatRoughnessMap,
    sheen: 0.3,
    sheenColor: new THREE.Color('#fff6e0'),
  });
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = true;
  m.receiveShadow = true;
  m.name = 'die';
  return m;
}
