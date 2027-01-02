import {
  ALL_CARDS_BY_ID,
  AUCTION_MIN_INCREMENT,
  AUDIT_TILE_INDEX,
  BOARD_SIZE,
  CIVIC_FUND_CARDS,
  DEFAULT_GLOBAL_EVENTS_EVERY_ROUNDS,
  DEFAULT_ROOM_CONFIG,
  DEFAULT_TOURNAMENT_ELIMINATION_ROUNDS,
  DISTRICT_TILES,
  MARKET_EVENT_CARDS,
  MAX_AUDIT_TURNS,
  MAX_EVENT_LOG_SIZE,
  MAX_PROPERTY_LEVEL,
  MODULE_SELL_REFUND_RATE,
  OWNABLE_TILE_INDICES,
  PLAYER_COLORS,
  PLAYER_TOKENS,
  START_TILE_INDEX,
  UNMORTGAGE_INTEREST_RATE,
  getTileByIndex,
  isBuildableDistrict,
  isOwnableTile,
  type ActionResult,
  type CardDeckType,
  type CardDefinition,
  type GameAction,
  type GameErrorCode,
  type GameEvent,
  type GameState,
  type PlayerState,
  type PropertyState,
  type RoomConfig,
  type TradeOffer,
} from '@metropolis/shared';
import { calculateRent, ownsFullDistrict } from './rent.js';
import { createSeededRng, rollDice, shuffleWithRng, type RngFn } from './rng.js';
import { selectDeterministicGlobalEvent } from './tournament.js';

export interface CreatePlayerInput {
  id: string;
  name: string;
  color?: string;
  token?: string;
  isBot?: boolean;
  isConnected?: boolean;
}

export interface CreateGameOptions {
  roomId: string;
  roomCode: string;
  players: CreatePlayerInput[];
  config?: Partial<RoomConfig>;
  seed?: number;
  now?: number;
  startInLobby?: boolean;
}

export interface ApplyActionOptions {
  rng?: RngFn;
  now?: number;
}

export interface RuleCheckResult {
  ok: boolean;
  error?: GameErrorCode;
  message?: string;
}

function cloneState(state: GameState): GameState {
  return structuredClone(state);
}

function nextEventId(state: GameState, count: number): string {
  return `ev_${state.version}_${state.turnNumber}_${count}`;
}

function pushEvent(
  state: GameState,
  events: GameEvent[],
  event: Omit<GameEvent, 'id' | 'turnNumber' | 'timestamp'>,
  now: number,
): void {
  const full: GameEvent = {
    id: nextEventId(state, events.length + 1),
    turnNumber: state.turnNumber,
    timestamp: now,
    ...event,
  };
  events.push(full);
  state.events.push(full);
  if (state.events.length > MAX_EVENT_LOG_SIZE) {
    state.events.splice(0, state.events.length - MAX_EVENT_LOG_SIZE);
  }
}

function fail(
  state: GameState,
  error: GameErrorCode,
  message: string,
): ActionResult {
  return { ok: false, error, message, state };
}

function activePlayerIds(state: GameState): string[] {
  return state.playerOrder.filter((id) => {
    const p = state.players[id];
    return p !== undefined && !p.isBankrupt;
  });
}

export function getActivePlayer(state: GameState): PlayerState | undefined {
  const id = state.playerOrder[state.activePlayerIndex];
  return id ? state.players[id] : undefined;
}

export function createGameState(options: CreateGameOptions): GameState {
  const now = options.now ?? Date.now();
  const seed = options.seed ?? now;
  const rng = createSeededRng(seed);

  const baseConfig: RoomConfig = {
    ...DEFAULT_ROOM_CONFIG,
    ...options.config,
  };
  const config: RoomConfig = baseConfig.tournamentMode
    ? {
        ...baseConfig,
        globalEventsEveryRounds:
          options.config?.globalEventsEveryRounds === undefined
            ? DEFAULT_GLOBAL_EVENTS_EVERY_ROUNDS
            : options.config.globalEventsEveryRounds,
        tournamentEliminationEveryRounds:
          options.config?.tournamentEliminationEveryRounds === undefined
            ? DEFAULT_TOURNAMENT_ELIMINATION_ROUNDS
            : options.config.tournamentEliminationEveryRounds,
      }
    : baseConfig;

  const players: Record<string, PlayerState> = {};
  const playerOrder: string[] = [];

  options.players.forEach((input, idx) => {
    playerOrder.push(input.id);
    players[input.id] = {
      id: input.id,
      name: input.name,
      color: input.color ?? PLAYER_COLORS[idx % PLAYER_COLORS.length]!,
      token: input.token ?? PLAYER_TOKENS[idx % PLAYER_TOKENS.length]!,
      isBot: Boolean(input.isBot),
      isConnected: input.isConnected ?? true,
      disconnectedAt: null,
      balance: config.startingBalance,
      position: START_TILE_INDEX,
      inAudit: false,
      auditTurns: 0,
      auditPasses: 0,
      consecutiveDoubles: 0,
      isBankrupt: false,
      bankruptOrder: null,
      joinedAt: now,
    };
  });

  const properties: Record<number, PropertyState> = {};
  for (const tileIndex of OWNABLE_TILE_INDICES) {
    properties[tileIndex] = {
      tileIndex,
      ownerId: null,
      level: 0,
      mortgaged: false,
    };
  }

  const phase = options.startInLobby ? 'lobby' : 'awaiting_roll';

  const state: GameState = {
    roomId: options.roomId,
    roomCode: options.roomCode,
    phase,
    config,
    round: 1,
    turnNumber: 1,
    activePlayerIndex: 0,
    playerOrder,
    players,
    properties,
    deckOrders: {
      market_event: shuffleWithRng(
        MARKET_EVENT_CARDS.map((c) => c.id),
        rng,
      ),
      civic_fund: shuffleWithRng(
        CIVIC_FUND_CARDS.map((c) => c.id),
        rng,
      ),
    },
    lastCard: null,
    lastDice: null,
    pendingTileIndex: null,
    pendingDebt: null,
    auction: null,
    trades: [],
    rolledDoublesThisTurn: false,
    mustEndTurn: false,
    inflationRate: 1,
    activeGlobalEvent: null,
    winnerId: null,
    winReason: null,
    turnStartedAt: now,
    turnDeadlineAt: phase === 'awaiting_roll' ? now + config.turnTimeoutMs : null,
    version: 1,
    seed,
    events: [],
    createdAt: now,
    updatedAt: now,
  };

  if (phase === 'awaiting_roll') {
    const startEvents: GameEvent[] = [];
    pushEvent(
      state,
      startEvents,
      {
        type: 'game_started',
        message: `Partida iniciada en la sala ${options.roomCode}.`,
      },
      now,
    );
  }

  return state;
}

export function calculateNetWorth(state: GameState, playerId: string): number {
  const player = state.players[playerId];
  if (!player || player.isBankrupt) return 0;

  let total = player.balance;
  for (const prop of Object.values(state.properties)) {
    if (prop.ownerId !== playerId) continue;
    const tile = getTileByIndex(prop.tileIndex);
    if (prop.mortgaged) {
      total += tile.mortgageValue ?? 0;
    } else {
      total += tile.price ?? 0;
    }
    if (prop.level > 0 && tile.moduleCost) {
      total += prop.level * tile.moduleCost;
    }
  }
  return total;
}

export function calculateLiquidationValue(state: GameState, playerId: string): number {
  const player = state.players[playerId];
  if (!player || player.isBankrupt) return 0;

  let total = player.balance;
  for (const prop of Object.values(state.properties)) {
    if (prop.ownerId !== playerId) continue;
    const tile = getTileByIndex(prop.tileIndex);
    if (prop.level > 0 && tile.moduleCost) {
      total += prop.level * Math.floor(tile.moduleCost * MODULE_SELL_REFUND_RATE);
    }
    if (!prop.mortgaged) {
      total += tile.mortgageValue ?? 0;
    }
  }
  return total;
}

