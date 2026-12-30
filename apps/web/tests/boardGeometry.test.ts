import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeTileRects, findTileAtPoint } from '../src/components/boardGeometry.ts';

describe('boardGeometry', () => {
  const boardSize = 940;
  const rects = computeTileRects(boardSize);

  it('computes 32 perimeter tiles with 4 corners and 7 tiles per side', () => {
    assert.equal(rects.length, 32);
    const corners = rects.filter((r) => r.side === 'corner').map((r) => r.index);
    assert.deepEqual(corners, [0, 8, 16, 24]);

    assert.equal(rects.filter((r) => r.side === 'bottom').length, 7);
    assert.equal(rects.filter((r) => r.side === 'left').length, 7);
    assert.equal(rects.filter((r) => r.side === 'top').length, 7);
    assert.equal(rects.filter((r) => r.side === 'right').length, 7);
  });

  it('detects hits at the center of every tile', () => {
    for (const rect of rects) {
      const hit = findTileAtPoint(rects, rect.x + rect.w / 2, rect.y + rect.h / 2);
      assert.equal(hit, rect.index);
    }
  });

  it('returns null for center hub clicks and out-of-bounds coordinates', () => {
    assert.equal(findTileAtPoint(rects, boardSize / 2, boardSize / 2), null);
    assert.equal(findTileAtPoint(rects, -10, 50), null);
    assert.equal(findTileAtPoint(rects, boardSize + 10, boardSize / 2), null);
    assert.equal(findTileAtPoint([], 100, 100), null);
  });
});
