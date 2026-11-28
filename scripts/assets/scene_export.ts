/**
 * Exporte la scène statique pour le précalcul Blender : cotes (dims.json) et maillages exacts du jeu
 * (plateau.obj, piste.obj), construits par les mêmes fonctions que le rendu (src/render/shapes.ts).
 * Usage : npx tsx scripts/assets/scene_export.ts <dossier>
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BufferGeometry } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BOARD_SIZE, BOARD_THICKNESS, DICE_TRAY, TABLE_EXTENT, TRAY_EDGE_RADIUS, TRAY_WALL } from '../../src/core/layout';
import { boardBodyGeometry, trayBaseGeometry, trayFrameGeometry } from '../../src/render/shapes';

/** OBJ en repère three.js (y vers le haut) : l'import de Blender le convertit (z vers le haut). */
function toObj(name: string, g: BufferGeometry): string {
  const p = g.attributes.position;
  const lines = [`o ${name}`];
  for (let i = 0; i < p.count; i++) lines.push(`v ${p.getX(i).toFixed(5)} ${p.getY(i).toFixed(5)} ${p.getZ(i).toFixed(5)}`);
  const idx = g.index;
  const n = idx ? idx.count : p.count;
  for (let i = 0; i < n; i += 3) {
    const [a, b, c] = idx ? [idx.getX(i), idx.getX(i + 1), idx.getX(i + 2)] : [i, i + 1, i + 2];
    lines.push(`f ${a + 1} ${b + 1} ${c + 1}`);
  }
  return lines.join('\n') + '\n';
}

const out = process.argv[2];
if (!out) throw new Error('usage : scene_export.ts <dossier>');
mkdirSync(out, { recursive: true });
const flat = (g: BufferGeometry) => (g.index ? g.toNonIndexed() : g);
const strip = (g: BufferGeometry) => {
  for (const k of Object.keys(g.attributes)) if (k !== 'position') g.deleteAttribute(k);
  return g;
};
writeFileSync(join(out, 'plateau.obj'), toObj('plateau', boardBodyGeometry()));
writeFileSync(join(out, 'piste.obj'), toObj('piste', mergeGeometries([strip(flat(trayFrameGeometry())), strip(flat(trayBaseGeometry()))])!));
writeFileSync(
  join(out, 'dims.json'),
  JSON.stringify({ table: { extent: TABLE_EXTENT }, board: { size: BOARD_SIZE, thickness: BOARD_THICKNESS }, tray: { ...DICE_TRAY, wall: TRAY_WALL, edgeRadius: TRAY_EDGE_RADIUS } }, null, 1),
);
console.log('scène exportée dans', out);
