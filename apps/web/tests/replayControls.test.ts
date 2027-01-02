import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  advancePlaybackIndex,
  clampReplayIndex,
  formatReplayStepLabel,
  stepReplayIndex,
} from '../src/utils/replayControls.ts';

describe('replayControls', () => {
  it('clamps out-of-range and non-finite frame indices safely', () => {
    assert.equal(clampReplayIndex(-5, 10), 0);
    assert.equal(clampReplayIndex(25, 10), 9);
    assert.equal(clampReplayIndex(3.8, 10), 3);
    assert.equal(clampReplayIndex(Number.NaN, 10), 0);
    assert.equal(clampReplayIndex(2, 0), 0);
  });

  it('steps forward and backward within frame bounds', () => {
    assert.equal(stepReplayIndex(0, -1, 5), 0);
    assert.equal(stepReplayIndex(1, 1, 5), 2);
    assert.equal(stepReplayIndex(4, 1, 5), 4);
    assert.equal(stepReplayIndex(2, -1, 5), 1);
  });

  it('advances autoplay and signals completion at the final frame', () => {
    assert.deepEqual(advancePlaybackIndex(0, 3), { nextIndex: 1, finished: false });
    assert.deepEqual(advancePlaybackIndex(1, 3), { nextIndex: 2, finished: true });
    assert.deepEqual(advancePlaybackIndex(2, 3), { nextIndex: 2, finished: true });
    assert.deepEqual(advancePlaybackIndex(0, 1), { nextIndex: 0, finished: true });
  });

  it('formats step counter and round label cleanly', () => {
    assert.equal(formatReplayStepLabel(0, 7, 1), 'Paso 0/6 · Ronda 1');
    assert.equal(formatReplayStepLabel(6, 7, 4), 'Paso 6/6 · Ronda 4');
  });
});
