export interface TileRect {
  index: number;
  x: number;
  y: number;
  w: number;
  h: number;
  side: 'bottom' | 'left' | 'top' | 'right' | 'corner';
}

export function computeTileRects(boardSize: number): TileRect[] {
  const unit = boardSize / 9.4;
  const corner = unit * 1.2;
  const rects: TileRect[] = new Array(32);

  // Corner 0: Bottom-right (Punto Cero)
  rects[0] = { index: 0, x: boardSize - corner, y: boardSize - corner, w: corner, h: corner, side: 'corner' };
  // Bottom edge: 1..7 (right to left)
  for (let i = 1; i <= 7; i++) {
    rects[i] = {
      index: i,
      x: boardSize - corner - i * unit,
      y: boardSize - corner,
      w: unit,
      h: corner,
      side: 'bottom',
    };
  }
  // Corner 8: Bottom-left (Auditoría Fiscal)
  rects[8] = { index: 8, x: 0, y: boardSize - corner, w: corner, h: corner, side: 'corner' };
  // Left edge: 9..15 (bottom to top)
  for (let i = 9; i <= 15; i++) {
    const step = i - 8;
    rects[i] = {
      index: i,
      x: 0,
      y: boardSize - corner - step * unit,
      w: corner,
      h: unit,
      side: 'left',
    };
  }
  // Corner 16: Top-left (Plaza Cívica)
  rects[16] = { index: 16, x: 0, y: 0, w: corner, h: corner, side: 'corner' };
  // Top edge: 17..23 (left to right)
  for (let i = 17; i <= 23; i++) {
    const step = i - 16;
    rects[i] = {
      index: i,
      x: corner + (step - 1) * unit,
      y: 0,
      w: unit,
      h: corner,
      side: 'top',
    };
  }
  // Corner 24: Top-right (Citación Fiscal)
  rects[24] = { index: 24, x: boardSize - corner, y: 0, w: corner, h: corner, side: 'corner' };
  // Right edge: 25..31 (top to bottom)
  for (let i = 25; i <= 31; i++) {
    const step = i - 24;
    rects[i] = {
      index: i,
      x: boardSize - corner,
      y: corner + (step - 1) * unit,
      w: corner,
      h: unit,
      side: 'right',
    };
  }

  return rects;
}

export function findTileAtPoint(rects: readonly TileRect[], x: number, y: number): number | null {
  for (const rect of rects) {
    if (x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h) {
      return rect.index;
    }
  }
  return null;
}
