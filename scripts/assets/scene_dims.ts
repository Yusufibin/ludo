/** Cotes de la scène statique pour le précalcul Blender (source unique : src/core/layout.ts). */
import { BOARD_EDGE_RADIUS, BOARD_SIZE, BOARD_THICKNESS, DICE_TRAY, TABLE_EXTENT, TRAY_EDGE_RADIUS, TRAY_WALL } from '../../src/core/layout';

console.log(
  JSON.stringify(
    {
      unit: 'cm, repère three.js (y vers le haut)',
      table: { extent: TABLE_EXTENT },
      board: { size: BOARD_SIZE, thickness: BOARD_THICKNESS, edgeRadius: BOARD_EDGE_RADIUS },
      tray: { ...DICE_TRAY, wall: TRAY_WALL, edgeRadius: TRAY_EDGE_RADIUS },
    },
    null,
    1,
  ),
);