export function canBuildModule(
  state: GameState,
  playerId: string,
  tileIndex: number,
): RuleCheckResult {
  const player = state.players[playerId];
  const tile = getTileByIndex(tileIndex);
  const prop = state.properties[tile.index];

  if (!player || player.isBankrupt) {
    return { ok: false, error: 'PLAYER_BANKRUPT', message: 'Jugador en bancarrota.' };
  }
  if (tile.type !== 'property' || !tile.district || !isBuildableDistrict(tile.district) || !tile.moduleCost) {
    return { ok: false, error: 'INVALID_ACTION', message: 'Esta casilla no admite Módulos.' };
  }
  if (!prop || prop.ownerId !== playerId) {
    return { ok: false, error: 'NOT_OWNER', message: 'No eres propietario de esta casilla.' };
  }
  if (!ownsFullDistrict(state, playerId, tile.district)) {
    return { ok: false, error: 'INVALID_ACTION', message: 'Necesitas todo el distrito para construir.' };
  }
  const districtIndices = DISTRICT_TILES[tile.district];
  for (const idx of districtIndices) {
    if (state.properties[idx]?.mortgaged) {
      return { ok: false, error: 'PROPERTY_MORTGAGED', message: 'No puedes construir con propiedades hipotecadas en el distrito.' };
    }
  }
  if (prop.level >= MAX_PROPERTY_LEVEL) {
    return { ok: false, error: 'MAX_LEVEL', message: 'Esta propiedad ya tiene una Torre máxima.' };
  }
  const minLevel = Math.min(...districtIndices.map((idx) => state.properties[idx]?.level ?? 0));
  if (prop.level > minLevel) {
    return { ok: false, error: 'UNEVEN_BUILD', message: 'Debes construir de forma equilibrada en el distrito.' };
  }
  if (player.balance < tile.moduleCost) {
    return { ok: false, error: 'INSUFFICIENT_FUNDS', message: 'Créditos insuficientes para construir.' };
  }
  return { ok: true };
}

export function canSellModule(
  state: GameState,
  playerId: string,
  tileIndex: number,
): RuleCheckResult {
  const player = state.players[playerId];
  const tile = getTileByIndex(tileIndex);
  const prop = state.properties[tile.index];

  if (!player || player.isBankrupt) {
    return { ok: false, error: 'PLAYER_BANKRUPT', message: 'Jugador en bancarrota.' };
  }
  if (tile.type !== 'property' || !tile.district || !isBuildableDistrict(tile.district) || !tile.moduleCost) {
    return { ok: false, error: 'INVALID_ACTION', message: 'Esta casilla no tiene Módulos.' };
  }
  if (!prop || prop.ownerId !== playerId) {
    return { ok: false, error: 'NOT_OWNER', message: 'No eres propietario de esta casilla.' };
  }
  if (prop.level <= 0) {
    return { ok: false, error: 'NO_MODULES', message: 'Esta propiedad no tiene Módulos para vender.' };
  }
  const districtIndices = DISTRICT_TILES[tile.district];
  const maxLevel = Math.max(...districtIndices.map((idx) => state.properties[idx]?.level ?? 0));
  if (prop.level < maxLevel) {
    return { ok: false, error: 'UNEVEN_BUILD', message: 'Debes vender primero en la casilla con más nivel del distrito.' };
  }
  return { ok: true };
}

export function getUnmortgageCost(tileIndex: number): number {
  const tile = getTileByIndex(tileIndex);
  const base = tile.mortgageValue ?? 0;
  return Math.ceil(base * (1 + UNMORTGAGE_INTEREST_RATE));
}

export function getAvailableActions(
  state: GameState,
  playerId: string,
): GameAction['type'][] {
  const player = state.players[playerId];
  if (!player || player.isBankrupt || state.phase === 'game_over' || state.phase === 'lobby') {
    return [];
  }

  const actions: GameAction['type'][] = ['SEND_EMOTE'];
  const isActive = state.playerOrder[state.activePlayerIndex] === playerId;

  if (state.phase === 'auction') {
    if (state.auction && !state.auction.passedPlayerIds.includes(playerId)) {
      if (state.auction.highestBidderId !== playerId) {
        const minBid = state.auction.highestBidderId
          ? state.auction.currentBid + state.auction.minIncrement
          : state.auction.minIncrement;
        if (player.balance >= minBid) {
          actions.push('PLACE_BID');
        }
        actions.push('PASS_AUCTION');
      }
    }
    return actions;
  }

  if (state.phase === 'resolving_debt') {
    if (state.pendingDebt?.playerId === playerId) {
      if (hasSellableModule(state, playerId)) actions.push('SELL_MODULE');
      if (hasMortgageableProperty(state, playerId)) actions.push('MORTGAGE_PROPERTY');
      actions.push('DECLARE_BANKRUPTCY');
    }
    return actions;
  }

  if (state.phase === 'awaiting_purchase') {
    if (isActive && state.pendingTileIndex !== null) {
      const tile = getTileByIndex(state.pendingTileIndex);
      if (tile.price !== undefined && player.balance >= tile.price) {
        actions.push('BUY_PROPERTY');
      }
      actions.push('DECLINE_PROPERTY');
    }
    return actions;
  }

  if (state.phase === 'awaiting_roll' && isActive) {
    if (player.inAudit) {
      if (player.balance >= state.config.auditBailAmount) {
        actions.push('PAY_AUDIT_BAIL');
      }
      if (player.auditPasses > 0) {
        actions.push('USE_AUDIT_PASS');
      }
    }
    actions.push('ROLL_DICE');
    if (hasBuildableProperty(state, playerId)) actions.push('BUILD_MODULE');
    if (hasSellableModule(state, playerId)) actions.push('SELL_MODULE');
    if (hasMortgageableProperty(state, playerId)) actions.push('MORTGAGE_PROPERTY');
    if (hasUnmortgageableProperty(state, playerId)) actions.push('UNMORTGAGE_PROPERTY');
    actions.push('PROPOSE_TRADE');
  }

  if (state.phase === 'free_action' && isActive) {
    if (state.rolledDoublesThisTurn && !player.inAudit && !state.mustEndTurn) {
      actions.push('ROLL_DICE');
    }
    actions.push('END_TURN');
    if (hasBuildableProperty(state, playerId)) actions.push('BUILD_MODULE');
    if (hasSellableModule(state, playerId)) actions.push('SELL_MODULE');
    if (hasMortgageableProperty(state, playerId)) actions.push('MORTGAGE_PROPERTY');
    if (hasUnmortgageableProperty(state, playerId)) actions.push('UNMORTGAGE_PROPERTY');
    actions.push('PROPOSE_TRADE');
  }

  if (state.trades.some((t) => t.status === 'pending' && t.toPlayerId === playerId)) {
    actions.push('RESPOND_TRADE');
  }
  if (state.trades.some((t) => t.status === 'pending' && t.fromPlayerId === playerId)) {
    actions.push('CANCEL_TRADE');
  }

  return actions;
}

function hasBuildableProperty(state: GameState, playerId: string): boolean {
  return OWNABLE_TILE_INDICES.some((idx) => canBuildModule(state, playerId, idx).ok);
}

function hasSellableModule(state: GameState, playerId: string): boolean {
  return OWNABLE_TILE_INDICES.some((idx) => canSellModule(state, playerId, idx).ok);
}

function hasMortgageableProperty(state: GameState, playerId: string): boolean {
  return Object.values(state.properties).some((prop) => {
    if (prop.ownerId !== playerId || prop.mortgaged) return false;
    const tile = getTileByIndex(prop.tileIndex);
    if (tile.district && isBuildableDistrict(tile.district)) {
      return DISTRICT_TILES[tile.district].every((idx) => (state.properties[idx]?.level ?? 0) === 0);
    }
    return true;
  });
}

function hasUnmortgageableProperty(state: GameState, playerId: string): boolean {
  const player = state.players[playerId];
  if (!player) return false;
  return Object.values(state.properties).some((prop) => {
    if (prop.ownerId !== playerId || !prop.mortgaged) return false;
    return player.balance >= getUnmortgageCost(prop.tileIndex);
  });
}

function getEffectiveRng(state: GameState, rng?: RngFn): RngFn {
  if (rng) return rng;
  return createSeededRng((state.seed + state.version * 7919 + state.turnNumber * 104729) >>> 0);
}

function sendPlayerToAudit(
  state: GameState,
  player: PlayerState,
  events: GameEvent[],
  now: number,
  reason: string,
): void {
  player.position = AUDIT_TILE_INDEX;
  player.inAudit = true;
  player.auditTurns = 0;
  player.consecutiveDoubles = 0;
  state.rolledDoublesThisTurn = false;
  state.mustEndTurn = true;
  state.pendingTileIndex = null;
  state.phase = 'free_action';
  state.turnDeadlineAt = now + state.config.turnTimeoutMs;

  pushEvent(
    state,
    events,
    {
      type: 'audit_entered',
      playerId: player.id,
      message: `${player.name} fue remitido a Auditoría Fiscal (${reason}).`,
      payload: { reason },
    },
    now,
  );
}

