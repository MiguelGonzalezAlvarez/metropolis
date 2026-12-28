import { describe, expect, it } from 'vitest';
import {
  AUDIT_TILE_INDEX,
  BOARD_SIZE,
  BOARD_TILES,
  CIVIC_FUND_CARDS,
  MARKET_EVENT_CARDS,
  START_TILE_INDEX,
  type GameState,
} from '@metropolis/shared';
import {
  applyAction,
  calculateNetWorth,
  calculateRent,
  canBuildModule,
  chooseBotAction,
  createGameState,
  createSeededRng,
  forceTurnTimeout,
  type RngFn,
} from '../src/index.js';

/** Creates an RNG returning exact die faces in sequence: [die1, die2, die3, die4, ...] */
function fixedDiceRng(faces: number[]): RngFn {
  let i = 0;
  return () => {
    const face = faces[i % faces.length] ?? 1;
    i += 1;
    return (face - 0.5) / 6;
  };
}

function makeTwoPlayerState(seed = 42): GameState {
  return createGameState({
    roomId: 'room-1',
    roomCode: 'METR01',
    players: [
      { id: 'p1', name: 'Ana' },
      { id: 'p2', name: 'Luis' },
    ],
    seed,
    now: 1_700_000_000_000,
  });
}

describe('@metropolis/shared board & cards integrity', () => {
  it('defines a 32-tile perimeter board with unique indices 0..31', () => {
    expect(BOARD_TILES).toHaveLength(BOARD_SIZE);
    expect(BOARD_SIZE).toBe(32);
    const indices = BOARD_TILES.map((t) => t.index);
    expect(new Set(indices).size).toBe(32);
    expect(indices[0]).toBe(START_TILE_INDEX);
    expect(indices[8]).toBe(AUDIT_TILE_INDEX);
    expect(BOARD_TILES[16]?.type).toBe('plaza');
    expect(BOARD_TILES[24]?.type).toBe('go_to_audit');
  });

  it('has at least 10 original cards in each deck', () => {
    expect(MARKET_EVENT_CARDS.length).toBeGreaterThanOrEqual(10);
    expect(CIVIC_FUND_CARDS.length).toBeGreaterThanOrEqual(10);
  });
});

describe('Gherkin DoD 1 — Authoritative server anti-cheat', () => {
  it('rejects BUY_PROPERTY with INSUFFICIENT_FUNDS and leaves state unchanged', () => {
    let state = makeTwoPlayerState();
    // Roll 1 + 2 = 3 -> Muelle Viejo (price 80)
    const rolled = applyAction(state, 'p1', { type: 'ROLL_DICE' }, { rng: fixedDiceRng([1, 2]), now: 1000 });
    expect(rolled.ok).toBe(true);
    state = rolled.state;
    expect(state.phase).toBe('awaiting_purchase');
    expect(state.pendingTileIndex).toBe(3);

    // Force low balance to simulate anti-cheat check
    const poorState: GameState = structuredClone(state);
    poorState.players.p1!.balance = 20;
    const beforeSnapshot = JSON.stringify(poorState);

    const buyAttempt = applyAction(poorState, 'p1', { type: 'BUY_PROPERTY' }, { now: 1500 });
    expect(buyAttempt.ok).toBe(false);
    if (!buyAttempt.ok) {
      expect(buyAttempt.error).toBe('INSUFFICIENT_FUNDS');
    }
    expect(JSON.stringify(poorState)).toBe(beforeSnapshot);
    expect(buyAttempt.state.properties[3]?.ownerId).toBeNull();
    expect(buyAttempt.state.players.p1!.balance).toBe(20);
  });

  it('rejects out-of-turn actions with NOT_YOUR_TURN', () => {
    const state = makeTwoPlayerState();
    const res = applyAction(state, 'p2', { type: 'ROLL_DICE' }, { now: 1000 });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toBe('NOT_YOUR_TURN');
    }
  });
});

