import type {
  DiceRoll,
  GameState,
  MatchReplayLog,
  ReplayFrame,
  ReplayStep,
} from '@metropolis/shared';
import { applyAction, createGameState, forceTurnTimeout } from './engine.js';
import type { RngFn } from './rng.js';

export type ReplayExecutionResult =
  | {
      ok: true;
      frames: ReplayFrame[];
      finalState: GameState;
    }
  | {
      ok: false;
      error: string;
      stepIndex: number;
      frames: ReplayFrame[];
    };

/**
 * Converts a recorded DiceRoll into a deterministic two-call RngFn compatible with `rollDice`.
 */
export function diceToRng(dice: DiceRoll): RngFn {
  const faces = [dice.die1, dice.die2];
  let idx = 0;
  return () => {
    const raw = faces[idx] ?? 1;
    idx += 1;
    const clamped = Math.max(1, Math.min(6, Math.floor(raw)));
    return (clamped - 0.5) / 6;
  };
}

/**
 * Reconstructs step-by-step authoritative GameState frames from a recorded MatchReplayLog.
 * Pure, deterministic, and free of network/DOM/DB dependencies.
 */
export function replayMatch(log: MatchReplayLog): ReplayExecutionResult {
  let current = createGameState({
    roomId: log.roomId,
    roomCode: log.roomCode,
    players: log.players.map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      token: p.token,
      isBot: p.isBot,
      isConnected: true,
    })),
    config: log.config,
    seed: log.seed,
    now: log.startedAt,
    startInLobby: false,
  });

  const frames: ReplayFrame[] = [
    {
      stepIndex: 0,
      step: null,
      state: current,
      events: [...current.events],
    },
  ];

  const orderedSteps: ReplayStep[] = [...log.steps].sort((a, b) => a.seq - b.seq);

  for (let i = 0; i < orderedSteps.length; i += 1) {
    const step = orderedSteps[i]!;
    const rng = step.dice ? diceToRng(step.dice) : undefined;

    const result =
      step.kind === 'timeout'
        ? forceTurnTimeout(current, step.now, rng)
        : step.action
          ? applyAction(current, step.playerId, step.action, { now: step.now, rng })
          : { ok: false as const, error: 'INVALID_ACTION' as const, message: 'Acción de replay ausente.', state: current };

    if (!result.ok) {
      return {
        ok: false,
        error: result.message,
        stepIndex: i + 1,
        frames,
      };
    }

    current = result.state;
    frames.push({
      stepIndex: i + 1,
      step,
      state: current,
      events: result.events,
    });
  }

  return {
    ok: true,
    frames,
    finalState: current,
  };
}
