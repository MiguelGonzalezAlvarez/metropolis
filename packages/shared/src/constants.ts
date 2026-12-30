import type { QuickEmote, RoomConfig } from './types.js';
import { AUDIT_BAIL_AMOUNT, SALARY_AMOUNT } from './board.js';

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 6;
export const DEFAULT_TURN_TIMEOUT_MS = 45_000;
export const DEFAULT_AUCTION_TIMEOUT_MS = 15_000;
export const RECONNECT_GRACE_MS = 120_000;
export const MAX_AUDIT_TURNS = 3;
export const MAX_PROPERTY_LEVEL = 5;
export const AUCTION_MIN_INCREMENT = 10;
export const UNMORTGAGE_INTEREST_RATE = 0.1;
export const MODULE_SELL_REFUND_RATE = 0.5;
export const MAX_EVENT_LOG_SIZE = 100;
export const DEFAULT_ELO = 1200;
export const MIN_ELO = 100;
export const ELO_K_FACTOR = 32;
export const MATCHMAKING_MIN_PLAYERS = 2;
export const MATCHMAKING_MAX_PLAYERS = 4;

export const DEFAULT_ROOM_CONFIG: RoomConfig = {
  startingBalance: 1500,
  salaryAmount: SALARY_AMOUNT,
  auditBailAmount: AUDIT_BAIL_AMOUNT,
  maxRounds: null,
  inflationEveryRounds: 8,
  inflationStepRate: 0.1,
  turnTimeoutMs: DEFAULT_TURN_TIMEOUT_MS,
  auctionTimeoutMs: DEFAULT_AUCTION_TIMEOUT_MS,
  reconnectGraceMs: RECONNECT_GRACE_MS,
  maxPlayers: MAX_PLAYERS,
  fastMode: false,
};

export const FAST_ROOM_CONFIG: RoomConfig = {
  startingBalance: 1200,
  salaryAmount: 220,
  auditBailAmount: AUDIT_BAIL_AMOUNT,
  maxRounds: 20,
  inflationEveryRounds: 5,
  inflationStepRate: 0.15,
  turnTimeoutMs: 30_000,
  auctionTimeoutMs: 12_000,
  reconnectGraceMs: RECONNECT_GRACE_MS,
  maxPlayers: MAX_PLAYERS,
  fastMode: true,
};

export const PLAYER_COLORS: readonly string[] = [
  '#38BDF8', // Sky
  '#F43F5E', // Coral
  '#10B981', // Jade
  '#F59E0B', // Ambar
  '#8B5CF6', // Violet
  '#06B6D4', // Cyan
];

export const PLAYER_TOKENS: readonly string[] = [
  'hexagon',
  'prism',
  'compass',
  'cube',
  'diamond',
  'orb',
];

export const QUICK_EMOTES: ReadonlyArray<{ id: QuickEmote; label: string; symbol: string }> = [
  { id: 'clap', label: 'Aplauso', symbol: '👏' },
  { id: 'fire', label: 'Fuego', symbol: '🔥' },
  { id: 'think', label: 'Estrategia', symbol: '🤔' },
  { id: 'gg', label: 'Buena jugada', symbol: '✨' },
  { id: 'money', label: 'Créditos', symbol: '💎' },
  { id: 'oops', label: 'Uy', symbol: '😅' },
];