describe('Gherkin DoD 2 — Mandatory automatic auction flow', () => {
  it('triggers public auction on decline, accepts valid bids, and assigns asset to highest bidder', () => {
    const state0 = createGameState({
      roomId: 'r-auc',
      roomCode: 'AUC123',
      players: [
        { id: 'p1', name: 'Ana' },
        { id: 'p2', name: 'Luis' },
        { id: 'p3', name: 'Marta' },
      ],
      seed: 99,
      now: 1000,
    });

    // Land on tile 3 (Muelle Viejo)
    const r1 = applyAction(state0, 'p1', { type: 'ROLL_DICE' }, { rng: fixedDiceRng([1, 2]), now: 1100 });
    expect(r1.ok).toBe(true);
    expect(r1.state.phase).toBe('awaiting_purchase');

    // Decline -> mandatory auction
    const declined = applyAction(r1.state, 'p1', { type: 'DECLINE_PROPERTY' }, { now: 1200 });
    expect(declined.ok).toBe(true);
    expect(declined.state.phase).toBe('auction');
    expect(declined.state.auction?.tileIndex).toBe(3);

    // p2 bids 40
    const b1 = applyAction(declined.state, 'p2', { type: 'PLACE_BID', amount: 40 }, { now: 1300 });
    expect(b1.ok).toBe(true);
    expect(b1.state.auction?.highestBidderId).toBe('p2');
    expect(b1.state.auction?.currentBid).toBe(40);

    // Too-low bid rejected
    const badBid = applyAction(b1.state, 'p3', { type: 'PLACE_BID', amount: 45 }, { now: 1350 });
    expect(badBid.ok).toBe(false);
    if (!badBid.ok) expect(badBid.error).toBe('BID_TOO_LOW');

    // p3 outbids with 65
    const b2 = applyAction(b1.state, 'p3', { type: 'PLACE_BID', amount: 65 }, { now: 1400 });
    expect(b2.ok).toBe(true);

    // p1 passes
    const pass1 = applyAction(b2.state, 'p1', { type: 'PASS_AUCTION' }, { now: 1500 });
    expect(pass1.ok).toBe(true);
    expect(pass1.state.phase).toBe('auction');

    // p2 passes -> auto-resolves auction awarding tile 3 to p3 for 65 CR
    const pass2 = applyAction(pass1.state, 'p2', { type: 'PASS_AUCTION' }, { now: 1600 });
    expect(pass2.ok).toBe(true);
    expect(pass2.state.phase).toBe('free_action');
    expect(pass2.state.auction).toBeNull();
    expect(pass2.state.properties[3]?.ownerId).toBe('p3');
    expect(pass2.state.players.p3!.balance).toBe(1500 - 65);
  });

  it('starts auction when awaiting_purchase times out', () => {
    const state0 = makeTwoPlayerState();
    const r1 = applyAction(state0, 'p1', { type: 'ROLL_DICE' }, { rng: fixedDiceRng([1, 2]), now: 1000 });
    const timedOut = forceTurnTimeout(r1.state, 50_000);
    expect(timedOut.ok).toBe(true);
    expect(timedOut.state.phase).toBe('auction');
  });
});

describe('Gherkin DoD 3 — Deterministic replay & JSON snapshot fidelity', () => {
  it('produces identical state for identical seed/action sequence and survives JSON round-trip', () => {
    const run = () => {
      let s = makeTwoPlayerState(2026);
      const rng = createSeededRng(2026);
      for (let step = 0; step < 30 && s.phase !== 'game_over'; step += 1) {
        const actorId =
          s.phase === 'auction'
            ? s.playerOrder.find((id) => !s.auction?.passedPlayerIds.includes(id) && s.auction?.highestBidderId !== id)
            : s.playerOrder[s.activePlayerIndex];
        if (!actorId) break;
        const action = chooseBotAction(s, actorId, rng);
        if (!action) break;
        const res = applyAction(s, actorId, action, { rng, now: 1000 + step * 100 });
        expect(res.ok).toBe(true);
        // Simulate Redis JSON serialization round-trip
        s = JSON.parse(JSON.stringify(res.state)) as GameState;
      }
      return s;
    };

    const a = run();
    const b = run();
    expect(a).toEqual(b);
  });
});

