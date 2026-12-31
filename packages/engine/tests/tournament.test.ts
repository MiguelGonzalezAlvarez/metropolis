import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GLOBAL_EVENTS_EVERY_ROUNDS,
  DEFAULT_TOURNAMENT_ELIMINATION_ROUNDS,
  GLOBAL_MARKET_EVENTS,
  type GameState,
} from '@metropolis/shared';
import {
  applyAction,
  calculateRent,
  createGameState,
  createTournamentBracket,
  getTournamentRoomConfig,
  recordTournamentMatchResult,
  selectDeterministicGlobalEvent,
  type RngFn,
} from '../src/index.js';

function fixedDiceRng(faces: number[]): RngFn {
  let i = 0;
  return () => {
    const face = faces[i % faces.length] ?? 1;
    i += 1;
    return (face - 0.5) / 6;
  };
}

function advanceFullRound(state: GameState, nowBase: number): { state: GameState; events: string[] } {
  let working = state;
  const eventTypes: string[] = [];
  const activeCount = working.playerOrder.filter((id) => !working.players[id]!.isBankrupt).length;

  for (let i = 0; i < activeCount && working.phase !== 'game_over'; i += 1) {
    const activeId = working.playerOrder[working.activePlayerIndex]!;
    // Non-doubles roll 1 + 2 = 3; handle awaiting_purchase or free_action cleanly
    const rolled = applyAction(
      working,
      activeId,
      { type: 'ROLL_DICE' },
      { rng: fixedDiceRng([1, 2]), now: nowBase + i * 100 },
    );
    expect(rolled.ok).toBe(true);
    working = rolled.state;
    eventTypes.push(...rolled.events.map((e) => e.type));

    if (working.phase === 'awaiting_purchase') {
      const bought = applyAction(working, activeId, { type: 'BUY_PROPERTY' }, { now: nowBase + i * 100 + 20 });
      if (bought.ok) {
        working = bought.state;
        eventTypes.push(...bought.events.map((e) => e.type));
      } else {
        const declined = applyAction(working, activeId, { type: 'DECLINE_PROPERTY' }, { now: nowBase + i * 100 + 20 });
        expect(declined.ok).toBe(true);
        working = declined.state;
        const resolved = applyAction(working, activeId, { type: 'RESOLVE_AUCTION' }, { now: nowBase + i * 100 + 30 });
        expect(resolved.ok).toBe(true);
        working = resolved.state;
      }
    }

    if (working.phase === 'free_action') {
      const ended = applyAction(working, activeId, { type: 'END_TURN' }, { now: nowBase + i * 100 + 50 });
      expect(ended.ok).toBe(true);
      working = ended.state;
      eventTypes.push(...ended.events.map((e) => e.type));
    }
  }

  return { state: working, events: eventTypes };
}

