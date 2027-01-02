export type TileType =
  | 'start'
  | 'property'
  | 'transit'
  | 'utility'
  | 'tax'
  | 'market_event'
  | 'civic_fund'
  | 'audit'
  | 'plaza'
  | 'go_to_audit';

export type DistrictId =
  | 'aura'
  | 'bronce'
  | 'jade'
  | 'cobalto'
  | 'ambar'
  | 'coral'
  | 'obsidiana'
  | 'transit'
  | 'utility';

export type RentSchedule = readonly [
  base: number,
  oneModule: number,
  twoModules: number,
  threeModules: number,
  fourModules: number,
  tower: number,
];

export interface TileDefinition {
  readonly index: number;
  readonly name: string;
  readonly shortName: string;
  readonly type: TileType;
  readonly district?: DistrictId;
  readonly color?: string;
  readonly price?: number;
  readonly rent?: RentSchedule;
  readonly moduleCost?: number;
  readonly mortgageValue?: number;
  readonly taxAmount?: number;
  readonly description?: string;
}

export type CardDeckType = 'market_event' | 'civic_fund';

export type CardEffectType =
  | 'credit'
  | 'debit'
  | 'move_to'
  | 'move_relative'
  | 'go_to_audit'
  | 'audit_pass'
  | 'pay_per_module'
  | 'collect_from_all';

export interface CardDefinition {
  readonly id: string;
  readonly deck: CardDeckType;
  readonly title: string;
  readonly text: string;
  readonly effect: CardEffectType;
  readonly amount?: number;
  readonly tileIndex?: number;
  readonly steps?: number;
  readonly perModuleAmount?: number;
  readonly perTowerAmount?: number;
}

export interface PlayerState {
  id: string;
  name: string;
  color: string;
  token: string;
  isBot: boolean;
  isConnected: boolean;
  disconnectedAt: number | null;
  balance: number;
  position: number;
  inAudit: boolean;
  auditTurns: number;
  auditPasses: number;
  consecutiveDoubles: number;
  isBankrupt: boolean;
  bankruptOrder: number | null;
  joinedAt: number;
}

export interface PropertyState {
  tileIndex: number;
  ownerId: string | null;
  /** 0 = unimproved, 1..4 = Módulos, 5 = Torre */
  level: number;
  mortgaged: boolean;
}

export interface AuctionBidRecord {
  playerId: string;
  amount: number;
  at: number;
}

export interface AuctionState {
  tileIndex: number;
  currentBid: number;
  highestBidderId: string | null;
  passedPlayerIds: string[];
  minIncrement: number;
  startedAt: number;
  expiresAt: number;
  bidHistory: AuctionBidRecord[];
}

export type TradeStatus = 'pending' | 'accepted' | 'rejected' | 'cancelled';

export interface TradeOffer {
  id: string;
  fromPlayerId: string;
  toPlayerId: string;
  offeredCash: number;
  requestedCash: number;
  offeredTiles: number[];
  requestedTiles: number[];
  offeredAuditPasses: number;
  requestedAuditPasses: number;
  status: TradeStatus;
  createdAt: number;
}

export interface PendingDebt {
  playerId: string;
  /** null means debt is owed to the civic bank/treasury */
  creditorId: string | null;
  amount: number;
  reason: string;
  createdAt: number;
}

export interface DiceRoll {
  die1: number;
  die2: number;
  total: number;
  isDoubles: boolean;
}

export type GamePhase =
  | 'lobby'
  | 'awaiting_roll'
  | 'awaiting_purchase'
  | 'auction'
  | 'resolving_debt'
  | 'free_action'
  | 'game_over';

export type GlobalMarketEventType =
  | 'economic_boom'
  | 'municipal_rebate'
  | 'transit_surcharge'
  | 'civic_stimulus';

export interface GlobalMarketEventDefinition {
  readonly id: GlobalMarketEventType;
  readonly title: string;
  readonly description: string;
  readonly cashBonusPerPlayer?: number;
  readonly rebatePerUnmortgagedProperty?: number;
  readonly rentMultiplier?: number;
  readonly transitRentMultiplier?: number;
}