describe('Gherkin DoD 4 — Debt resolution, liquidation & bankruptcy transfer', () => {
  it('transfers remaining assets to creditor player and triggers game_over when 1 remains', () => {
    let state = makeTwoPlayerState();
    // Give p1 tile 1 & 3 (aura), p2 tile 31 (obsidiana) with tower
    state.properties[1]!.ownerId = 'p1';
    state.properties[3]!.ownerId = 'p1';
    state.properties[30]!.ownerId = 'p2';
    state.properties[31]!.ownerId = 'p2';
    state.properties[30]!.level = 5;
    state.properties[31]!.level = 5;

    // Make p1 poor and move right before tile 31
    state.players.p1!.position = 29;
    state.players.p1!.balance = 10;

    // p1 rolls 1 + 1 = 2 -> lands on 31 (Cumbre Financiera, rent 1950 CR)
    const r = applyAction(state, 'p1', { type: 'ROLL_DICE' }, { rng: fixedDiceRng([1, 1]), now: 2000 });
    expect(r.ok).toBe(true);
    expect(r.state.phase).toBe('resolving_debt');
    expect(r.state.pendingDebt?.creditorId).toBe('p2');

    // p1 declares bankruptcy
    const bank = applyAction(r.state, 'p1', { type: 'DECLARE_BANKRUPTCY' }, { now: 2100 });
    expect(bank.ok).toBe(true);
    expect(bank.state.players.p1!.isBankrupt).toBe(true);
    expect(bank.state.properties[1]?.ownerId).toBe('p2');
    expect(bank.state.properties[3]?.ownerId).toBe('p2');
    expect(bank.state.players.p2!.balance).toBe(1510);
    expect(bank.state.phase).toBe('game_over');
    expect(bank.state.winnerId).toBe('p2');
    expect(bank.state.winReason).toBe('last_standing');
  });

  it('resets assets to bank on tax debt bankruptcy and advances turn without deadlock', () => {
    let state = createGameState({
      roomId: 'r-bank',
      roomCode: 'BNK001',
      players: [
        { id: 'p1', name: 'Ana' },
        { id: 'p2', name: 'Luis' },
        { id: 'p3', name: 'Marta' },
      ],
      seed: 7,
      now: 1000,
    });
    state.properties[1]!.ownerId = 'p1';
    state.properties[1]!.mortgaged = true;
    state.players.p1!.balance = 10;

    // p1 rolls 1 + 3 = 4 -> Tasa Municipal (120 CR)
    const r = applyAction(state, 'p1', { type: 'ROLL_DICE' }, { rng: fixedDiceRng([1, 3]), now: 1100 });
    expect(r.ok).toBe(true);
    expect(r.state.phase).toBe('resolving_debt');
    expect(r.state.pendingDebt?.creditorId).toBeNull();

    const bank = applyAction(r.state, 'p1', { type: 'DECLARE_BANKRUPTCY' }, { now: 1200 });
    expect(bank.ok).toBe(true);
    expect(bank.state.players.p1!.isBankrupt).toBe(true);
    expect(bank.state.properties[1]?.ownerId).toBeNull();
    expect(bank.state.properties[1]?.mortgaged).toBe(false);
    expect(bank.state.phase).toBe('awaiting_roll');
    expect(bank.state.playerOrder[bank.state.activePlayerIndex]).toBe('p2');
  });
});

describe('Dice, doubles, Auditoría Fiscal, building & rent rules', () => {
  it('sends player to Auditoría Fiscal on 3rd consecutive double', () => {
    let state = makeTwoPlayerState();
    // 1st double: 1+1=2 (Fondo Cívico -> might move, so use 3+3=6 then 5+5=10 then 2+2=4)
    const r1 = applyAction(state, 'p1', { type: 'ROLL_DICE' }, { rng: fixedDiceRng([3, 3]), now: 1000 });
    expect(r1.ok).toBe(true);
    expect(r1.state.players.p1!.consecutiveDoubles).toBe(1);
    const d1 = applyAction(r1.state, 'p1', { type: 'BUY_PROPERTY' }, { now: 1050 });
    expect(d1.ok).toBe(true);

    // 2nd double: 5+5=10 -> tile 16 (Plaza Cívica)
    const r2 = applyAction(d1.state, 'p1', { type: 'ROLL_DICE' }, { rng: fixedDiceRng([5, 5]), now: 1100 });
    expect(r2.ok).toBe(true);
    expect(r2.state.players.p1!.consecutiveDoubles).toBe(2);

    // 3rd double -> Auditoría Fiscal
    const r3 = applyAction(r2.state, 'p1', { type: 'ROLL_DICE' }, { rng: fixedDiceRng([2, 2]), now: 1200 });
    expect(r3.ok).toBe(true);
    expect(r3.state.players.p1!.inAudit).toBe(true);
    expect(r3.state.players.p1!.position).toBe(AUDIT_TILE_INDEX);
    expect(r3.state.mustEndTurn).toBe(true);
  });

  it('calculates full-district bonus, modules, transit nodes, utilities, and inflation', () => {
    const state = makeTwoPlayerState();
    // Aura district: 1 (Barrio del Río, base 4) & 3 (Muelle Viejo, base 6)
    state.properties[1]!.ownerId = 'p1';
    expect(calculateRent(state, 1, 7)).toBe(4);
    state.properties[3]!.ownerId = 'p1';
    expect(calculateRent(state, 1, 7)).toBe(8); // 2x full-district bonus

    // Uneven build check
    expect(canBuildModule(state, 'p1', 1).ok).toBe(true);
    const b1 = applyAction(state, 'p1', { type: 'BUILD_MODULE', tileIndex: 1 }, { now: 1000 });
    expect(b1.ok).toBe(true);
    expect(calculateRent(b1.state, 1, 7)).toBe(20);
    const uneven = applyAction(b1.state, 'p1', { type: 'BUILD_MODULE', tileIndex: 1 }, { now: 1100 });
    expect(uneven.ok).toBe(false);
    if (!uneven.ok) expect(uneven.error).toBe('UNEVEN_BUILD');

    // Transit nodes
    state.properties[5]!.ownerId = 'p2';
    state.properties[12]!.ownerId = 'p2';
    expect(calculateRent(state, 5, 6)).toBe(50);
    state.properties[20]!.ownerId = 'p2';
    expect(calculateRent(state, 5, 6)).toBe(100);

    // Utilities
    state.properties[11]!.ownerId = 'p2';
    expect(calculateRent(state, 11, 8)).toBe(32);
    state.properties[22]!.ownerId = 'p2';
    expect(calculateRent(state, 11, 8)).toBe(80);

    // Progressive inflation
    state.inflationRate = 1.5;
    expect(calculateRent(state, 1, 7)).toBe(12);
    expect(calculateRent(state, 5, 6)).toBe(150);
  });
});