describe('Global market events every N rounds', () => {
  it('triggers deterministic global events every N rounds without breaking standard rules', () => {
    const createWithSeed = (seed: number) =>
      createGameState({
        roomId: 'r-global',
        roomCode: 'GLB001',
        players: [
          { id: 'p1', name: 'Ana' },
          { id: 'p2', name: 'Luis' },
        ],
        config: {
          maxRounds: 10,
          inflationEveryRounds: null,
          globalEventsEveryRounds: 2,
        },
        seed,
        now: 10_000,
      });

    let a = createWithSeed(777);
    let b = createWithSeed(777);
    expect(a.activeGlobalEvent).toBeNull();

    // Round 1 -> Round 2 (no global event yet because (2-1) % 2 !== 0)
    const r1a = advanceFullRound(a, 11_000);
    const r1b = advanceFullRound(b, 11_000);
    a = r1a.state;
    b = r1b.state;
    expect(a.round).toBe(2);
    expect(a.activeGlobalEvent).toBeNull();
    expect(r1a.events).not.toContain('global_event_triggered');

    // Round 2 -> Round 3 (triggers global event because (3-1) % 2 === 0)
    const r2a = advanceFullRound(a, 12_000);
    const r2b = advanceFullRound(b, 12_000);
    a = r2a.state;
    b = r2b.state;
    expect(a.round).toBe(3);
    expect(r2a.events).toContain('global_event_triggered');
    expect(a.activeGlobalEvent).not.toBeNull();
    expect(a.activeGlobalEvent?.triggeredAtRound).toBe(3);
    expect(a.activeGlobalEvent?.expiresAtRound).toBe(5);
    expect(a).toEqual(b);

    const expectedDef = selectDeterministicGlobalEvent(777, 3);
    expect(a.activeGlobalEvent?.type).toBe(expectedDef.id);
  });

  it('applies global event rent multipliers on properties and transit nodes', () => {
    const state = createGameState({
      roomId: 'r-rent',
      roomCode: 'RNT001',
      players: [
        { id: 'p1', name: 'Ana' },
        { id: 'p2', name: 'Luis' },
      ],
      seed: 101,
      now: 1000,
    });

    // Tile 1 (Barrio del Río, base rent 4), Tile 5 (Nodo Norte, base transit rent 25)
    state.properties[1]!.ownerId = 'p1';
    state.properties[5]!.ownerId = 'p1';

    expect(calculateRent(state, 1, 7)).toBe(4);
    expect(calculateRent(state, 5, 7)).toBe(25);

    const boom = GLOBAL_MARKET_EVENTS.find((e) => e.id === 'economic_boom')!;
    state.activeGlobalEvent = {
      type: boom.id,
      title: boom.title,
      description: boom.description,
      triggeredAtRound: 3,
      expiresAtRound: 7,
      rentMultiplier: boom.rentMultiplier ?? 1,
      transitRentMultiplier: boom.transitRentMultiplier ?? 1,
    };
    expect(calculateRent(state, 1, 7)).toBe(Math.round(4 * 1.15));
    expect(calculateRent(state, 5, 7)).toBe(Math.round(25 * 1.15));

    const surcharge = GLOBAL_MARKET_EVENTS.find((e) => e.id === 'transit_surcharge')!;
    state.activeGlobalEvent = {
      type: surcharge.id,
      title: surcharge.title,
      description: surcharge.description,
      triggeredAtRound: 3,
      expiresAtRound: 7,
      rentMultiplier: surcharge.rentMultiplier ?? 1,
      transitRentMultiplier: surcharge.transitRentMultiplier ?? 1,
    };
    expect(calculateRent(state, 1, 7)).toBe(4);
    expect(calculateRent(state, 5, 7)).toBe(Math.round(25 * 1.5));
  });

  it('expires activeGlobalEvent when expiresAtRound is reached without a new trigger', () => {
    const state = createGameState({
      roomId: 'r-exp',
      roomCode: 'EXP001',
      players: [
        { id: 'p1', name: 'Ana' },
        { id: 'p2', name: 'Luis' },
      ],
      config: { globalEventsEveryRounds: null },
      seed: 11,
      now: 1000,
    });
    state.activeGlobalEvent = {
      type: 'civic_stimulus',
      title: 'Estímulo Cívico',
      description: 'Test',
      triggeredAtRound: 1,
      expiresAtRound: 2,
      rentMultiplier: 0.85,
      transitRentMultiplier: 0.85,
    };

    const next = advanceFullRound(state, 2000);
    expect(next.state.round).toBe(2);
    expect(next.state.activeGlobalEvent).toBeNull();
  });
});

