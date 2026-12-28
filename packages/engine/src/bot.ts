import {
  DISTRICT_TILES,
  OWNABLE_TILE_INDICES,
  getTileByIndex,
  isBuildableDistrict,
  type GameAction,
  type GameState,
} from '@metropolis/shared';
import { canBuildModule, canSellModule, getUnmortgageCost } from './engine.js';
import type { RngFn } from './rng.js';

const CASH_RESERVE_MIN = 150;
const BUILD_RESERVE_MIN = 220;

/**
 * Computes a deterministic, legal next action for an AI bot player.
 * Returns `null` if the bot has no action to take right now.
 */
export function chooseBotAction(
  state: GameState,
  botPlayerId: string,
  rng: RngFn = Math.random,
): GameAction | null {
  const bot = state.players[botPlayerId];
  if (!bot || bot.isBankrupt || state.phase === 'lobby' || state.phase === 'game_over') {
    return null;
  }

  const isActive = state.playerOrder[state.activePlayerIndex] === botPlayerId;

  // 1. Auction phase: any non-bankrupt eligible bot can bid or pass
  if (state.phase === 'auction' && state.auction) {
    const auction = state.auction;
    if (auction.passedPlayerIds.includes(botPlayerId)) return null;
    if (auction.highestBidderId === botPlayerId) return null;

    const tile = getTileByIndex(auction.tileIndex);
    const listPrice = tile.price ?? 100;
    const minBid = auction.highestBidderId
      ? auction.currentBid + auction.minIncrement
      : auction.minIncrement;

    // Value slightly higher if it completes a district
    let maxWilling = Math.floor(listPrice * (0.78 + rng() * 0.18));
    if (tile.district && isBuildableDistrict(tile.district)) {
      const districtIndices = DISTRICT_TILES[tile.district];
      const ownedByBot = districtIndices.filter(
        (idx) => state.properties[idx]?.ownerId === botPlayerId,
      ).length;
      if (ownedByBot === districtIndices.length - 1) {
        maxWilling = Math.floor(listPrice * 1.15);
      }
    }

    const safeCap = Math.max(0, bot.balance - CASH_RESERVE_MIN);
    const ceiling = Math.min(maxWilling, safeCap);

    if (minBid <= ceiling && bot.balance >= minBid) {
      return { type: 'PLACE_BID', amount: minBid };
    }
    return { type: 'PASS_AUCTION' };
  }

  // 2. Debt resolution phase
  if (state.phase === 'resolving_debt' && state.pendingDebt?.playerId === botPlayerId) {
    // Sell modules first
    const sellable = OWNABLE_TILE_INDICES.find((idx) => canSellModule(state, botPlayerId, idx).ok);
    if (sellable !== undefined) {
      return { type: 'SELL_MODULE', tileIndex: sellable };
    }

    // Mortgage lowest-value unmortgaged property without modules
    const mortgageable = Object.values(state.properties)
      .filter((prop) => {
        if (prop.ownerId !== botPlayerId || prop.mortgaged) return false;
        const tile = getTileByIndex(prop.tileIndex);
        if (tile.district && isBuildableDistrict(tile.district)) {
          return DISTRICT_TILES[tile.district].every(
            (idx) => (state.properties[idx]?.level ?? 0) === 0,
          );
        }
        return true;
      })
      .sort((a, b) => (getTileByIndex(a.tileIndex).mortgageValue ?? 0) - (getTileByIndex(b.tileIndex).mortgageValue ?? 0));

    if (mortgageable.length > 0) {
      return { type: 'MORTGAGE_PROPERTY', tileIndex: mortgageable[0]!.tileIndex };
    }

    return { type: 'DECLARE_BANKRUPTCY' };
  }

  if (!isActive) return null;

  // 3. Purchase decision
  if (state.phase === 'awaiting_purchase' && state.pendingTileIndex !== null) {
    const tile = getTileByIndex(state.pendingTileIndex);
    const price = tile.price ?? 0;

    let completesDistrict = false;
    if (tile.district && isBuildableDistrict(tile.district)) {
      const indices = DISTRICT_TILES[tile.district];
      completesDistrict =
        indices.filter((idx) => state.properties[idx]?.ownerId === botPlayerId).length ===
        indices.length - 1;
    }

    const canComfortablyBuy =
      bot.balance >= price + (completesDistrict ? 40 : CASH_RESERVE_MIN);
    const opportunisticBuy =
      tile.type === 'transit' || (bot.balance >= price && rng() > 0.35 && bot.balance - price >= 60);

    if (bot.balance >= price && (canComfortablyBuy || completesDistrict || opportunisticBuy)) {
      return { type: 'BUY_PROPERTY' };
    }
    return { type: 'DECLINE_PROPERTY' };
  }

  // 4. Start of turn: handle Audit or roll dice
  if (state.phase === 'awaiting_roll') {
    if (bot.inAudit) {
      if (bot.auditPasses > 0) {
        return { type: 'USE_AUDIT_PASS' };
      }
      if (bot.balance >= state.config.auditBailAmount + CASH_RESERVE_MIN && bot.auditTurns >= 1) {
        return { type: 'PAY_AUDIT_BAIL' };
      }
    }
    return { type: 'ROLL_DICE' };
  }

  // 5. Free action: unmortgage, build, roll bonus doubles, or end turn
  if (state.phase === 'free_action') {
    // Unmortgage if flush with cash
    const mortgaged = Object.values(state.properties).find((prop) => {
      if (prop.ownerId !== botPlayerId || !prop.mortgaged) return false;
      return bot.balance >= getUnmortgageCost(prop.tileIndex) + BUILD_RESERVE_MIN;
    });
    if (mortgaged) {
      return { type: 'UNMORTGAGE_PROPERTY', tileIndex: mortgaged.tileIndex };
    }

    // Build modules if flush with cash
    const buildable = OWNABLE_TILE_INDICES.find((idx) => {
      if (!canBuildModule(state, botPlayerId, idx).ok) return false;
      const cost = getTileByIndex(idx).moduleCost ?? 0;
      return bot.balance >= cost + BUILD_RESERVE_MIN;
    });
    if (buildable !== undefined) {
      return { type: 'BUILD_MODULE', tileIndex: buildable };
    }

    // If rolled doubles and allowed to roll again, do it
    if (state.rolledDoublesThisTurn && !bot.inAudit && !state.mustEndTurn) {
      return { type: 'ROLL_DICE' };
    }

    return { type: 'END_TURN' };
  }

  return null;
}