describe('Trading flow', () => {
  it('validates and executes property + cash trade between players', () => {
    const state = makeTwoPlayerState();
    state.properties[1]!.ownerId = 'p1';
    state.properties[3]!.ownerId = 'p2';

    const proposed = applyAction(
      state,
      'p1',
      {
        type: 'PROPOSE_TRADE',
        toPlayerId: 'p2',
        offeredCash: 100,
        requestedCash: 0,
        offeredTiles: [1],
        requestedTiles: [3],
      },
      { now: 1000 },
    );
    expect(proposed.ok).toBe(true);
    const tradeId = proposed.state.trades[0]!.id;

    const accepted = applyAction(
      proposed.state,
      'p2',
      { type: 'RESPOND_TRADE', tradeId, accept: true },
      { now: 1100 },
    );
    expect(accepted.ok).toBe(true);
    expect(accepted.state.properties[1]?.ownerId).toBe('p2');
    expect(accepted.state.properties[3]?.ownerId).toBe('p1');
    expect(accepted.state.players.p1!.balance).toBe(1400);
    expect(accepted.state.players.p2!.balance).toBe(1600);
    expect(calculateNetWorth(accepted.state, 'p1')).toBeGreaterThan(0);
  });
});

describe('Full 4-player bot simulation', () => {
  it('completes a fast 4-player game to game_over without deadlock or invalid action', () => {
    const rng = createSeededRng(1337);
    let state = createGameState({
      roomId: 'sim-room',
      roomCode: 'SIM4P',
      players: [
        { id: 'b1', name: 'Bot Alpha', isBot: true },
        { id: 'b2', name: 'Bot Beta', isBot: true },
        { id: 'b3', name: 'Bot Gamma', isBot: true },
        { id: 'b4', name: 'Bot Delta', isBot: true },
      ],
      config: { maxRounds: 20, fastMode: true, inflationEveryRounds: 4, inflationStepRate: 0.2 },
      seed: 1337,
      now: 1000,
    });

    let steps = 0;
    while (state.phase !== 'game_over' && steps < 2000) {
      steps += 1;
      let acted = false;

      if (state.phase === 'auction' && state.auction) {
        const candidateId = state.playerOrder.find(
          (id) =>
            !state.players[id]!.isBankrupt &&
            !state.auction!.passedPlayerIds.includes(id) &&
            state.auction!.highestBidderId !== id,
        );
        if (candidateId) {
          const action = chooseBotAction(state, candidateId, rng);
          if (action) {
            const res = applyAction(state, candidateId, action, { rng, now: 1000 + steps * 50 });
            expect(res.ok).toBe(true);
            state = res.state;
            acted = true;
          }
        }
      } else if (state.phase === 'resolving_debt' && state.pendingDebt) {
        const debtorId = state.pendingDebt.playerId;
        const action = chooseBotAction(state, debtorId, rng);
        if (action) {
          const res = applyAction(state, debtorId, action, { rng, now: 1000 + steps * 50 });
          expect(res.ok).toBe(true);
          state = res.state;
          acted = true;
        }
      } else {
        const activeId = state.playerOrder[state.activePlayerIndex]!;
        const action = chooseBotAction(state, activeId, rng);
        if (action) {
          const res = applyAction(state, activeId, action, { rng, now: 1000 + steps * 50 });
          expect(res.ok).toBe(true);
          state = res.state;
          acted = true;
        }
      }

      if (!acted) {
        const fallback = forceTurnTimeout(state, 1000 + steps * 50, rng);
        expect(fallback.ok).toBe(true);
        state = fallback.state;
      }
    }

    expect(state.phase).toBe('game_over');
    expect(state.winnerId).not.toBeNull();
    expect(steps).toBeLessThan(2000);
  });
});