describe('Tournament mode & elimination bracket model', () => {
  it('defaults tournament global events and elimination intervals when tournamentMode is enabled', () => {
    const state = createGameState({
      roomId: 'r-tourn-def',
      roomCode: 'TRN001',
      players: [
        { id: 'p1', name: 'Ana' },
        { id: 'p2', name: 'Luis' },
      ],
      config: { tournamentMode: true },
      seed: 55,
      now: 1000,
    });

    expect(state.config.tournamentMode).toBe(true);
    expect(state.config.globalEventsEveryRounds).toBe(DEFAULT_GLOBAL_EVENTS_EVERY_ROUNDS);
    expect(state.config.tournamentEliminationEveryRounds).toBe(DEFAULT_TOURNAMENT_ELIMINATION_ROUNDS);
  });

  it('eliminates lowest-net-worth player on tournament checkpoint and crowns survivor on final elimination', () => {
    let state = createGameState({
      roomId: 'r-elim',
      roomCode: 'ELM001',
      players: [
        { id: 'p1', name: 'Ana' },
        { id: 'p2', name: 'Luis' },
        { id: 'p3', name: 'Marta' },
      ],
      config: {
        tournamentMode: true,
        globalEventsEveryRounds: null,
        tournamentEliminationEveryRounds: 2,
        inflationEveryRounds: null,
        maxRounds: null,
      },
      seed: 2026,
      now: 1000,
    });

    // Make p3 clearly lowest net worth and give p3 an asset to verify treasury return
    state.players.p1!.balance = 2000;
    state.players.p2!.balance = 1800;
    state.players.p3!.balance = 300;
    state.properties[1]!.ownerId = 'p3';

    // Round 1 -> Round 2 (no elimination yet)
    state = advanceFullRound(state, 2000).state;
    expect(state.round).toBe(2);
    expect(state.players.p3!.isBankrupt).toBe(false);

    // Round 2 -> Round 3 (elimination checkpoint triggers!)
    const r2 = advanceFullRound(state, 3000);
    state = r2.state;
    expect(state.round).toBe(3);
    expect(r2.events).toContain('tournament_eliminated');
    expect(state.players.p3!.isBankrupt).toBe(true);
    expect(state.properties[1]!.ownerId).toBeNull();
    expect(state.phase).toBe('awaiting_roll');
    // Active player must never be bankrupt
    const currentActiveId = state.playerOrder[state.activePlayerIndex]!;
    expect(state.players[currentActiveId]!.isBankrupt).toBe(false);

    // Round 3 -> Round 4 (no elimination), Round 4 -> Round 5 (second elimination -> game_over)
    state.players.p2!.balance = 500;
    state.players.p1!.balance = 3000;
    state = advanceFullRound(state, 4000).state;
    expect(state.round).toBe(4);
    expect(state.phase).toBe('awaiting_roll');

    const r4 = advanceFullRound(state, 5000);
    state = r4.state;
    expect(r4.events).toContain('tournament_eliminated');
    expect(state.players.p2!.isBankrupt).toBe(true);
    expect(state.phase).toBe('game_over');
    expect(state.winnerId).toBe('p1');
    expect(state.winReason).toBe('last_standing');
  });

  it('builds deterministic 4-player bracket and advances winners to crown champion', () => {
    const bracketA = createTournamentBracket({
      id: 't-1',
      name: 'Copa Metrópolis',
      participants: [
        { id: 'u1', name: 'Ana' },
        { id: 'u2', name: 'Luis' },
        { id: 'u3', name: 'Marta' },
        { id: 'u4', name: 'Carlos' },
      ],
      groupSize: 2,
      seed: 99,
      now: 1000,
    });
    const bracketB = createTournamentBracket({
      id: 't-1',
      name: 'Copa Metrópolis',
      participants: [
        { id: 'u1', name: 'Ana' },
        { id: 'u2', name: 'Luis' },
        { id: 'u3', name: 'Marta' },
        { id: 'u4', name: 'Carlos' },
      ],
      groupSize: 2,
      seed: 99,
      now: 1000,
    });

    expect(bracketA).toEqual(bracketB);
    expect(bracketA.rounds).toHaveLength(2);
    expect(bracketA.rounds[0]!.label).toBe('Semifinales');
    expect(bracketA.rounds[1]!.label).toBe('Final');
    expect(bracketA.rounds[0]!.matches).toHaveLength(2);
    expect(bracketA.rounds[0]!.matches[0]!.status).toBe('ready');
    expect(bracketA.rounds[1]!.matches[0]!.status).toBe('pending');

    const semi1 = bracketA.rounds[0]!.matches[0]!;
    const semi2 = bracketA.rounds[0]!.matches[1]!;
    const w1 = semi1.participantIds[0]!;
    const w2 = semi2.participantIds[1]!;

    const afterSemi1 = recordTournamentMatchResult(bracketA, semi1.id, w1, 2000);
    expect(afterSemi1.rounds[1]!.matches[0]!.status).toBe('pending');

    const afterSemi2 = recordTournamentMatchResult(afterSemi1, semi2.id, w2, 3000);
    const finalMatch = afterSemi2.rounds[1]!.matches[0]!;
    expect(finalMatch.status).toBe('ready');
    expect(finalMatch.participantIds).toEqual([w1, w2]);

    const completed = recordTournamentMatchResult(afterSemi2, finalMatch.id, w1, 4000);
    expect(completed.status).toBe('completed');
    expect(completed.championId).toBe(w1);
    expect(completed.participants.find((p) => p.id === w2)?.eliminatedInRound).toBe(2);

    const roomCfg = getTournamentRoomConfig(completed);
    expect(roomCfg.tournamentMode).toBe(true);
    expect(roomCfg.globalEventsEveryRounds).toBe(DEFAULT_GLOBAL_EVENTS_EVERY_ROUNDS);
    expect(roomCfg.maxPlayers).toBe(2);
  });

  it('handles odd participant counts via automatic bye advancement and rejects invalid transitions', () => {
    const bracket = createTournamentBracket({
      id: 't-bye',
      name: 'Torneo Relámpago',
      participants: [
        { id: 'a', name: 'A' },
        { id: 'b', name: 'B' },
        { id: 'c', name: 'C' },
      ],
      groupSize: 2,
      seed: 12,
      now: 1000,
    });

    // Round 1 has 1 real match (2 players) + 1 bye match (1 player auto-completed)
    expect(bracket.rounds[0]!.matches[0]!.status).toBe('ready');
    expect(bracket.rounds[0]!.matches[1]!.status).toBe('completed');
    expect(bracket.rounds[1]!.matches[0]!.participantIds).toHaveLength(1);
    expect(bracket.rounds[1]!.matches[0]!.status).toBe('pending');

    const m1 = bracket.rounds[0]!.matches[0]!;
    const winner1 = m1.participantIds[0]!;
    const afterR1 = recordTournamentMatchResult(bracket, m1.id, winner1, 2000);
    const finalMatch = afterR1.rounds[1]!.matches[0]!;
    expect(finalMatch.status).toBe('ready');
    expect(finalMatch.participantIds).toHaveLength(2);

    expect(() =>
      recordTournamentMatchResult(afterR1, finalMatch.id, 'nonexistent', 2500),
    ).toThrow();
    expect(() =>
      createTournamentBracket({
        id: 'bad',
        name: 'Bad',
        participants: [{ id: 'only1', name: 'Solo' }],
      }),
    ).toThrow();
  });
});
