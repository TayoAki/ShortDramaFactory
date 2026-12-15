/** The free canvas, shared by the editor and the shared page so both lay a board out the same way. */
export const CARD = 232, CELL_X = 256, CELL_Y = 720, NOTE_H = 150, COLS = 5;
export type Pos = { x: number; y: number };
/** Where a card with no place of its own sits: on a grid, by its position in reading order. */
export const autoPos = (seq: number): Pos => ({ x: 24 + (seq % COLS) * CELL_X, y: 24 + Math.floor(seq / COLS) * CELL_Y });
/** The dashed arrow from one shot's picture to the next, cut short at the edge of the next card so the arrowhead shows. */
export function arrow(from: Pos, to: Pos) {
  const a = { x: from.x + CARD / 2, y: from.y + 220 }, b = { x: to.x + CARD / 2, y: to.y + 220 };
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
  const cut = Math.min(len / 2, Math.abs(dx) * 220 > Math.abs(dy) * (CARD / 2) ? ((CARD / 2 + 6) * len) / Math.abs(dx) : (226 * len) / Math.abs(dy || 1));
  return { x1: a.x, y1: a.y, x2: b.x - (dx / len) * cut, y2: b.y - (dy / len) * cut };
}
