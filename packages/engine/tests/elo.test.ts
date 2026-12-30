import { describe, expect, it } from 'vitest';
import { DEFAULT_ELO, MIN_ELO } from '@metropolis/shared';
import { calculateMultiplayerElo } from '../src/index.js';

describe('@metropolis/engine calculateMultiplayerElo', () => {
  it('computes classic symmetric updates for 2 equal players', () => {
    const results = calculateMultiplayerElo([
      { id: 'alice', rating: DEFAULT_ELO, placement: 1 },
      { id: 'bob', rating: DEFAULT_ELO, placement: 2 },
    ]);

    expect(results).toEqual([
      { id: 'alice', previousRating: 1200, newRating: 1216, delta: 16 },
      { id: 'bob', previousRating: 1200, newRating: 1184, delta: -16 },
    ]);
  });

  it('awards higher delta for upsets and lower delta for expected wins', () => {
    const results = calculateMultiplayerElo([
      { id: 'underdog', rating: 1000, placement: 1 },
      { id: 'favorite', rating: 1400, placement: 2 },
    ]);

    expect(results[0]!.delta).toBeGreaterThan(25);
    expect(results[1]!.delta).toBeLessThan(-25);
    expect(results[0]!.delta + results[1]!.delta).toBe(0);
  });

  it('supports 4-player public match rankings deterministically', () => {
    const firstRun = calculateMultiplayerElo([
      { id: 'p1', rating: 1200, placement: 1 },
      { id: 'p2', rating: 1200, placement: 2 },
      { id: 'p3', rating: 1200, placement: 3 },
      { id: 'p4', rating: 1200, placement: 4 },
    ]);
    const secondRun = calculateMultiplayerElo([
      { id: 'p1', rating: 1200, placement: 1 },
      { id: 'p2', rating: 1200, placement: 2 },
      { id: 'p3', rating: 1200, placement: 3 },
      { id: 'p4', rating: 1200, placement: 4 },
    ]);

    expect(firstRun).toEqual(secondRun);
    expect(firstRun.map((r) => r.delta)).toEqual([16, 5, -5, -16]);
  });

  it('handles tied placements with 0.5 actual score and respects rating floor', () => {
    const tie = calculateMultiplayerElo([
      { id: 'p1', rating: 1200, placement: 1 },
      { id: 'p2', rating: 1200, placement: 1 },
    ]);
    expect(tie[0]!.delta).toBe(0);
    expect(tie[1]!.delta).toBe(0);

    const floor = calculateMultiplayerElo([
      { id: 'winner', rating: 1500, placement: 1 },
      { id: 'rookie', rating: MIN_ELO, placement: 2 },
    ]);
    expect(floor[1]!.newRating).toBe(MIN_ELO);
  });
});