function chargePlayer(
  state: GameState,
  player: PlayerState,
  amount: number,
  creditorId: string | null,
  reason: string,
  events: GameEvent[],
  now: number,
): boolean {
  if (amount <= 0) return true;

  if (player.balance >= amount) {
    player.balance -= amount;
    if (creditorId) {
      const creditor = state.players[creditorId];
      if (creditor && !creditor.isBankrupt) {
        creditor.balance += amount;
      }
    }
    return true;
  }

  state.pendingDebt = {
    playerId: player.id,
    creditorId,
    amount,
    reason,
    createdAt: now,
  };
  state.phase = 'resolving_debt';
  state.turnDeadlineAt = now + state.config.turnTimeoutMs;

  pushEvent(
    state,
    events,
    {
      type: 'debt_created',
      playerId: player.id,
      message: `${player.name} debe reunir ${amount} CR (${reason}).`,
      payload: { amount, creditorId, reason },
    },
    now,
  );

  return false;
}

function maybeSettlePendingDebt(
  state: GameState,
  events: GameEvent[],
  now: number,
): void {
  const debt = state.pendingDebt;
  if (!debt) return;
  const debtor = state.players[debt.playerId];
  if (!debtor) return;

  if (debtor.balance >= debt.amount) {
    debtor.balance -= debt.amount;
    if (debt.creditorId) {
      const creditor = state.players[debt.creditorId];
      if (creditor && !creditor.isBankrupt) {
        creditor.balance += debt.amount;
      }
    }
    pushEvent(
      state,
      events,
      {
        type: 'debt_resolved',
        playerId: debtor.id,
        message: `${debtor.name} liquidó su deuda de ${debt.amount} CR.`,
        payload: { amount: debt.amount, creditorId: debt.creditorId },
      },
      now,
    );
    state.pendingDebt = null;
    state.phase = 'free_action';
    state.turnDeadlineAt = now + state.config.turnTimeoutMs;
  }
}

function drawCard(
  state: GameState,
  deck: CardDeckType,
): CardDefinition {
  const order = state.deckOrders[deck];
  const cardId = order.shift();
  if (!cardId) {
    const fallbackDeck = deck === 'market_event' ? MARKET_EVENT_CARDS : CIVIC_FUND_CARDS;
    const card = fallbackDeck[0]!;
    state.deckOrders[deck] = fallbackDeck.map((c) => c.id);
    return card;
  }
  order.push(cardId);
  return ALL_CARDS_BY_ID[cardId]!;
}

function resolveCardEffect(
  state: GameState,
  player: PlayerState,
  deck: CardDeckType,
  diceTotal: number,
  events: GameEvent[],
  now: number,
): void {
  const card = drawCard(state, deck);
  state.lastCard = card;

  pushEvent(
    state,
    events,
    {
      type: 'card_drawn',
      playerId: player.id,
      message: `${player.name} sacó "${card.title}": ${card.text}`,
      payload: { card },
    },
    now,
  );

  switch (card.effect) {
    case 'credit': {
      player.balance += card.amount ?? 0;
      state.phase = 'free_action';
      return;
    }
    case 'debit': {
      const paid = chargePlayer(
        state,
        player,
        card.amount ?? 0,
        null,
        card.title,
        events,
        now,
      );
      if (paid) state.phase = 'free_action';
      return;
    }
    case 'audit_pass': {
      player.auditPasses += 1;
      state.phase = 'free_action';
      return;
    }
    case 'go_to_audit': {
      sendPlayerToAudit(state, player, events, now, card.title);
      return;
    }
    case 'move_to': {
      const target = card.tileIndex ?? START_TILE_INDEX;
      const passedStart = target < player.position || (target === START_TILE_INDEX && player.position !== START_TILE_INDEX);
      if (passedStart && target !== AUDIT_TILE_INDEX) {
        player.balance += state.config.salaryAmount;
        pushEvent(
          state,
          events,
          {
            type: 'passed_start',
            playerId: player.id,
            message: `${player.name} pasó por Punto Cero y cobró ${state.config.salaryAmount} CR.`,
            payload: { amount: state.config.salaryAmount },
          },
          now,
        );
      }
      player.position = target;
      pushEvent(
        state,
        events,
        {
          type: 'player_moved',
          playerId: player.id,
          message: `${player.name} se movió a ${getTileByIndex(target).name}.`,
          payload: { to: target },
        },
        now,
      );
      resolveLanding(state, player, diceTotal, events, now, true);
      return;
    }
    case 'move_relative': {
      const steps = card.steps ?? 0;
      const rawNext = player.position + steps;
      const nextPos = ((rawNext % BOARD_SIZE) + BOARD_SIZE) % BOARD_SIZE;
      if (steps > 0 && rawNext >= BOARD_SIZE) {
        player.balance += state.config.salaryAmount;
        pushEvent(
          state,
          events,
          {
            type: 'passed_start',
            playerId: player.id,
            message: `${player.name} pasó por Punto Cero y cobró ${state.config.salaryAmount} CR.`,
            payload: { amount: state.config.salaryAmount },
          },
          now,
        );
      }
      player.position = nextPos;
      pushEvent(
        state,
        events,
        {
          type: 'player_moved',
          playerId: player.id,
          message: `${player.name} se movió a ${getTileByIndex(nextPos).name}.`,
          payload: { to: nextPos, steps },
        },
        now,
      );
      resolveLanding(state, player, diceTotal, events, now, true);
      return;
    }
    case 'pay_per_module': {
      let modules = 0;
      let towers = 0;
      for (const prop of Object.values(state.properties)) {
        if (prop.ownerId !== player.id) continue;
        if (prop.level === MAX_PROPERTY_LEVEL) {
          towers += 1;
        } else {
          modules += prop.level;
        }
      }
      const total = modules * (card.perModuleAmount ?? 0) + towers * (card.perTowerAmount ?? 0);
      if (total > 0) {
        const paid = chargePlayer(state, player, total, null, card.title, events, now);
        if (paid) state.phase = 'free_action';
      } else {
        state.phase = 'free_action';
      }
      return;
    }
    case 'collect_from_all': {
      const perPlayer = card.amount ?? 0;
      let collected = 0;
      for (const otherId of activePlayerIds(state)) {
        if (otherId === player.id) continue;
        const other = state.players[otherId]!;
        const transfer = Math.min(other.balance, perPlayer);
        other.balance -= transfer;
        collected += transfer;
      }
      player.balance += collected;
      state.phase = 'free_action';
      return;
    }
  }
}

function resolveLanding(
  state: GameState,
  player: PlayerState,
  diceTotal: number,
  events: GameEvent[],
  now: number,
  fromCard = false,
): void {
  const tile = getTileByIndex(player.position);

  switch (tile.type) {
    case 'start':
    case 'plaza':
    case 'audit': {
      state.phase = 'free_action';
      state.turnDeadlineAt = now + state.config.turnTimeoutMs;
      return;
    }
    case 'go_to_audit': {
      sendPlayerToAudit(state, player, events, now, 'Citación Fiscal');
      return;
    }
    case 'tax': {
      const baseTax = tile.taxAmount ?? 120;
      const tax = Math.round(baseTax * (state.inflationRate > 0 ? state.inflationRate : 1));
      const paid = chargePlayer(state, player, tax, null, tile.name, events, now);
      if (paid) {
        pushEvent(
          state,
          events,
          {
            type: 'tax_paid',
            playerId: player.id,
            message: `${player.name} pagó ${tax} CR en ${tile.name}.`,
            payload: { amount: tax, tileIndex: tile.index },
          },
          now,
        );
        state.phase = 'free_action';
        state.turnDeadlineAt = now + state.config.turnTimeoutMs;
      }
      return;
    }
    case 'market_event':
    case 'civic_fund': {
      if (fromCard) {
        state.phase = 'free_action';
        state.turnDeadlineAt = now + state.config.turnTimeoutMs;
        return;
      }
      resolveCardEffect(state, player, tile.type, diceTotal, events, now);
      if (state.phase === 'free_action') {
        state.turnDeadlineAt = now + state.config.turnTimeoutMs;
      }
      return;
    }
    case 'property':
    case 'transit':
    case 'utility': {
      const prop = state.properties[tile.index];
      if (!prop || !prop.ownerId) {
        state.pendingTileIndex = tile.index;
        state.phase = 'awaiting_purchase';
        state.turnDeadlineAt = now + state.config.turnTimeoutMs;
        return;
      }
      if (prop.ownerId === player.id || prop.mortgaged) {
        state.phase = 'free_action';
        state.turnDeadlineAt = now + state.config.turnTimeoutMs;
        return;
      }
      const rent = calculateRent(state, tile.index, diceTotal);
      const owner = state.players[prop.ownerId];
      if (rent > 0 && owner && !owner.isBankrupt) {
        const paid = chargePlayer(
          state,
          player,
          rent,
          owner.id,
          `Alquiler de ${tile.name}`,
          events,
          now,
        );
        if (paid) {
          pushEvent(
            state,
            events,
            {
              type: 'rent_paid',
              playerId: player.id,
              message: `${player.name} pagó ${rent} CR de alquiler a ${owner.name} por ${tile.name}.`,
              payload: { amount: rent, toPlayerId: owner.id, tileIndex: tile.index },
            },
            now,
          );
          state.phase = 'free_action';
          state.turnDeadlineAt = now + state.config.turnTimeoutMs;
        }
      } else {
        state.phase = 'free_action';
        state.turnDeadlineAt = now + state.config.turnTimeoutMs;
      }
      return;
    }
  }
}

