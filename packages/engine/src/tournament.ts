import {
  DEFAULT_GLOBAL_EVENTS_EVERY_ROUNDS,
  DEFAULT_TOURNAMENT_ELIMINATION_ROUNDS,
  FAST_ROOM_CONFIG,
  GLOBAL_MARKET_EVENTS,
  MAX_PLAYERS,
  MIN_PLAYERS,
  type GlobalMarketEventDefinition,
  type RoomConfig,
  type TournamentMatch,
  type TournamentParticipant,
  type TournamentRound,
  type TournamentState,
} from '@metropolis/shared';
import { createSeededRng, shuffleWithRng } from './rng.js';

export interface CreateTournamentOptions {
  id: string;
  name: string;
  participants: Array<{ id: string; name: string }>;
  groupSize?: number;
  globalEventsEveryRounds?: number | null;
  eliminationEveryRounds?: number | null;
  seed?: number;
  now?: number;
}

/**
 * Selects a global market event deterministically for a given match seed and round.
 */
export function selectDeterministicGlobalEvent(
  seed: number,
  round: number,
): GlobalMarketEventDefinition {
  const mixedSeed = (seed + Math.imul(round, 0x9e3779b1)) >>> 0;
  const rng = createSeededRng(mixedSeed);
  const index = Math.floor(rng() * GLOBAL_MARKET_EVENTS.length) % GLOBAL_MARKET_EVENTS.length;
  return GLOBAL_MARKET_EVENTS[index]!;
}

function roundLabel(roundNumber: number, totalRounds: number): string {
  const remaining = totalRounds - roundNumber;
  if (remaining === 0) return 'Final';
  if (remaining === 1) return 'Semifinales';
  if (remaining === 2) return 'Cuartos de Final';
  return `Ronda ${roundNumber}`;
}

function findMatch(
  tournament: TournamentState,
  matchId: string,
): TournamentMatch | undefined {
  for (const round of tournament.rounds) {
    for (const match of round.matches) {
      if (match.id === matchId) return match;
    }
  }
  return undefined;
}

function propagateAutoAdvances(tournament: TournamentState): void {
  let changed = true;
  while (changed) {
    changed = false;
    for (const round of tournament.rounds) {
      for (const match of round.matches) {
        if (match.status === 'completed') continue;

        const feeders = tournament.rounds
          .flatMap((r) => r.matches)
          .filter((m) => m.nextMatchId === match.id);

        const allFeedersCompleted = feeders.every((f) => f.status === 'completed');
        if (!allFeedersCompleted) continue;

        if (match.participantIds.length === 1) {
          const byeWinner = match.participantIds[0]!;
          match.winnerId = byeWinner;
          match.status = 'completed';
          if (match.nextMatchId) {
            const nextMatch = findMatch(tournament, match.nextMatchId);
            if (nextMatch && !nextMatch.participantIds.includes(byeWinner)) {
              nextMatch.participantIds.push(byeWinner);
            }
          } else {
            tournament.status = 'completed';
            tournament.championId = byeWinner;
          }
          changed = true;
        } else if (match.participantIds.length >= 2 && match.status === 'pending') {
          match.status = 'ready';
          changed = true;
        }
      }
    }
  }
}

/**
 * Creates a pure, deterministic single-elimination tournament bracket model.
 */
