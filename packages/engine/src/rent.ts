import {
  DISTRICT_TILES,
  getTileByIndex,
  type DistrictId,
  type GameState,
} from '@metropolis/shared';

export function ownsFullDistrict(
  state: GameState,
  playerId: string,
  district: DistrictId,
): boolean {
  const indices = DISTRICT_TILES[district];
  if (!indices || indices.length === 0) return false;
  return indices.every((idx) => state.properties[idx]?.ownerId === playerId);
}

export function countOwnedInDistrict(
  state: GameState,
  playerId: string,
  district: DistrictId,
  excludeMortgaged = true,
): number {
  const indices = DISTRICT_TILES[district] ?? [];
  return indices.filter((idx) => {
    const prop = state.properties[idx];
    if (!prop || prop.ownerId !== playerId) return false;
    if (excludeMortgaged && prop.mortgaged) return false;
    return true;
  }).length;
}

/**
 * Computes the authoritative rent owed for landing on `tileIndex`.
 * Applies full-district bonus (2x unimproved), module/tower schedule,
 * transit node scaling, utility dice multiplier, and progressive inflation.
 */
export function calculateRent(
  state: GameState,
  tileIndex: number,
  diceTotal: number,
): number {
  const tile = getTileByIndex(tileIndex);
  const prop = state.properties[tile.index];

  if (!prop || !prop.ownerId || prop.mortgaged) {
    return 0;
  }

  let baseRent = 0;

  if (tile.type === 'transit') {
    const ownedCount = countOwnedInDistrict(state, prop.ownerId, 'transit', true);
    const schedule = [0, 25, 50, 100, 200];
    baseRent = schedule[Math.min(ownedCount, 4)] ?? 200;
  } else if (tile.type === 'utility') {
    const ownedCount = countOwnedInDistrict(state, prop.ownerId, 'utility', true);
    const multiplier = ownedCount >= 2 ? 10 : 4;
    baseRent = Math.max(0, diceTotal) * multiplier;
  } else if (tile.type === 'property' && tile.rent && tile.district) {
    const level = Math.max(0, Math.min(5, prop.level));
    baseRent = tile.rent[level] ?? tile.rent[0];
    if (level === 0 && ownsFullDistrict(state, prop.ownerId, tile.district)) {
      baseRent *= 2;
    }
  } else {
    return 0;
  }

  let globalMultiplier = 1;
  if (state.activeGlobalEvent) {
    if (tile.type === 'transit' || tile.type === 'utility') {
      if (state.activeGlobalEvent.transitRentMultiplier > 0) {
        globalMultiplier = state.activeGlobalEvent.transitRentMultiplier;
      }
    } else if (state.activeGlobalEvent.rentMultiplier > 0) {
      globalMultiplier = state.activeGlobalEvent.rentMultiplier;
    }
  }

  const inflation = state.inflationRate > 0 ? state.inflationRate : 1;
  return Math.round(baseRent * inflation * globalMultiplier);
}