function startAuction(
  state: GameState,
  tileIndex: number,
  events: GameEvent[],
  now: number,
): void {
  const tile = getTileByIndex(tileIndex);
  state.pendingTileIndex = null;
  state.auction = {
    tileIndex,
    currentBid: 0,
    highestBidderId: null,
    passedPlayerIds: [],
    minIncrement: AUCTION_MIN_INCREMENT,
    startedAt: now,
    expiresAt: now + state.config.auctionTimeoutMs,
    bidHistory: [],
  };
  state.phase = 'auction';
  state.turnDeadlineAt = state.auction.expiresAt;

  pushEvent(
    state,
    events,
    {
      type: 'auction_started',
      message: `Subasta pública iniciada por ${tile.name}.`,
      payload: { tileIndex, expiresAt: state.auction.expiresAt },
    },
    now,
  );
}

function finalizeAuction(
  state: GameState,
  events: GameEvent[],
  now: number,
): void {
  const auction = state.auction;
  if (!auction) return;
  const tile = getTileByIndex(auction.tileIndex);

  if (auction.highestBidderId && auction.currentBid > 0) {
    const winner = state.players[auction.highestBidderId];
    const prop = state.properties[auction.tileIndex];
    if (winner && !winner.isBankrupt && prop && winner.balance >= auction.currentBid) {
      winner.balance -= auction.currentBid;
      prop.ownerId = winner.id;
      pushEvent(
        state,
        events,
        {
          type: 'auction_resolved',
          playerId: winner.id,
          message: `${winner.name} ganó la subasta de ${tile.name} por ${auction.currentBid} CR.`,
          payload: { tileIndex: auction.tileIndex, amount: auction.currentBid, winnerId: winner.id },
        },
        now,
      );
    } else {
      pushEvent(
        state,
        events,
        {
          type: 'auction_resolved',
          message: `Subasta de ${tile.name} cerrada sin adjudicación.`,
          payload: { tileIndex: auction.tileIndex, winnerId: null, amount: 0 },
        },
        now,
      );
    }
  } else {
    pushEvent(
      state,
      events,
      {
        type: 'auction_resolved',
        message: `Nadie pujó por ${tile.name}. Permanece libre.`,
        payload: { tileIndex: auction.tileIndex, winnerId: null, amount: 0 },
      },
      now,
    );
  }

  state.auction = null;
  state.phase = 'free_action';
  state.turnDeadlineAt = now + state.config.turnTimeoutMs;
}

function checkGameOverByLastStanding(
  state: GameState,
  events: GameEvent[],
  now: number,
): boolean {
  const alive = activePlayerIds(state);
  if (alive.length <= 1) {
    state.phase = 'game_over';
    state.winnerId = alive[0] ?? null;
    state.winReason = 'last_standing';
    state.turnDeadlineAt = null;
    const winnerName = state.winnerId ? state.players[state.winnerId]?.name : 'Nadie';
    pushEvent(
      state,
      events,
      {
        type: 'game_over',
        playerId: state.winnerId ?? undefined,
        message: `¡Fin de partida! ${winnerName} gana Metrópolis como último jugador activo.`,
        payload: { winnerId: state.winnerId, reason: 'last_standing' },
      },
      now,
    );
    return true;
  }
  return false;
}

function advanceTurn(
  state: GameState,
  events: GameEvent[],
  now: number,
  skipDoubleBonus = false,
): void {
  if (checkGameOverByLastStanding(state, events, now)) return;

  const current = getActivePlayer(state);
  if (
    !skipDoubleBonus &&
    current &&
    !current.isBankrupt &&
    state.rolledDoublesThisTurn &&
    !current.inAudit &&
    !state.mustEndTurn
  ) {
    state.rolledDoublesThisTurn = false;
    state.phase = 'awaiting_roll';
    state.turnStartedAt = now;
    state.turnDeadlineAt = now + state.config.turnTimeoutMs;
    return;
  }

  const prevIndex = state.activePlayerIndex;
  const totalPlayers = state.playerOrder.length;
  let nextIndex = prevIndex;
  let wrapped = false;

  for (let i = 1; i <= totalPlayers; i += 1) {
    const candidate = (prevIndex + i) % totalPlayers;
    if (candidate <= prevIndex) wrapped = true;
    const id = state.playerOrder[candidate]!;
    if (!state.players[id]?.isBankrupt) {
      nextIndex = candidate;
      break;
    }
  }

  if (current) {
    current.consecutiveDoubles = 0;
  }

  state.activePlayerIndex = nextIndex;
  state.turnNumber += 1;
  state.rolledDoublesThisTurn = false;
  state.mustEndTurn = false;
  state.pendingTileIndex = null;
  state.lastCard = null;
  state.phase = 'awaiting_roll';
  state.turnStartedAt = now;
  state.turnDeadlineAt = now + state.config.turnTimeoutMs;

  if (wrapped) {
    state.round += 1;
    pushEvent(
      state,
      events,
      {
        type: 'round_started',
        message: `Inicia la ronda ${state.round}.`,
        payload: { round: state.round },
      },
      now,
    );

    if (state.activeGlobalEvent && state.round >= state.activeGlobalEvent.expiresAtRound) {
      state.activeGlobalEvent = null;
    }

    const reachedMaxRounds = Boolean(state.config.maxRounds && state.round > state.config.maxRounds);

    if (!reachedMaxRounds) {
      const globalInterval = state.config.globalEventsEveryRounds ?? null;
      if (
        globalInterval &&
        globalInterval > 0 &&
        state.round > 1 &&
        (state.round - 1) % globalInterval === 0
      ) {
        const def = selectDeterministicGlobalEvent(state.seed, state.round);
        const alive = activePlayerIds(state);
        if (def.cashBonusPerPlayer && def.cashBonusPerPlayer > 0) {
          for (const pid of alive) {
            const p = state.players[pid];
            if (p) p.balance += def.cashBonusPerPlayer;
          }
        }
        if (def.rebatePerUnmortgagedProperty && def.rebatePerUnmortgagedProperty > 0) {
          for (const pid of alive) {
            const p = state.players[pid];
            if (!p) continue;
            const ownedActiveCount = Object.values(state.properties).filter(
              (prop) => prop.ownerId === pid && !prop.mortgaged,
            ).length;
            p.balance += ownedActiveCount * def.rebatePerUnmortgagedProperty;
          }
        }
        state.activeGlobalEvent = {
          type: def.id,
          title: def.title,
          description: def.description,
          triggeredAtRound: state.round,
          expiresAtRound: state.round + globalInterval,
          rentMultiplier: def.rentMultiplier ?? 1,
          transitRentMultiplier: def.transitRentMultiplier ?? 1,
        };
        pushEvent(
          state,
          events,
          {
            type: 'global_event_triggered',
            message: `Evento global: ${def.title} — ${def.description}`,
            payload: {
              eventType: def.id,
              round: state.round,
              expiresAtRound: state.round + globalInterval,
              rentMultiplier: state.activeGlobalEvent.rentMultiplier,
              transitRentMultiplier: state.activeGlobalEvent.transitRentMultiplier,
            },
          },
          now,
        );
      }

      const elimInterval = state.config.tournamentMode
        ? state.config.tournamentEliminationEveryRounds === undefined
          ? DEFAULT_TOURNAMENT_ELIMINATION_ROUNDS
          : state.config.tournamentEliminationEveryRounds
        : null;
      if (
        elimInterval &&
        elimInterval > 0 &&
        state.round > 1 &&
        (state.round - 1) % elimInterval === 0
      ) {
        const alive = activePlayerIds(state);
        if (alive.length > 1) {
          let targetId = alive[0]!;
          let lowestWorth = Infinity;
          let lowestBalance = Infinity;
          for (const pid of alive) {
            const worth = calculateNetWorth(state, pid);
            const bal = state.players[pid]?.balance ?? 0;
            if (worth < lowestWorth || (worth === lowestWorth && bal <= lowestBalance)) {
              lowestWorth = worth;
              lowestBalance = bal;
              targetId = pid;
            }
          }
          const eliminated = state.players[targetId]!;
          forfeitPlayerAssets(state, eliminated, null);
          pushEvent(
            state,
            events,
            {
              type: 'tournament_eliminated',
              playerId: eliminated.id,
              message: `Eliminación de torneo (ronda ${state.round}): ${eliminated.name} queda eliminado con ${lowestWorth} CR de patrimonio.`,
              payload: {
                round: state.round,
                netWorth: lowestWorth,
              },
            },
            now,
          );

          if (checkGameOverByLastStanding(state, events, now)) {
            return;
          }

          const currentActiveId = state.playerOrder[state.activePlayerIndex];
          if (!currentActiveId || state.players[currentActiveId]?.isBankrupt) {
            for (let i = 1; i <= state.playerOrder.length; i += 1) {
              const cand = (state.activePlayerIndex + i) % state.playerOrder.length;
              const cid = state.playerOrder[cand]!;
              if (!state.players[cid]?.isBankrupt) {
                state.activePlayerIndex = cand;
                break;
              }
            }
          }
        }
      }

      if (
        state.config.inflationEveryRounds &&
        state.round > 1 &&
        (state.round - 1) % state.config.inflationEveryRounds === 0
      ) {
        state.inflationRate = Number(
          (state.inflationRate + state.config.inflationStepRate).toFixed(2),
        );
        pushEvent(
          state,
          events,
          {
            type: 'inflation_increased',
            message: `Inflación progresiva aplicada: alquileres y tasas ×${state.inflationRate.toFixed(2)}.`,
            payload: { inflationRate: state.inflationRate },
          },
          now,
        );
      }
    }

    if (reachedMaxRounds) {
      const alive = activePlayerIds(state);
      let bestId = alive[0] ?? null;
      let bestWorth = -Infinity;
      for (const id of alive) {
        const worth = calculateNetWorth(state, id);
        if (worth > bestWorth) {
          bestWorth = worth;
          bestId = id;
        }
      }
      state.phase = 'game_over';
      state.winnerId = bestId;
      state.winReason = 'max_rounds';
      state.turnDeadlineAt = null;
      const winnerName = bestId ? state.players[bestId]?.name : 'Nadie';
      pushEvent(
        state,
        events,
        {
          type: 'game_over',
          playerId: bestId ?? undefined,
          message: `¡Límite de rondas alcanzado! ${winnerName} gana con un patrimonio de ${bestWorth} CR.`,
          payload: { winnerId: bestId, reason: 'max_rounds', netWorth: bestWorth },
        },
        now,
      );
    }
  }
}