export function createTournamentBracket(
  options: CreateTournamentOptions,
): TournamentState {
  const now = options.now ?? Date.now();
  const seed = options.seed ?? now;
  const rng = createSeededRng(seed);

  const uniqueParticipants: Array<{ id: string; name: string }> = [];
  const seenIds = new Set<string>();
  for (const p of options.participants) {
    const id = p.id.trim();
    if (!id || seenIds.has(id)) {
      throw new Error(`Participante duplicado o inválido en torneo: "${p.id}".`);
    }
    seenIds.add(id);
    uniqueParticipants.push({ id, name: p.name.trim() || id });
  }

  if (uniqueParticipants.length < MIN_PLAYERS) {
    throw new Error(`Un torneo requiere al menos ${MIN_PLAYERS} participantes.`);
  }

  const rawGroupSize =
    typeof options.groupSize === 'number' && Number.isFinite(options.groupSize)
      ? options.groupSize
      : MIN_PLAYERS;
  const groupSize = Math.max(MIN_PLAYERS, Math.min(4, Math.floor(rawGroupSize)));

  const shuffled = shuffleWithRng(uniqueParticipants, rng);
  const participants: TournamentParticipant[] = shuffled.map((p, idx) => ({
    id: p.id,
    name: p.name,
    seed: idx + 1,
    eliminatedInRound: null,
  }));

  const rounds: TournamentRound[] = [];
  let roundNumber = 1;

  // Build round 1 matches directly from seeded participants
  const round1Matches: TournamentMatch[] = [];
  for (let i = 0; i < participants.length; i += groupSize) {
    const slice = participants.slice(i, i + groupSize).map((p) => p.id);
    const matchNumber = round1Matches.length + 1;
    round1Matches.push({
      id: `tm_r${roundNumber}_m${matchNumber}`,
      roundNumber,
      matchNumber,
      participantIds: slice,
      winnerId: null,
      nextMatchId: null,
      status: slice.length >= 2 ? 'ready' : 'pending',
    });
  }
  rounds.push({
    roundNumber,
    label: '',
    matches: round1Matches,
  });
  let currentSlotCount = round1Matches.length;

  // Build subsequent elimination rounds until reaching 1 final match
  while (currentSlotCount > 1) {
    const prevMatches = rounds[rounds.length - 1]!.matches;
    roundNumber += 1;
    const nextMatches: TournamentMatch[] = [];
    const totalNext = Math.ceil(prevMatches.length / groupSize);

    for (let m = 0; m < totalNext; m += 1) {
      const matchNumber = m + 1;
      const matchId = `tm_r${roundNumber}_m${matchNumber}`;
      nextMatches.push({
        id: matchId,
        roundNumber,
        matchNumber,
        participantIds: [],
        winnerId: null,
        nextMatchId: null,
        status: 'pending',
      });

      const start = m * groupSize;
      const end = Math.min(prevMatches.length, start + groupSize);
      for (let prevIdx = start; prevIdx < end; prevIdx += 1) {
        prevMatches[prevIdx]!.nextMatchId = matchId;
      }
    }

    rounds.push({
      roundNumber,
      label: '',
      matches: nextMatches,
    });
    currentSlotCount = nextMatches.length;
  }

  const totalRounds = rounds.length;
  for (const round of rounds) {
    round.label = roundLabel(round.roundNumber, totalRounds);
  }

  const globalEventsEveryRounds =
    options.globalEventsEveryRounds === undefined
      ? DEFAULT_GLOBAL_EVENTS_EVERY_ROUNDS
      : options.globalEventsEveryRounds;
  const eliminationEveryRounds =
    options.eliminationEveryRounds === undefined
      ? DEFAULT_TOURNAMENT_ELIMINATION_ROUNDS
      : options.eliminationEveryRounds;

  const state: TournamentState = {
    id: options.id,
    name: options.name.trim() || 'Torneo Metrópolis',
    status: 'active',
    groupSize,
    globalEventsEveryRounds,
    eliminationEveryRounds,
    seed,
    participants,
    rounds,
    championId: null,
    createdAt: now,
    updatedAt: now,
  };

  propagateAutoAdvances(state);
  return state;
}

/**
 * Records the authoritative winner of a ready tournament match and advances the bracket.
 */
export function recordTournamentMatchResult(
  originalTournament: TournamentState,
  matchId: string,
  winnerId: string,
  now = Date.now(),
): TournamentState {
  if (originalTournament.status === 'completed') {
    throw new Error('El torneo ya ha finalizado.');
  }

  const tournament = structuredClone(originalTournament);
  const match = findMatch(tournament, matchId);
  if (!match) {
    throw new Error(`Encuentro "${matchId}" no encontrado en el torneo.`);
  }
  if (match.status !== 'ready') {
    throw new Error(`El encuentro "${matchId}" no está listo para registrar resultado (estado: ${match.status}).`);
  }
  if (!match.participantIds.includes(winnerId)) {
    throw new Error(`El ganador "${winnerId}" no pertenece al encuentro "${matchId}".`);
  }

  match.winnerId = winnerId;
  match.status = 'completed';

  for (const pid of match.participantIds) {
    if (pid === winnerId) continue;
    const participant = tournament.participants.find((p) => p.id === pid);
    if (participant && participant.eliminatedInRound === null) {
      participant.eliminatedInRound = match.roundNumber;
    }
  }

  if (match.nextMatchId) {
    const nextMatch = findMatch(tournament, match.nextMatchId);
    if (nextMatch && !nextMatch.participantIds.includes(winnerId)) {
      nextMatch.participantIds.push(winnerId);
    }
  } else {
    tournament.status = 'completed';
    tournament.championId = winnerId;
  }

  propagateAutoAdvances(tournament);
  tournament.updatedAt = now;
  return tournament;
}

/**
 * Builds a deterministic RoomConfig tailored for a tournament match.
 */
export function getTournamentRoomConfig(
  tournament: TournamentState,
  baseConfig?: Partial<RoomConfig>,
): RoomConfig {
  return {
    ...FAST_ROOM_CONFIG,
    ...baseConfig,
    maxPlayers: Math.max(MIN_PLAYERS, Math.min(MAX_PLAYERS, tournament.groupSize)),
    tournamentMode: true,
    globalEventsEveryRounds: tournament.globalEventsEveryRounds,
    tournamentEliminationEveryRounds: tournament.eliminationEveryRounds,
  };
}
