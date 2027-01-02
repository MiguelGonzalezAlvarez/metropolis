import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ROOM_CONFIG,
  type MatchReplayLog,
  type ReplayStep,
} from '@metropolis/shared';
import {
  applyAction,
  chooseBotAction,
  createGameState,
  createSeededRng,
  diceToRng,
  forceTurnTimeout,
  replayMatch,
  rollDice,
} from '../src/index.js';

describe('@metropolis/engine deterministic match replay', () => {
  it('diceToRng reproduces exact DiceRoll values via rollDice', () => {
    const dice = { die1: 6, die2: 2, total: 8, isDoubles: false };
    const rolled = rollDice(diceToRng(dice));
    expect(rolled).toEqual(dice);
  });

  it('replays a complete match to identical final state and standings', () => {
    const seed = 20270102;
    const startedAt = 1_700_000_000_000;
    const config = { ...DEFAULT_ROOM_CONFIG, maxRounds: 6, fastMode: true };
    const players = [
      { id: 'p1', name: 'Elena', color: '#38BDF8', token: 'hexagon', isBot: false },
      { id: 'p2', name: 'Marcos', color: '#F43F5E', token: 'prism', isBot: true },
    ];

    let live = createGameState({
      roomId: 'room_r1',
      roomCode: 'REP001',
      players: players.map((p) => ({ ...p, isConnected: true })),
      config,
      seed,
      now: startedAt,
      startInLobby: false,
    });

    const rng = createSeededRng(seed);
    const steps: ReplayStep[] = [];
    let stepNow = startedAt + 1000;

    for (let i = 0; i < 160 && live.phase !== 'game_over'; i += 1) {
      stepNow += 1000;
      if (i % 15 === 14) {
        const activeId = live.playerOrder[live.activePlayerIndex]!;
        const res = forceTurnTimeout(live, stepNow, rng);
        expect(res.ok).toBe(true);
        const diceEv = res.events.find((e) => e.type === 'dice_rolled');
        const dice = diceEv?.payload as ReplayStep['dice'] | undefined;
        steps.push({
          seq: steps.length + 1,
          kind: 'timeout',
          playerId: activeId,
          now: stepNow,
          ...(dice ? { dice } : {}),
        });
        live = res.state;
        continue;
      }

      const actorId =
        live.phase === 'auction'
          ? live.playerOrder.find(
              (id) =>
                !live.auction?.passedPlayerIds.includes(id) &&
                live.auction?.highestBidderId !== id,
            )
          : live.playerOrder[live.activePlayerIndex];

      if (!actorId) break;
      const action = chooseBotAction(live, actorId, rng) ?? { type: 'END_TURN' as const };
      const res = applyAction(live, actorId, action, { rng, now: stepNow });
      if (!res.ok) break;

      const diceEv = res.events.find((e) => e.type === 'dice_rolled');
      const dice = diceEv?.payload as ReplayStep['dice'] | undefined;
      steps.push({
        seq: steps.length + 1,
        kind: 'action',
        playerId: actorId,
        action,
        now: stepNow,
        ...(dice ? { dice } : {}),
      });
      live = res.state;
    }

    // End cleanly if maxRounds wasn't hit yet
    if (live.phase !== 'game_over') {
      stepNow += 1000;
      const loserId = live.playerOrder[live.activePlayerIndex]!;
      const res = applyAction(live, loserId, { type: 'DECLARE_BANKRUPTCY' }, { now: stepNow });
      expect(res.ok).toBe(true);
      steps.push({
        seq: steps.length + 1,
        kind: 'action',
        playerId: loserId,
        action: { type: 'DECLARE_BANKRUPTCY' },
        now: stepNow,
      });
      live = res.state;
    }

    expect(live.phase).toBe('game_over');

    const log: MatchReplayLog = {
      roomId: live.roomId,
      roomCode: live.roomCode,
      seed,
      startedAt,
      config: live.config,
      players,
      steps: [...steps].reverse(), // Verify seq sorting handles out-of-order steps
    };

    const replayed = replayMatch(log);
    expect(replayed.ok).toBe(true);
    if (!replayed.ok) return;

    expect(replayed.frames).toHaveLength(steps.length + 1);
    expect(replayed.finalState.phase).toBe('game_over');
    expect(replayed.finalState.winnerId).toBe(live.winnerId);
    expect(replayed.finalState.winReason).toBe(live.winReason);
    expect(replayed.finalState.round).toBe(live.round);
    expect(replayed.finalState.turnNumber).toBe(live.turnNumber);
    expect(replayed.finalState.players).toEqual(live.players);
    expect(replayed.finalState.properties).toEqual(live.properties);
    expect(replayed.finalState.deckOrders).toEqual(live.deckOrders);
  });

  it('returns failure context when a replay step is invalid', () => {
    const log: MatchReplayLog = {
      roomId: 'room_bad',
      roomCode: 'BAD001',
      seed: 123,
      startedAt: 1000,
      config: DEFAULT_ROOM_CONFIG,
      players: [
        { id: 'p1', name: 'Ana', color: '#38BDF8', token: 'hexagon', isBot: false },
        { id: 'p2', name: 'Luis', color: '#F43F5E', token: 'prism', isBot: false },
      ],
      steps: [
        {
          seq: 1,
          kind: 'action',
          playerId: 'p2', // out of turn
          action: { type: 'ROLL_DICE' },
          now: 2000,
        },
      ],
    };

    const res = replayMatch(log);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.stepIndex).toBe(1);
      expect(res.frames).toHaveLength(1);
    }
  });
});