function forfeitPlayerAssets(
  state: GameState,
  debtor: PlayerState,
  creditorId: string | null,
): PlayerState | undefined {
  const bankruptCount = Object.values(state.players).filter((p) => p.isBankrupt).length;
  debtor.isBankrupt = true;
  debtor.bankruptOrder = bankruptCount + 1;
  debtor.inAudit = false;

  const creditor = creditorId ? state.players[creditorId] : undefined;
  if (creditor && !creditor.isBankrupt) {
    creditor.balance += debtor.balance;
    creditor.auditPasses += debtor.auditPasses;
    debtor.balance = 0;
    debtor.auditPasses = 0;
    for (const prop of Object.values(state.properties)) {
      if (prop.ownerId === debtor.id) {
        prop.ownerId = creditor.id;
      }
    }
  } else {
    debtor.balance = 0;
    debtor.auditPasses = 0;
    for (const prop of Object.values(state.properties)) {
      if (prop.ownerId === debtor.id) {
        prop.ownerId = null;
        prop.level = 0;
        prop.mortgaged = false;
      }
    }
  }

  // Cancel any pending trades involving the bankrupt/eliminated player
  for (const trade of state.trades) {
    if (
      trade.status === 'pending' &&
      (trade.fromPlayerId === debtor.id || trade.toPlayerId === debtor.id)
    ) {
      trade.status = 'cancelled';
    }
  }

  return creditor;
}

function executeBankruptcy(
  state: GameState,
  debtor: PlayerState,
  creditorId: string | null,
  events: GameEvent[],
  now: number,
): void {
  const creditor = forfeitPlayerAssets(state, debtor, creditorId);

  state.pendingDebt = null;
  state.pendingTileIndex = null;

  pushEvent(
    state,
    events,
    {
      type: 'player_bankrupt',
      playerId: debtor.id,
      message: creditor && !creditor.isBankrupt
        ? `${debtor.name} cayó en bancarrota y transfirió sus activos a ${creditor.name}.`
        : `${debtor.name} cayó en bancarrota y devolvió sus activos a la tesorería.`,
      payload: { creditorId: creditor?.id ?? null },
    },
    now,
  );

  advanceTurn(state, events, now, true);
}

/**
 * Pure authoritative state transition function.
 * Never mutates the input `state`. Always returns a new state on success
 * or the original untouched `state` on validation failure.
 */