export interface ActiveGlobalEvent {
  type: GlobalMarketEventType;
  title: string;
  description: string;
  triggeredAtRound: number;
  expiresAtRound: number;
  rentMultiplier: number;
  transitRentMultiplier: number;
}

export type TournamentMatchStatus = 'pending' | 'ready' | 'completed';

export interface TournamentParticipant {
  id: string;
  name: string;
  seed: number;
  eliminatedInRound: number | null;
}

export interface TournamentMatch {
  id: string;
  roundNumber: number;
  matchNumber: number;
  participantIds: string[];
  winnerId: string | null;
  nextMatchId: string | null;
  status: TournamentMatchStatus;
}

export interface TournamentRound {
  roundNumber: number;
  label: string;
  matches: TournamentMatch[];
}

export interface TournamentState {
  id: string;
  name: string;
  status: 'active' | 'completed';
  groupSize: number;
  globalEventsEveryRounds: number | null;
  eliminationEveryRounds: number | null;
  seed: number;
  participants: TournamentParticipant[];
  rounds: TournamentRound[];
  championId: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface RoomConfig {
  startingBalance: number;
  salaryAmount: number;
  auditBailAmount: number;
  maxRounds: number | null;
  inflationEveryRounds: number | null;
  inflationStepRate: number;
  globalEventsEveryRounds?: number | null;
  tournamentMode?: boolean;
  tournamentEliminationEveryRounds?: number | null;
  turnTimeoutMs: number;
  auctionTimeoutMs: number;
  reconnectGraceMs: number;
  maxPlayers: number;
  fastMode: boolean;
  asyncMode?: boolean;
  isPublic?: boolean;
}

export type QuickEmote =
  | 'clap'
  | 'fire'
  | 'think'
  | 'gg'
  | 'money'
  | 'oops';

export interface GameEvent {
  id: string;
  type:
    | 'game_started'
    | 'dice_rolled'
    | 'player_moved'
    | 'passed_start'
    | 'property_bought'
    | 'property_declined'
    | 'auction_started'
    | 'auction_bid'
    | 'auction_passed'
    | 'auction_resolved'
    | 'rent_paid'
    | 'tax_paid'
    | 'card_drawn'
    | 'audit_entered'
    | 'audit_exited'
    | 'module_built'
    | 'module_sold'
    | 'property_mortgaged'
    | 'property_unmortgaged'
    | 'trade_proposed'
    | 'trade_responded'
    | 'trade_cancelled'
    | 'debt_created'
    | 'debt_resolved'
    | 'player_bankrupt'
    | 'turn_ended'
    | 'round_started'
    | 'inflation_increased'
    | 'global_event_triggered'
    | 'tournament_eliminated'
    | 'timeout_enforced'
    | 'emote_sent'
    | 'game_over';
  playerId?: string;
  message: string;
  payload?: Record<string, unknown>;
  turnNumber: number;
  timestamp: number;
}

export interface GameState {
  roomId: string;
  roomCode: string;
  phase: GamePhase;
  config: RoomConfig;
  round: number;
  turnNumber: number;
  activePlayerIndex: number;
  playerOrder: string[];
  players: Record<string, PlayerState>;
  properties: Record<number, PropertyState>;
  deckOrders: {
    market_event: string[];
    civic_fund: string[];
  };
  lastCard: CardDefinition | null;
  lastDice: DiceRoll | null;
  pendingTileIndex: number | null;
  pendingDebt: PendingDebt | null;
  auction: AuctionState | null;
  trades: TradeOffer[];
  rolledDoublesThisTurn: boolean;
  mustEndTurn: boolean;
  inflationRate: number;
  activeGlobalEvent?: ActiveGlobalEvent | null;
  winnerId: string | null;
  winReason: 'last_standing' | 'max_rounds' | null;
  turnStartedAt: number;
  turnDeadlineAt: number | null;
  version: number;
  seed: number;
  events: GameEvent[];
  createdAt: number;
  updatedAt: number;
}

export type GameAction =
  | { type: 'ROLL_DICE' }
  | { type: 'PAY_AUDIT_BAIL' }
  | { type: 'USE_AUDIT_PASS' }
  | { type: 'BUY_PROPERTY' }
  | { type: 'DECLINE_PROPERTY' }
  | { type: 'PLACE_BID'; amount: number }
  | { type: 'PASS_AUCTION' }
  | { type: 'RESOLVE_AUCTION' }
  | { type: 'BUILD_MODULE'; tileIndex: number }
  | { type: 'SELL_MODULE'; tileIndex: number }
  | { type: 'MORTGAGE_PROPERTY'; tileIndex: number }
  | { type: 'UNMORTGAGE_PROPERTY'; tileIndex: number }
  | {
      type: 'PROPOSE_TRADE';
      toPlayerId: string;
      offeredCash: number;
      requestedCash: number;
      offeredTiles: number[];
      requestedTiles: number[];
      offeredAuditPasses?: number;
      requestedAuditPasses?: number;
    }
  | { type: 'RESPOND_TRADE'; tradeId: string; accept: boolean }
  | { type: 'CANCEL_TRADE'; tradeId: string }
  | { type: 'DECLARE_BANKRUPTCY' }
  | { type: 'END_TURN' }
  | { type: 'SEND_EMOTE'; emote: QuickEmote };

export type GameErrorCode =
  | 'NOT_YOUR_TURN'
  | 'INVALID_PHASE'
  | 'INVALID_ACTION'
  | 'INSUFFICIENT_FUNDS'
  | 'ALREADY_OWNED'
  | 'NOT_OWNER'
  | 'PROPERTY_MORTGAGED'
  | 'UNEVEN_BUILD'
  | 'MAX_LEVEL'
  | 'NO_MODULES'
  | 'CANNOT_TRADE'
  | 'BID_TOO_LOW'
  | 'AUCTION_EXPIRED'
  | 'PLAYER_BANKRUPT'
  | 'GAME_NOT_ACTIVE'
  | 'RATE_LIMITED';

export type ActionResult =
  | { ok: true; state: GameState; events: GameEvent[] }
  | { ok: false; error: GameErrorCode; message: string; state: GameState };

export interface RoomSummary {
  roomId: string;
  roomCode: string;
  hostPlayerId: string;
  phase: GamePhase;
  playerCount: number;
  maxPlayers: number;
  fastMode: boolean;
  asyncMode?: boolean;
  isPublic?: boolean;
  tournamentMode?: boolean;
  globalEventsEveryRounds?: number | null;
  round: number;
  createdAt: number;
}

export interface LeaderboardEntry {
  playerKey: string;
  displayName: string;
  elo: number;
  matchesPlayed: number;
  wins: number;
  updatedAt: number;
}

export interface MatchmakingQueueStatus {
  queued: boolean;
  position: number;
  queueSize: number;
  targetPlayers: number;
  fastMode: boolean;
}

export interface MatchmakingMatchFound {
  roomId: string;
  roomCode: string;
  playerId: string;
  sessionToken: string;
  state: GameState;
}

export interface ReplayPlayerSeed {
  id: string;
  name: string;
  color: string;
  token: string;
  isBot: boolean;
}

export interface ReplayStep {
  seq: number;
  kind: 'action' | 'timeout';
  playerId: string;
  action?: GameAction;
  now: number;
  dice?: DiceRoll;
}

export interface MatchReplayLog {
  roomId: string;
  roomCode: string;
  seed: number;
  startedAt: number;
  config: RoomConfig;
  players: ReplayPlayerSeed[];
  steps: ReplayStep[];
}

export interface ReplayFrame {
  stepIndex: number;
  step: ReplayStep | null;
  state: GameState;
  events: GameEvent[];
}

export interface MatchReplayData {
  matchId: string;
  roomCode: string;
  winnerId: string | null;
  winReason: 'last_standing' | 'max_rounds' | null;
  rounds: number;
  turns: number;
  startedAt: number;
  endedAt: number;
  replay: MatchReplayLog;
  frames: ReplayFrame[];
}

export interface RecentMatchPlayer {
  playerId: string;
  displayName: string;
  isBot: boolean;
  finalBalance: number;
  finalNetWorth: number;
  isBankrupt: boolean;
  bankruptOrder: number | null;
  placement: number;
}

export interface RecentMatchSummary {
  matchId: string;
  roomCode: string;
  winnerId: string | null;
  winReason: 'last_standing' | 'max_rounds' | null;
  rounds: number;
  turns: number;
  fastMode: boolean;
  startedAt: number;
  endedAt: number;
  players: RecentMatchPlayer[];
  hasReplay?: boolean;
}

export interface SocketAckError {
  ok: false;
  error: GameErrorCode | 'ROOM_NOT_FOUND' | 'ROOM_FULL' | 'UNAUTHORIZED';
  message: string;
}

export interface SocketAckSuccess<T = unknown> {
  ok: true;
  data: T;
}

export type SocketAck<T = unknown> = SocketAckSuccess<T> | SocketAckError;

export interface SocketClientEvents {
  'room:create': (
    payload: {
      playerName: string;
      playerKey?: string;
      config?: Partial<RoomConfig>;
      token?: string;
      color?: string;
    },
    ack?: (res: SocketAck<{ roomId: string; roomCode: string; playerId: string; sessionToken: string; state: GameState }>) => void,
  ) => void;
  'room:join': (
    payload: {
      roomCode: string;
      playerName: string;
      playerKey?: string;
      sessionToken?: string;
      token?: string;
      color?: string;
    },
    ack?: (res: SocketAck<{ roomId: string; roomCode: string; playerId: string; sessionToken: string; state: GameState }>) => void,
  ) => void;
  'room:leave': (ack?: (res: SocketAck<{ left: true }>) => void) => void;
  'room:add_bot': (
    payload?: { name?: string },
    ack?: (res: SocketAck<{ botId: string; state: GameState }>) => void,
  ) => void;
  'room:kick': (
    payload: { playerId: string },
    ack?: (res: SocketAck<{ kicked: true; state: GameState }>) => void,
  ) => void;
  'room:start': (ack?: (res: SocketAck<{ state: GameState }>) => void) => void;
  'matchmaking:join': (
    payload: {
      playerName: string;
      playerKey?: string;
      targetPlayers?: number;
      token?: string;
      color?: string;
    },
    ack?: (res: SocketAck<MatchmakingQueueStatus>) => void,
  ) => void;
  'matchmaking:leave': (ack?: (res: SocketAck<{ left: true }>) => void) => void;
  'game:action': (
    payload: GameAction,
    ack?: (res: SocketAck<{ state: GameState; events: GameEvent[] }>) => void,
  ) => void;
  'game:reconnect': (
    payload: { roomCode: string; playerId: string; sessionToken: string },
    ack?: (res: SocketAck<{ state: GameState }>) => void,
  ) => void;
  'game:emote': (payload: { emote: QuickEmote }) => void;
}

export interface SocketServerEvents {
  'room:updated': (payload: { summary: RoomSummary; state: GameState }) => void;
  'game:state': (payload: { state: GameState; events: GameEvent[] }) => void;
  'game:error': (payload: { error: GameErrorCode; message: string }) => void;
  'game:emote': (payload: { playerId: string; playerName: string; emote: QuickEmote; timestamp: number }) => void;
  'game:timer': (payload: { phase: GamePhase; deadlineAt: number | null; remainingMs: number }) => void;
  'matchmaking:status': (payload: MatchmakingQueueStatus) => void;
  'matchmaking:matched': (payload: MatchmakingMatchFound) => void;
}
