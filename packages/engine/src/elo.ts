import { ELO_K_FACTOR, MIN_ELO } from '@metropolis/shared';

export interface EloParticipant {
  id: string;
  rating: number;
  /** 1-based final match rank (lower is better; equal values are treated as a tie). */
  placement: number;
}

export interface EloUpdateResult {
  id: string;
  previousRating: number;
  newRating: number;
  delta: number;
}

export interface EloOptions {
  kFactor?: number;
  minRating?: number;
}

/**
 * Deterministic pairwise multi-player Elo calculation (2..6 players).
 * Scales the K-factor by 1 / (N - 1) so rating swings remain consistent
 * across 2-player duels and 3-4+ player public matches.
 */
export function calculateMultiplayerElo(
  participants: readonly EloParticipant[],
  options: EloOptions = {},
): EloUpdateResult[] {
  const minRating = options.minRating ?? MIN_ELO;
  const kFactor = options.kFactor ?? ELO_K_FACTOR;

  if (participants.length === 0) {
    return [];
  }

  if (participants.length === 1) {
    const only = participants[0]!;
    const rating = Math.max(minRating, Math.round(only.rating));
    return [
      {
        id: only.id,
        previousRating: rating,
        newRating: rating,
        delta: 0,
      },
    ];
  }

  const pairK = kFactor / (participants.length - 1);

  return participants.map((player, i) => {
    const previousRating = Math.max(minRating, Math.round(player.rating));
    let scoreDeltaSum = 0;

    for (let j = 0; j < participants.length; j += 1) {
      if (i === j) continue;
      const opponent = participants[j]!;
      const opponentRating = Math.max(minRating, Math.round(opponent.rating));
      const expected = 1 / (1 + 10 ** ((opponentRating - previousRating) / 400));
      const actual =
        player.placement < opponent.placement
          ? 1
          : player.placement > opponent.placement
            ? 0
            : 0.5;
      scoreDeltaSum += actual - expected;
    }

    const newRating = Math.max(minRating, Math.round(previousRating + pairK * scoreDeltaSum));
    return {
      id: player.id,
      previousRating,
      newRating,
      delta: newRating - previousRating,
    };
  });
}