export function applyAction(
  originalState: GameState,
  playerId: string,
  action: GameAction,
  options?: ApplyActionOptions,
): ActionResult {
  const now = options?.now ?? Date.now();
  const playerOrig = originalState.players[playerId];

  if (!playerOrig) {
    return fail(originalState, 'INVALID_ACTION', 'Jugador no encontrado en la partida.');
  }

  if (originalState.phase === 'lobby' || originalState.phase === 'game_over') {
    return fail(originalState, 'GAME_NOT_ACTIVE', 'La partida no está activa.');
  }

  if (playerOrig.isBankrupt) {
    return fail(originalState, 'PLAYER_BANKRUPT', 'Un jugador en bancarrota solo puede observar.');
  }

  const state = cloneState(originalState);
  const player = state.players[playerId]!;
  const events: GameEvent[] = [];
  const isActive = state.playerOrder[state.activePlayerIndex] === playerId;

  const commit = (): ActionResult => {
    state.version += 1;
    state.updatedAt = now;
    return { ok: true, state, events };
  };

  switch (action.type) {
    case 'SEND_EMOTE': {
      pushEvent(
        state,
        events,
        {
          type: 'emote_sent',
          playerId,
          message: `${player.name} envió una reacción.`,
          payload: { emote: action.emote },
        },
        now,
      );
      return commit();
    }

    case 'PAY_AUDIT_BAIL': {
      if (!isActive) return fail(originalState, 'NOT_YOUR_TURN', 'No es tu turno.');
      if (state.phase !== 'awaiting_roll') {
        return fail(originalState, 'INVALID_PHASE', 'Solo puedes pagar la fianza al iniciar el turno.');
      }
      if (!player.inAudit) {
        return fail(originalState, 'INVALID_ACTION', 'No estás en Auditoría Fiscal.');
      }
      const bail = state.config.auditBailAmount;
      if (player.balance < bail) {
        return fail(originalState, 'INSUFFICIENT_FUNDS', `Necesitas ${bail} CR para pagar la fianza.`);
      }
      player.balance -= bail;
      player.inAudit = false;
      player.auditTurns = 0;
      pushEvent(
        state,
        events,
        {
          type: 'audit_exited',
          playerId,
          message: `${player.name} pagó ${bail} CR y salió de Auditoría Fiscal.`,
          payload: { method: 'bail', amount: bail },
        },
        now,
      );
      return commit();
    }

    case 'USE_AUDIT_PASS': {
      if (!isActive) return fail(originalState, 'NOT_YOUR_TURN', 'No es tu turno.');
      if (state.phase !== 'awaiting_roll') {
        return fail(originalState, 'INVALID_PHASE', 'Solo puedes usar el pase al iniciar el turno.');
      }
      if (!player.inAudit || player.auditPasses <= 0) {
        return fail(originalState, 'INVALID_ACTION', 'No tienes un pase disponible o no estás en Auditoría.');
      }
      player.auditPasses -= 1;
      player.inAudit = false;
      player.auditTurns = 0;
      pushEvent(
        state,
        events,
        {
          type: 'audit_exited',
          playerId,
          message: `${player.name} usó un pase y salió de Auditoría Fiscal.`,
          payload: { method: 'pass' },
        },
        now,
      );
      return commit();
    }

    case 'ROLL_DICE': {
      if (!isActive) return fail(originalState, 'NOT_YOUR_TURN', 'No es tu turno.');
      const canRollBonus =
        state.phase === 'free_action' &&
        state.rolledDoublesThisTurn &&
        !player.inAudit &&
        !state.mustEndTurn;
      if (state.phase !== 'awaiting_roll' && !canRollBonus) {
        return fail(originalState, 'INVALID_PHASE', 'No puedes tirar dados en esta fase.');
      }

      const rng = getEffectiveRng(state, options?.rng);
      const dice = rollDice(rng);
      state.lastDice = dice;

      pushEvent(
        state,
        events,
        {
          type: 'dice_rolled',
          playerId,
          message: `${player.name} sacó ${dice.die1} + ${dice.die2} = ${dice.total}${dice.isDoubles ? ' (dobles)' : ''}.`,
          payload: { ...dice },
        },
        now,
      );

      if (player.inAudit) {
        if (dice.isDoubles) {
          player.inAudit = false;
          player.auditTurns = 0;
          state.rolledDoublesThisTurn = false;
          state.mustEndTurn = true;
          pushEvent(
            state,
            events,
            {
              type: 'audit_exited',
              playerId,
              message: `${player.name} sacó dobles y salió de Auditoría Fiscal.`,
              payload: { method: 'doubles' },
            },
            now,
          );
        } else {
          player.auditTurns += 1;
          if (player.auditTurns >= MAX_AUDIT_TURNS) {
            player.inAudit = false;
            player.auditTurns = 0;
            const bail = state.config.auditBailAmount;
            const paid = chargePlayer(
              state,
              player,
              bail,
              null,
              'Fianza obligatoria de Auditoría Fiscal',
              events,
              now,
            );
            if (!paid) {
              return commit();
            }
            pushEvent(
              state,
              events,
              {
                type: 'audit_exited',
                playerId,
                message: `${player.name} pagó la fianza obligatoria de ${bail} CR tras 3 intentos.`,
                payload: { method: 'max_turns', amount: bail },
              },
              now,
            );
          } else {
            state.phase = 'free_action';
            state.mustEndTurn = true;
            state.turnDeadlineAt = now + state.config.turnTimeoutMs;
            return commit();
          }
        }
      } else {
        if (dice.isDoubles) {
          player.consecutiveDoubles += 1;
          if (player.consecutiveDoubles >= 3) {
            sendPlayerToAudit(state, player, events, now, '3 dobles consecutivos');
            return commit();
          }
          state.rolledDoublesThisTurn = true;
          state.mustEndTurn = false;
        } else {
          player.consecutiveDoubles = 0;
          state.rolledDoublesThisTurn = false;
          state.mustEndTurn = true;
        }
      }

      const from = player.position;
      const rawTo = from + dice.total;
      const to = rawTo % BOARD_SIZE;

      if (rawTo >= BOARD_SIZE) {
        player.balance += state.config.salaryAmount;
        pushEvent(
          state,
          events,
          {
            type: 'passed_start',
            playerId,
            message: `${player.name} pasó por Punto Cero y cobró ${state.config.salaryAmount} CR.`,
            payload: { amount: state.config.salaryAmount },
          },
          now,
        );
      }

      player.position = to;
      pushEvent(
        state,
        events,
        {
          type: 'player_moved',
          playerId,
          message: `${player.name} avanzó hasta ${getTileByIndex(to).name}.`,
          payload: { from, to, steps: dice.total },
        },
        now,
      );

      resolveLanding(state, player, dice.total, events, now);
      return commit();
    }

    case 'BUY_PROPERTY': {
      if (!isActive) return fail(originalState, 'NOT_YOUR_TURN', 'No es tu turno.');
      if (state.phase !== 'awaiting_purchase' || state.pendingTileIndex === null) {
        return fail(originalState, 'INVALID_PHASE', 'No hay propiedad pendiente de compra.');
      }
      const tile = getTileByIndex(state.pendingTileIndex);
      const prop = state.properties[tile.index];
      if (!isOwnableTile(tile) || !prop || prop.ownerId !== null) {
        return fail(originalState, 'ALREADY_OWNED', 'Esta casilla ya tiene propietario.');
      }
      const price = tile.price ?? 0;
      if (player.balance < price) {
        return fail(
          originalState,
          'INSUFFICIENT_FUNDS',
          `Necesitas ${price} CR para comprar ${tile.name}.`,
        );
      }
      player.balance -= price;
      prop.ownerId = playerId;
      state.pendingTileIndex = null;
      state.phase = 'free_action';
      state.turnDeadlineAt = now + state.config.turnTimeoutMs;

      pushEvent(
        state,
        events,
        {
          type: 'property_bought',
          playerId,
          message: `${player.name} compró ${tile.name} por ${price} CR.`,
          payload: { tileIndex: tile.index, price },
        },
        now,
      );
      return commit();
    }

    case 'DECLINE_PROPERTY': {
      if (!isActive) return fail(originalState, 'NOT_YOUR_TURN', 'No es tu turno.');
      if (state.phase !== 'awaiting_purchase' || state.pendingTileIndex === null) {
        return fail(originalState, 'INVALID_PHASE', 'No hay propiedad pendiente de decisión.');
      }
      const tile = getTileByIndex(state.pendingTileIndex);
      pushEvent(
        state,
        events,
        {
          type: 'property_declined',
          playerId,
          message: `${player.name} rechazó comprar ${tile.name}.`,
          payload: { tileIndex: tile.index },
        },
        now,
      );
      startAuction(state, tile.index, events, now);
      return commit();
    }

    case 'PLACE_BID': {
      if (state.phase !== 'auction' || !state.auction) {
        return fail(originalState, 'INVALID_PHASE', 'No hay una subasta activa.');
      }
      const auction = state.auction;
      if (auction.passedPlayerIds.includes(playerId)) {
        return fail(originalState, 'INVALID_ACTION', 'Ya pasaste en esta subasta.');
      }
      const minBid = auction.highestBidderId
        ? auction.currentBid + auction.minIncrement
        : auction.minIncrement;
      if (!Number.isFinite(action.amount) || action.amount < minBid) {
        return fail(originalState, 'BID_TOO_LOW', `La puja mínima es ${minBid} CR.`);
      }
      if (player.balance < action.amount) {
        return fail(originalState, 'INSUFFICIENT_FUNDS', 'No tienes suficientes CR para esa puja.');
      }

      auction.currentBid = Math.floor(action.amount);
      auction.highestBidderId = playerId;
      auction.expiresAt = now + state.config.auctionTimeoutMs;
      auction.bidHistory.push({ playerId, amount: auction.currentBid, at: now });
      state.turnDeadlineAt = auction.expiresAt;

      pushEvent(
        state,
        events,
        {
          type: 'auction_bid',
          playerId,
          message: `${player.name} pujó ${auction.currentBid} CR.`,
          payload: { amount: auction.currentBid, tileIndex: auction.tileIndex },
        },
        now,
      );

      // Auto-resolve if all other active players have passed
      const remaining = activePlayerIds(state).filter(
        (id) => !auction.passedPlayerIds.includes(id),
      );
      if (remaining.length <= 1) {
        finalizeAuction(state, events, now);
      }
      return commit();
    }

    case 'PASS_AUCTION': {
      if (state.phase !== 'auction' || !state.auction) {
        return fail(originalState, 'INVALID_PHASE', 'No hay una subasta activa.');
      }
      const auction = state.auction;
      if (auction.highestBidderId === playerId) {
        return fail(originalState, 'INVALID_ACTION', 'El mejor postor no puede pasar.');
      }
      if (!auction.passedPlayerIds.includes(playerId)) {
        auction.passedPlayerIds.push(playerId);
      }
      pushEvent(
        state,
        events,
        {
          type: 'auction_passed',
          playerId,
          message: `${player.name} pasó en la subasta.`,
          payload: { tileIndex: auction.tileIndex },
        },
        now,
      );

      const remaining = activePlayerIds(state).filter(
        (id) => !auction.passedPlayerIds.includes(id),
      );
      if (
        remaining.length === 0 ||
        (remaining.length === 1 && remaining[0] === auction.highestBidderId)
      ) {
        finalizeAuction(state, events, now);
      }
      return commit();
    }

    case 'RESOLVE_AUCTION': {
      if (state.phase !== 'auction' || !state.auction) {
        return fail(originalState, 'INVALID_PHASE', 'No hay una subasta activa.');
      }
      finalizeAuction(state, events, now);
      return commit();
    }

    case 'BUILD_MODULE': {
      if (!isActive) return fail(originalState, 'NOT_YOUR_TURN', 'No es tu turno.');
      if (state.phase !== 'awaiting_roll' && state.phase !== 'free_action') {
        return fail(originalState, 'INVALID_PHASE', 'No puedes construir en esta fase.');
      }
      const check = canBuildModule(state, playerId, action.tileIndex);
      if (!check.ok) {
        return fail(originalState, check.error ?? 'INVALID_ACTION', check.message ?? 'No se puede construir.');
      }
      const tile = getTileByIndex(action.tileIndex);
      const prop = state.properties[tile.index]!;
      const cost = tile.moduleCost!;
      player.balance -= cost;
      prop.level += 1;

      const label = prop.level === MAX_PROPERTY_LEVEL ? 'una Torre' : `un Módulo (nivel ${prop.level})`;
      pushEvent(
        state,
        events,
        {
          type: 'module_built',
          playerId,
          message: `${player.name} construyó ${label} en ${tile.name} por ${cost} CR.`,
          payload: { tileIndex: tile.index, level: prop.level, cost },
        },
        now,
      );
      return commit();
    }

    case 'SELL_MODULE': {
      const allowedDebtOwner =
        state.phase === 'resolving_debt' && state.pendingDebt?.playerId === playerId;
      if (!isActive && !allowedDebtOwner) {
        return fail(originalState, 'NOT_YOUR_TURN', 'No es tu turno.');
      }
      if (
        state.phase !== 'awaiting_roll' &&
        state.phase !== 'free_action' &&
        !allowedDebtOwner
      ) {
        return fail(originalState, 'INVALID_PHASE', 'No puedes vender Módulos en esta fase.');
      }
      const check = canSellModule(state, playerId, action.tileIndex);
      if (!check.ok) {
        return fail(originalState, check.error ?? 'INVALID_ACTION', check.message ?? 'No se puede vender.');
      }
      const tile = getTileByIndex(action.tileIndex);
      const prop = state.properties[tile.index]!;
      const refund = Math.floor(tile.moduleCost! * MODULE_SELL_REFUND_RATE);
      prop.level -= 1;
      player.balance += refund;

      pushEvent(
        state,
        events,
        {
          type: 'module_sold',
          playerId,
          message: `${player.name} vendió una mejora en ${tile.name} por ${refund} CR.`,
          payload: { tileIndex: tile.index, level: prop.level, refund },
        },
        now,
      );

      if (allowedDebtOwner) {
        maybeSettlePendingDebt(state, events, now);
      }
      return commit();
    }

    case 'MORTGAGE_PROPERTY': {
      const allowedDebtOwner =
        state.phase === 'resolving_debt' && state.pendingDebt?.playerId === playerId;
      if (!isActive && !allowedDebtOwner) {
        return fail(originalState, 'NOT_YOUR_TURN', 'No es tu turno.');
      }
      if (
        state.phase !== 'awaiting_roll' &&
        state.phase !== 'free_action' &&
        !allowedDebtOwner
      ) {
        return fail(originalState, 'INVALID_PHASE', 'No puedes hipotecar en esta fase.');
      }
      const tile = getTileByIndex(action.tileIndex);
      const prop = state.properties[tile.index];
      if (!prop || prop.ownerId !== playerId) {
        return fail(originalState, 'NOT_OWNER', 'No eres propietario de esta casilla.');
      }
      if (prop.mortgaged) {
        return fail(originalState, 'PROPERTY_MORTGAGED', 'Esta propiedad ya está hipotecada.');
      }
      if (tile.district && isBuildableDistrict(tile.district)) {
        const hasModules = DISTRICT_TILES[tile.district].some(
          (idx) => (state.properties[idx]?.level ?? 0) > 0,
        );
        if (hasModules) {
          return fail(
            originalState,
            'INVALID_ACTION',
            'Vende todos los Módulos del distrito antes de hipotecar.',
          );
        }
      }
      const value = tile.mortgageValue ?? 0;
      prop.mortgaged = true;
      player.balance += value;

      pushEvent(
        state,
        events,
        {
          type: 'property_mortgaged',
          playerId,
          message: `${player.name} hipotecó ${tile.name} por ${value} CR.`,
          payload: { tileIndex: tile.index, value },
        },
        now,
      );

      if (allowedDebtOwner) {
        maybeSettlePendingDebt(state, events, now);
      }
      return commit();
    }

    case 'UNMORTGAGE_PROPERTY': {
      if (!isActive) return fail(originalState, 'NOT_YOUR_TURN', 'No es tu turno.');
      if (state.phase !== 'awaiting_roll' && state.phase !== 'free_action') {
        return fail(originalState, 'INVALID_PHASE', 'No puedes levantar hipotecas en esta fase.');
      }
      const tile = getTileByIndex(action.tileIndex);
      const prop = state.properties[tile.index];
      if (!prop || prop.ownerId !== playerId) {
        return fail(originalState, 'NOT_OWNER', 'No eres propietario de esta casilla.');
      }
      if (!prop.mortgaged) {
        return fail(originalState, 'INVALID_ACTION', 'Esta propiedad no está hipotecada.');
      }
      const cost = getUnmortgageCost(tile.index);
      if (player.balance < cost) {
        return fail(originalState, 'INSUFFICIENT_FUNDS', `Necesitas ${cost} CR para levantar la hipoteca.`);
      }
      player.balance -= cost;
      prop.mortgaged = false;

      pushEvent(
        state,
        events,
        {
          type: 'property_unmortgaged',
          playerId,
          message: `${player.name} levantó la hipoteca de ${tile.name} por ${cost} CR.`,
          payload: { tileIndex: tile.index, cost },
        },
        now,
      );
      return commit();
    }

    case 'PROPOSE_TRADE': {
      if (state.phase !== 'awaiting_roll' && state.phase !== 'free_action') {
        return fail(originalState, 'INVALID_PHASE', 'Solo puedes negociar en fase activa.');
      }
      const target = state.players[action.toPlayerId];
      if (!target || target.isBankrupt || target.id === playerId) {
        return fail(originalState, 'CANNOT_TRADE', 'Destinatario de intercambio inválido.');
      }
      const offeredCash = Math.max(0, Math.floor(action.offeredCash));
      const requestedCash = Math.max(0, Math.floor(action.requestedCash));
      const offeredAuditPasses = Math.max(0, Math.floor(action.offeredAuditPasses ?? 0));
      const requestedAuditPasses = Math.max(0, Math.floor(action.requestedAuditPasses ?? 0));

      if (player.balance < offeredCash || player.auditPasses < offeredAuditPasses) {
        return fail(originalState, 'INSUFFICIENT_FUNDS', 'No dispones de los recursos ofrecidos.');
      }
      if (target.auditPasses < requestedAuditPasses) {
        return fail(originalState, 'CANNOT_TRADE', 'El otro jugador no tiene suficientes pases.');
      }
      for (const idx of action.offeredTiles) {
        const prop = state.properties[idx];
        if (!prop || prop.ownerId !== playerId || prop.level > 0) {
          return fail(originalState, 'CANNOT_TRADE', 'Solo puedes intercambiar propiedades propias sin Módulos.');
        }
      }
      for (const idx of action.requestedTiles) {
        const prop = state.properties[idx];
        if (!prop || prop.ownerId !== target.id || prop.level > 0) {
          return fail(originalState, 'CANNOT_TRADE', 'El destinatario no posee alguna de las propiedades pedidas o tienen Módulos.');
        }
      }

      const trade: TradeOffer = {
        id: `tr_${state.turnNumber}_${state.trades.length + 1}`,
        fromPlayerId: playerId,
        toPlayerId: target.id,
        offeredCash,
        requestedCash,
        offeredTiles: [...new Set(action.offeredTiles)],
        requestedTiles: [...new Set(action.requestedTiles)],
        offeredAuditPasses,
        requestedAuditPasses,
        status: 'pending',
        createdAt: now,
      };
      state.trades.push(trade);

      pushEvent(
        state,
        events,
        {
          type: 'trade_proposed',
          playerId,
          message: `${player.name} propuso un intercambio a ${target.name}.`,
          payload: { tradeId: trade.id, toPlayerId: target.id },
        },
        now,
      );
      return commit();
    }

    case 'RESPOND_TRADE': {
      const trade = state.trades.find((t) => t.id === action.tradeId);
      if (!trade || trade.status !== 'pending') {
        return fail(originalState, 'CANNOT_TRADE', 'Intercambio no encontrado o ya finalizado.');
      }
      if (trade.toPlayerId !== playerId) {
        return fail(originalState, 'INVALID_ACTION', 'Solo el destinatario puede responder.');
      }

      if (!action.accept) {
        trade.status = 'rejected';
        pushEvent(
          state,
          events,
          {
            type: 'trade_responded',
            playerId,
            message: `${player.name} rechazó el intercambio.`,
            payload: { tradeId: trade.id, accepted: false },
          },
          now,
        );
        return commit();
      }

      const from = state.players[trade.fromPlayerId];
      const to = state.players[trade.toPlayerId];
      if (!from || !to || from.isBankrupt || to.isBankrupt) {
        return fail(originalState, 'CANNOT_TRADE', 'Uno de los jugadores ya no está activo.');
      }
      if (from.balance < trade.offeredCash || to.balance < trade.requestedCash) {
        return fail(originalState, 'INSUFFICIENT_FUNDS', 'Uno de los jugadores no tiene suficientes CR.');
      }
      if (from.auditPasses < trade.offeredAuditPasses || to.auditPasses < trade.requestedAuditPasses) {
        return fail(originalState, 'CANNOT_TRADE', 'Uno de los jugadores ya no tiene los pases.');
      }
      for (const idx of trade.offeredTiles) {
        const prop = state.properties[idx];
        if (!prop || prop.ownerId !== from.id || prop.level > 0) {
          return fail(originalState, 'CANNOT_TRADE', 'Las propiedades ofrecidas ya no son válidas.');
        }
      }
      for (const idx of trade.requestedTiles) {
        const prop = state.properties[idx];
        if (!prop || prop.ownerId !== to.id || prop.level > 0) {
          return fail(originalState, 'CANNOT_TRADE', 'Las propiedades pedidas ya no son válidas.');
        }
      }

      from.balance = from.balance - trade.offeredCash + trade.requestedCash;
      to.balance = to.balance - trade.requestedCash + trade.offeredCash;
      from.auditPasses = from.auditPasses - trade.offeredAuditPasses + trade.requestedAuditPasses;
      to.auditPasses = to.auditPasses - trade.requestedAuditPasses + trade.offeredAuditPasses;

      for (const idx of trade.offeredTiles) {
        state.properties[idx]!.ownerId = to.id;
      }
      for (const idx of trade.requestedTiles) {
        state.properties[idx]!.ownerId = from.id;
      }
      trade.status = 'accepted';

      pushEvent(
        state,
        events,
        {
          type: 'trade_responded',
          playerId,
          message: `${to.name} aceptó el intercambio con ${from.name}.`,
          payload: { tradeId: trade.id, accepted: true },
        },
        now,
      );
      return commit();
    }

    case 'CANCEL_TRADE': {
      const trade = state.trades.find((t) => t.id === action.tradeId);
      if (!trade || trade.status !== 'pending') {
        return fail(originalState, 'CANNOT_TRADE', 'Intercambio no encontrado o ya finalizado.');
      }
      if (trade.fromPlayerId !== playerId) {
        return fail(originalState, 'INVALID_ACTION', 'Solo quien propuso el intercambio puede cancelarlo.');
      }
      trade.status = 'cancelled';
      pushEvent(
        state,
        events,
        {
          type: 'trade_cancelled',
          playerId,
          message: `${player.name} canceló su oferta de intercambio.`,
          payload: { tradeId: trade.id },
        },
        now,
      );
      return commit();
    }

    case 'DECLARE_BANKRUPTCY': {
      const isDebtor = state.phase === 'resolving_debt' && state.pendingDebt?.playerId === playerId;
      const canVoluntary = isActive && (state.phase === 'awaiting_roll' || state.phase === 'free_action');
      if (!isDebtor && !canVoluntary) {
        return fail(originalState, 'INVALID_ACTION', 'No puedes declararte en bancarrota ahora.');
      }
      const creditorId = isDebtor ? state.pendingDebt!.creditorId : null;
      executeBankruptcy(state, player, creditorId, events, now);
      return commit();
    }

    case 'END_TURN': {
      if (!isActive) return fail(originalState, 'NOT_YOUR_TURN', 'No es tu turno.');
      if (state.phase !== 'free_action') {
        return fail(originalState, 'INVALID_PHASE', 'Debes completar las acciones obligatorias antes de terminar turno.');
      }
      pushEvent(
        state,
        events,
        {
          type: 'turn_ended',
          playerId,
          message: `${player.name} terminó su turno.`,
        },
        now,
      );
      advanceTurn(state, events, now, false);
      return commit();
    }
  }
}

/**
 * Enforces an automatic timeout action so a stalled game never deadlocks.
 */
export function forceTurnTimeout(
  originalState: GameState,
  now = Date.now(),
  rng?: RngFn,
): ActionResult {
  if (originalState.phase === 'lobby' || originalState.phase === 'game_over') {
    return fail(originalState, 'GAME_NOT_ACTIVE', 'La partida no está activa.');
  }

  const active = getActivePlayer(originalState);
  if (!active) {
    return fail(originalState, 'INVALID_ACTION', 'No hay jugador activo.');
  }

  if (originalState.phase === 'awaiting_roll') {
    return applyAction(originalState, active.id, { type: 'ROLL_DICE' }, { now, rng });
  }

  if (originalState.phase === 'awaiting_purchase') {
    return applyAction(originalState, active.id, { type: 'DECLINE_PROPERTY' }, { now, rng });
  }

  if (originalState.phase === 'auction') {
    return applyAction(originalState, active.id, { type: 'RESOLVE_AUCTION' }, { now, rng });
  }

  if (originalState.phase === 'resolving_debt' && originalState.pendingDebt) {
    let working = originalState;
    const debtorId = originalState.pendingDebt.playerId;

    // Auto-sell modules until debt covered or none left
    for (let safety = 0; safety < 64 && working.phase === 'resolving_debt'; safety += 1) {
      const sellable = OWNABLE_TILE_INDICES.find((idx) => canSellModule(working, debtorId, idx).ok);
      if (sellable === undefined) break;
      const res = applyAction(working, debtorId, { type: 'SELL_MODULE', tileIndex: sellable }, { now, rng });
      if (!res.ok) break;
      working = res.state;
    }

    // Auto-mortgage until debt covered or none left
    for (let safety = 0; safety < 32 && working.phase === 'resolving_debt'; safety += 1) {
      const mortgageable = Object.values(working.properties).find((prop) => {
        if (prop.ownerId !== debtorId || prop.mortgaged) return false;
        const tile = getTileByIndex(prop.tileIndex);
        if (tile.district && isBuildableDistrict(tile.district)) {
          return DISTRICT_TILES[tile.district].every((idx) => (working.properties[idx]?.level ?? 0) === 0);
        }
        return true;
      });
      if (!mortgageable) break;
      const res = applyAction(
        working,
        debtorId,
        { type: 'MORTGAGE_PROPERTY', tileIndex: mortgageable.tileIndex },
        { now, rng },
      );
      if (!res.ok) break;
      working = res.state;
    }

    if (working.phase === 'resolving_debt') {
      return applyAction(working, debtorId, { type: 'DECLARE_BANKRUPTCY' }, { now, rng });
    }
    return { ok: true, state: working, events: working.events.slice(-5) };
  }

  return applyAction(originalState, active.id, { type: 'END_TURN' }, { now, rng });
}
