import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  ASYNC_ROOM_TTL_SECONDS,
  ASYNC_TURN_TIMEOUT_MS,
  DEFAULT_ELO,
  DEFAULT_GLOBAL_EVENTS_EVERY_ROUNDS,
  DEFAULT_ROOM_CONFIG,
  DEFAULT_TOURNAMENT_ELIMINATION_ROUNDS,
  FAST_ROOM_CONFIG,
  MAX_PLAYERS,
  MIN_PLAYERS,
  PLAYER_COLORS,
  PLAYER_TOKENS,
  type DiceRoll,
  type GameAction,
  type GameErrorCode,
  type GameEvent,
  type GameState,
  type LeaderboardEntry,
  type MatchReplayLog,
  type QuickEmote,
  type ReplayStep,
  type RoomConfig,
  type RoomSummary,
  type SocketServerEvents,
} from '@metropolis/shared';
import {
  applyAction,
  calculateMultiplayerElo,
  calculateNetWorth,
  chooseBotAction,
  createGameState,
  forceTurnTimeout,
  getActivePlayer,
  type RngFn,
} from '@metropolis/engine';
import type { Server as SocketIOServer } from 'socket.io';
import {
  NoopTurnNotificationHook,
  type TurnNotificationHook,
  type TurnNotificationPayload,
} from '../notifications/turnNotifier.js';
import { ROOM_TTL_SECONDS, type GameStore, type RoomSessionMeta } from '../store/gameStore.js';
import type { HistoryRepository, MatchPlayerRecord } from '../store/historyRepo.js';
import { normalizePlayerKey } from './matchmaking.js';

/**
 * Constant-time comparison for session tokens to prevent timing analysis attacks.
 * Returns true if both tokens are strings and byte-for-byte identical.
 */
export function safeTokenCompare(
  a: string | undefined | null,
  b: string | undefined | null,
): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') {
    return false;
  }
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    timingSafeEqual(bufA, bufA);
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const BOT_NAMES = [
  'Atlas Bot',
  'Nova Bot',
  'Vektor Bot',
  'Orion Bot',
  'Lumen Bot',
  'Sigma Bot',
];

interface RateLimitBucket {
  timestamps: number[];
}

export interface RoomManagerOptions {
  store: GameStore;
  history: HistoryRepository;
  reconnectGraceMs: number;
  botStepDelayMs: number;
  timerTickMs: number;
  actionRateLimitWindowMs: number;
  actionRateLimitMax: number;
  rng?: RngFn;
  turnNotifier?: TurnNotificationHook;
}

export type ManagerResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      error: GameErrorCode | 'ROOM_NOT_FOUND' | 'ROOM_FULL' | 'UNAUTHORIZED';
      message: string;
    };

export class RoomManager {
  private readonly store: GameStore;
  private readonly history: HistoryRepository;
  private readonly reconnectGraceMs: number;
  private readonly botStepDelayMs: number;
  private readonly timerTickMs: number;
  private readonly actionRateLimitWindowMs: number;
  private readonly actionRateLimitMax: number;
  private readonly rng: RngFn;
  private readonly turnNotifier: TurnNotificationHook;

  private io: SocketIOServer<Record<string, never>, SocketServerEvents> | null = null;
  private readonly meta = new Map<string, RoomSessionMeta>();
  private readonly disconnectTimers = new Map<string, NodeJS.Timeout>(); // `${roomCode}:${playerId}`
  private readonly botTimers = new Map<string, NodeJS.Timeout>(); // roomCode
  private readonly rateLimits = new Map<string, RateLimitBucket>(); // socketId
  private tickInterval: NodeJS.Timeout | null = null;
  private ticking = false;

  constructor(options: RoomManagerOptions) {
    this.store = options.store;
    this.history = options.history;
    this.reconnectGraceMs = options.reconnectGraceMs;
    this.botStepDelayMs = options.botStepDelayMs;
    this.timerTickMs = options.timerTickMs;
    this.actionRateLimitWindowMs = options.actionRateLimitWindowMs;
    this.actionRateLimitMax = options.actionRateLimitMax;
    this.rng = options.rng ?? Math.random;
    this.turnNotifier = options.turnNotifier ?? new NoopTurnNotificationHook();
  }

  attachIO(io: SocketIOServer<any, SocketServerEvents>): void {
    this.io = io;
    if (!this.tickInterval) {
      this.tickInterval = setInterval(() => {
        void this.tickTimers();
      }, this.timerTickMs);
      this.tickInterval.unref();
    }
  }

  async getActiveRoomCount(): Promise<number> {
    const codes = await this.store.listRoomCodes();
    return codes.length;
  }

  async getRoomSummary(roomCode: string): Promise<RoomSummary | null> {
    const normalized = roomCode.trim().toUpperCase();
    const state = await this.store.get(normalized);
    if (!state) return null;
    const roomMeta = await this.loadMeta(normalized);
    const hostPlayerId = roomMeta?.hostPlayerId ?? state.playerOrder[0] ?? '';
    return this.buildSummary(state, hostPlayerId);
  }

  private isAsyncConfig(config: Pick<RoomConfig, 'asyncMode' | 'turnTimeoutMs'>): boolean {
    return Boolean(config.asyncMode) || config.turnTimeoutMs >= ASYNC_TURN_TIMEOUT_MS;
  }

  private getRoomTtlSeconds(state: GameState): number {
    if (this.isAsyncConfig(state.config) || state.config.turnTimeoutMs > 3_600_000) {
      const turnSeconds = Math.ceil(state.config.turnTimeoutMs / 1000);
      return Math.max(ASYNC_ROOM_TTL_SECONDS, turnSeconds + ROOM_TTL_SECONDS);
    }
    return ROOM_TTL_SECONDS;
  }

  private buildSummary(state: GameState, hostPlayerId: string): RoomSummary {
    return {
      roomId: state.roomId,
      roomCode: state.roomCode,
      hostPlayerId,
      phase: state.phase,
      playerCount: state.playerOrder.length,
      maxPlayers: state.config.maxPlayers,
      fastMode: state.config.fastMode,
      asyncMode: this.isAsyncConfig(state.config),
      isPublic: Boolean(state.config.isPublic),
      tournamentMode: Boolean(state.config.tournamentMode),
      globalEventsEveryRounds: state.config.globalEventsEveryRounds ?? null,
      round: state.round,
      createdAt: state.createdAt,
    };
  }

  private generateRoomCode(existing: Set<string>): string {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const bytes = randomBytes(6);
      let code = '';
      for (let i = 0; i < 6; i += 1) {
        code += ROOM_CODE_ALPHABET[bytes[i]! % ROOM_CODE_ALPHABET.length];
      }
      if (!existing.has(code)) return code;
    }
    return randomBytes(3).toString('hex').toUpperCase();
  }

  private normalizeRoundInterval(
    value: number | null | undefined,
    fallback: number | null,
  ): number | null {
    if (value === null) return null;
    if (typeof value === 'number' && Number.isFinite(value) && value >= 1) {
      return Math.min(50, Math.floor(value));
    }
    return fallback;
  }

  private buildRoomConfig(override?: Partial<RoomConfig>): RoomConfig {
    const base = override?.fastMode ? FAST_ROOM_CONFIG : DEFAULT_ROOM_CONFIG;
    const maxPlayers = Math.max(
      MIN_PLAYERS,
      Math.min(MAX_PLAYERS, override?.maxPlayers ?? base.maxPlayers),
    );
    const requestedTurnTimeout = override?.turnTimeoutMs;
    const sanitizedTurnTimeout =
      typeof requestedTurnTimeout === 'number' &&
      Number.isFinite(requestedTurnTimeout) &&
      requestedTurnTimeout >= 5_000
        ? Math.min(ASYNC_TURN_TIMEOUT_MS, Math.floor(requestedTurnTimeout))
        : undefined;
    const asyncMode = Boolean(
      override?.asyncMode ||
        (sanitizedTurnTimeout !== undefined && sanitizedTurnTimeout >= ASYNC_TURN_TIMEOUT_MS),
    );
    const turnTimeoutMs = asyncMode
      ? ASYNC_TURN_TIMEOUT_MS
      : (sanitizedTurnTimeout ?? base.turnTimeoutMs);
    const tournamentMode = Boolean(override?.tournamentMode ?? base.tournamentMode);
    const globalEventsEveryRounds = this.normalizeRoundInterval(
      override?.globalEventsEveryRounds,
      tournamentMode ? DEFAULT_GLOBAL_EVENTS_EVERY_ROUNDS : (base.globalEventsEveryRounds ?? null),
    );
    const tournamentEliminationEveryRounds = tournamentMode
      ? this.normalizeRoundInterval(
          override?.tournamentEliminationEveryRounds,
          DEFAULT_TOURNAMENT_ELIMINATION_ROUNDS,
        )
      : null;

    return {
      ...base,
      ...override,
      maxPlayers,
      asyncMode,
      turnTimeoutMs,
      tournamentMode,
      globalEventsEveryRounds,
      tournamentEliminationEveryRounds,
      reconnectGraceMs: override?.reconnectGraceMs ?? this.reconnectGraceMs,
    };
  }

  private disconnectKey(roomCode: string, playerId: string): string {
    return `${roomCode.trim().toUpperCase()}:${playerId}`;
  }

  private clearDisconnectTimer(roomCode: string, playerId: string): void {
    const key = this.disconnectKey(roomCode, playerId);
    const timer = this.disconnectTimers.get(key);
    if (timer) {
      clearTimeout(timer);
      this.disconnectTimers.delete(key);
    }
  }

  private clearRoomDisconnectTimers(roomCode: string): void {
    const prefix = `${roomCode.trim().toUpperCase()}:`;
    for (const [key, timer] of this.disconnectTimers.entries()) {
      if (key.startsWith(prefix)) {
        clearTimeout(timer);
        this.disconnectTimers.delete(key);
      }
    }
  }

  private clearBotTimer(roomCode: string): void {
    const normalized = roomCode.trim().toUpperCase();
    const timer = this.botTimers.get(normalized);
    if (timer) {
      clearTimeout(timer);
      this.botTimers.delete(normalized);
    }
  }

  private clearRoomTimers(roomCode: string): void {
    this.clearBotTimer(roomCode);
    this.clearRoomDisconnectTimers(roomCode);
  }

  getPendingTimerCounts(roomCode?: string): { disconnectTimers: number; botTimers: number } {
    if (!roomCode) {
      return {
        disconnectTimers: this.disconnectTimers.size,
        botTimers: this.botTimers.size,
      };
    }
    const normalized = roomCode.trim().toUpperCase();
    const prefix = `${normalized}:`;
    let disconnectTimers = 0;
    for (const key of this.disconnectTimers.keys()) {
      if (key.startsWith(prefix)) {
        disconnectTimers += 1;
      }
    }
    return {
      disconnectTimers,
      botTimers: this.botTimers.has(normalized) ? 1 : 0,
    };
  }

  private checkRateLimit(socketId: string): boolean {
    const now = Date.now();
    const bucket = this.rateLimits.get(socketId) ?? { timestamps: [] };
    bucket.timestamps = bucket.timestamps.filter(
      (t) => now - t < this.actionRateLimitWindowMs,
    );
    if (bucket.timestamps.length >= this.actionRateLimitMax) {
      this.rateLimits.set(socketId, bucket);
      return false;
    }
    bucket.timestamps.push(now);
    this.rateLimits.set(socketId, bucket);
    return true;
  }

  clearSocketRateLimit(socketId: string): void {
    this.rateLimits.delete(socketId);
  }

  private async loadMeta(roomCode: string): Promise<RoomSessionMeta | null> {
    const normalized = roomCode.trim().toUpperCase();
    const cached = this.meta.get(normalized);
    if (cached) return cached;

    const persisted = await this.store.getMeta(normalized);
    if (persisted) {
      this.meta.set(normalized, persisted);
      return persisted;
    }
    return null;
  }

  private async getOrCreateMeta(
    roomCode: string,
    fallbackHostId: string,
  ): Promise<RoomSessionMeta> {
    const normalized = roomCode.trim().toUpperCase();
    const existing = await this.loadMeta(normalized);
    if (existing) return existing;

    const created: RoomSessionMeta = {
      hostPlayerId: fallbackHostId,
      sessionTokens: {},
      playerKeys: {},
      recordedMatch: false,
    };
    this.meta.set(normalized, created);
    await this.store.setMeta(normalized, created);
    return created;
  }

  private initReplayLog(state: GameState, startedAt: number): MatchReplayLog {
    return {
      roomId: state.roomId,
      roomCode: state.roomCode,
      seed: state.seed,
      startedAt,
      config: structuredClone(state.config),
      players: state.playerOrder.map((id) => {
        const p = state.players[id]!;
        return {
          id: p.id,
          name: p.name,
          color: p.color,
          token: p.token,
          isBot: p.isBot,
        };
      }),
      steps: [],
    };
  }

  private extractDiceFromEvents(events: GameEvent[]): DiceRoll | undefined {
    for (const ev of events) {
      if (ev.type === 'dice_rolled' && ev.payload) {
        const p = ev.payload as Partial<DiceRoll>;
        if (
          typeof p.die1 === 'number' &&
          typeof p.die2 === 'number' &&
          typeof p.total === 'number' &&
          typeof p.isDoubles === 'boolean'
        ) {
          return {
            die1: p.die1,
            die2: p.die2,
            total: p.total,
            isDoubles: p.isDoubles,
          };
        }
      }
    }
    return undefined;
  }

  private emitRoomUpdated(state: GameState): void {
    if (!this.io) return;
    const roomMeta = this.meta.get(state.roomCode);
    const hostPlayerId = roomMeta?.hostPlayerId ?? state.playerOrder[0] ?? '';
    this.io.to(state.roomCode).emit('room:updated', {
      summary: this.buildSummary(state, hostPlayerId),
      state,
    });
  }

  private emitGameState(state: GameState, events: GameEvent[]): void {
    if (!this.io) return;
    this.io.to(state.roomCode).emit('game:state', { state, events });
  }

  async createRoom(payload: {
    playerName: string;
    playerKey?: string;
    config?: Partial<RoomConfig>;
    token?: string;
    color?: string;
  }): Promise<
    ManagerResult<{
      roomId: string;
      roomCode: string;
      playerId: string;
      sessionToken: string;
      state: GameState;
    }>
  > {
    const existing = new Set(await this.store.listRoomCodes());
    const roomCode = this.generateRoomCode(existing);
    const roomId = `room_${randomUUID()}`;
    const playerId = `p_${randomUUID().slice(0, 8)}`;
    const sessionToken = randomBytes(24).toString('hex');
    const cleanName = payload.playerName.trim().slice(0, 24) || 'Jugador';
    const config = this.buildRoomConfig(payload.config);

    const state = createGameState({
      roomId,
      roomCode,
      players: [
        {
          id: playerId,
          name: cleanName,
          color: payload.color ?? PLAYER_COLORS[0],
          token: payload.token ?? PLAYER_TOKENS[0],
          isBot: false,
          isConnected: true,
        },
      ],
      config,
      startInLobby: true,
    });

    const playerKeys: Record<string, string> = {};
    if (payload.playerKey || config.isPublic) {
      playerKeys[playerId] = normalizePlayerKey(payload.playerKey, cleanName);
    }

    const roomMeta: RoomSessionMeta = {
      hostPlayerId: playerId,
      sessionTokens: { [playerId]: sessionToken },
      playerKeys,
      recordedMatch: false,
    };
    this.meta.set(roomCode, roomMeta);

    const ttl = this.getRoomTtlSeconds(state);
    await Promise.all([
      this.store.set(roomCode, state, ttl),
      this.store.setMeta(roomCode, roomMeta, ttl),
    ]);
    this.emitRoomUpdated(state);

    return {
      ok: true,
      data: { roomId, roomCode, playerId, sessionToken, state },
    };
  }

  async createPublicMatchRoom(
    participants: ReadonlyArray<{
      playerName: string;
      playerKey: string;
      token?: string;
      color?: string;
    }>,
  ): Promise<{
    roomId: string;
    roomCode: string;
    state: GameState;
    players: Array<{ playerId: string; sessionToken: string; playerKey: string }>;
  }> {
    const existing = new Set(await this.store.listRoomCodes());
    const roomCode = this.generateRoomCode(existing);
    const roomId = `room_${randomUUID()}`;
    const config = this.buildRoomConfig({
      ...FAST_ROOM_CONFIG,
      maxPlayers: Math.max(MIN_PLAYERS, Math.min(MAX_PLAYERS, participants.length)),
      fastMode: true,
      isPublic: true,
    });

    const usedColors = new Set<string>();
    const usedTokens = new Set<string>();
    const sessionTokens: Record<string, string> = {};
    const playerKeys: Record<string, string> = {};
    const playerInputs: Array<{
      id: string;
      name: string;
      color: string;
      token: string;
      isBot: boolean;
      isConnected: boolean;
    }> = [];
    const createdPlayers: Array<{ playerId: string; sessionToken: string; playerKey: string }> = [];

    participants.forEach((participant, idx) => {
      const playerId = `p_${randomUUID().slice(0, 8)}`;
      const sessionToken = randomBytes(24).toString('hex');
      const cleanName = participant.playerName.trim().slice(0, 24) || `Jugador ${idx + 1}`;
      const playerKey = normalizePlayerKey(participant.playerKey, cleanName);

      const color =
        participant.color && !usedColors.has(participant.color)
          ? participant.color
          : (PLAYER_COLORS.find((c) => !usedColors.has(c)) ??
            PLAYER_COLORS[idx % PLAYER_COLORS.length]!);
      const token =
        participant.token && !usedTokens.has(participant.token)
          ? participant.token
          : (PLAYER_TOKENS.find((t) => !usedTokens.has(t)) ??
            PLAYER_TOKENS[idx % PLAYER_TOKENS.length]!);

      usedColors.add(color);
      usedTokens.add(token);
      sessionTokens[playerId] = sessionToken;
      playerKeys[playerId] = playerKey;

      playerInputs.push({
        id: playerId,
        name: cleanName,
        color,
        token,
        isBot: false,
        isConnected: true,
      });
      createdPlayers.push({ playerId, sessionToken, playerKey });
    });

    const now = Date.now();
    const state = createGameState({
      roomId,
      roomCode,
      players: playerInputs,
      config,
      now,
      startInLobby: false,
    });

    const roomMeta: RoomSessionMeta = {
      hostPlayerId: createdPlayers[0]?.playerId ?? '',
      sessionTokens,
      playerKeys,
      recordedMatch: false,
      replay: this.initReplayLog(state, now),
    };
    this.meta.set(roomCode, roomMeta);

    const ttl = this.getRoomTtlSeconds(state);
    await Promise.all([
      this.store.set(roomCode, state, ttl),
      this.store.setMeta(roomCode, roomMeta, ttl),
    ]);
    await this.notifyTurnIfHuman(state, roomMeta, 'game_started');

    return { roomId, roomCode, state, players: createdPlayers };
  }

  async joinRoom(payload: {
    roomCode: string;
    playerName: string;
    playerKey?: string;
    sessionToken?: string;
    token?: string;
    color?: string;
  }): Promise<
    ManagerResult<{
      roomId: string;
      roomCode: string;
      playerId: string;
      sessionToken: string;
      state: GameState;
    }>
  > {
    const roomCode = payload.roomCode.trim().toUpperCase();
    const state = await this.store.get(roomCode);
    if (!state) {
      return {
        ok: false,
        error: 'ROOM_NOT_FOUND',
        message: `No existe la sala ${roomCode}.`,
      };
    }

    const roomMeta = await this.getOrCreateMeta(roomCode, state.playerOrder[0] ?? '');

    // If caller provides an existing sessionToken, treat as seamless reconnect
    if (payload.sessionToken) {
      for (const [existingPlayerId, storedToken] of Object.entries(roomMeta.sessionTokens)) {
        if (safeTokenCompare(storedToken, payload.sessionToken) && state.players[existingPlayerId]) {
          const rec = await this.reconnectPlayer({
            roomCode,
            playerId: existingPlayerId,
            sessionToken: payload.sessionToken,
          });
          if (!rec.ok) return rec;
          return {
            ok: true,
            data: {
              roomId: rec.data.state.roomId,
              roomCode,
              playerId: existingPlayerId,
              sessionToken: payload.sessionToken,
              state: rec.data.state,
            },
          };
        }
      }
    }

    if (state.phase !== 'lobby') {
      return {
        ok: false,
        error: 'INVALID_PHASE',
        message: 'La partida ya está en curso.',
      };
    }

    if (state.playerOrder.length >= state.config.maxPlayers) {
      return {
        ok: false,
        error: 'ROOM_FULL',
        message: 'La sala está llena.',
      };
    }

    const idx = state.playerOrder.length;
    const playerId = `p_${randomUUID().slice(0, 8)}`;
    const sessionToken = randomBytes(24).toString('hex');
    const cleanName = payload.playerName.trim().slice(0, 24) || `Jugador ${idx + 1}`;
    const usedColors = new Set(Object.values(state.players).map((p) => p.color));
    const usedTokens = new Set(Object.values(state.players).map((p) => p.token));

    const color =
      payload.color && !usedColors.has(payload.color)
        ? payload.color
        : (PLAYER_COLORS.find((c) => !usedColors.has(c)) ?? PLAYER_COLORS[idx % PLAYER_COLORS.length]!);
    const token =
      payload.token && !usedTokens.has(payload.token)
        ? payload.token
        : (PLAYER_TOKENS.find((t) => !usedTokens.has(t)) ?? PLAYER_TOKENS[idx % PLAYER_TOKENS.length]!);

    const now = Date.now();
    state.playerOrder.push(playerId);
    state.players[playerId] = {
      id: playerId,
      name: cleanName,
      color,
      token,
      isBot: false,
      isConnected: true,
      disconnectedAt: null,
      balance: state.config.startingBalance,
      position: 0,
      inAudit: false,
      auditTurns: 0,
      auditPasses: 0,
      consecutiveDoubles: 0,
      isBankrupt: false,
      bankruptOrder: null,
      joinedAt: now,
    };
    state.version += 1;
    state.updatedAt = now;

    roomMeta.sessionTokens[playerId] = sessionToken;
    if (payload.playerKey || state.config.isPublic) {
      roomMeta.playerKeys ??= {};
      roomMeta.playerKeys[playerId] = normalizePlayerKey(payload.playerKey, cleanName);
    }
    const ttl = this.getRoomTtlSeconds(state);
    await Promise.all([
      this.store.set(roomCode, state, ttl),
      this.store.setMeta(roomCode, roomMeta, ttl),
    ]);
    this.emitRoomUpdated(state);

    return {
      ok: true,
      data: {
        roomId: state.roomId,
        roomCode,
        playerId,
        sessionToken,
        state,
      },
    };
  }

  async addBot(
    roomCode: string,
    actorPlayerId: string,
    customName?: string,
  ): Promise<ManagerResult<{ botId: string; state: GameState }>> {
    const normalized = roomCode.trim().toUpperCase();
    const state = await this.store.get(normalized);
    if (!state) {
      return { ok: false, error: 'ROOM_NOT_FOUND', message: 'Sala no encontrada.' };
    }

    const roomMeta = await this.getOrCreateMeta(normalized, state.playerOrder[0] ?? '');
    if (roomMeta.hostPlayerId !== actorPlayerId) {
      return { ok: false, error: 'UNAUTHORIZED', message: 'Solo el anfitrión puede añadir bots.' };
    }
    if (state.phase !== 'lobby') {
      return { ok: false, error: 'INVALID_PHASE', message: 'Solo se pueden añadir bots en el lobby.' };
    }
    if (state.playerOrder.length >= state.config.maxPlayers) {
      return { ok: false, error: 'ROOM_FULL', message: 'La sala está llena.' };
    }

    const idx = state.playerOrder.length;
    const botId = `bot_${randomUUID().slice(0, 6)}`;
    const usedColors = new Set(Object.values(state.players).map((p) => p.color));
    const usedTokens = new Set(Object.values(state.players).map((p) => p.token));
    const color =
      PLAYER_COLORS.find((c) => !usedColors.has(c)) ?? PLAYER_COLORS[idx % PLAYER_COLORS.length]!;
    const token =
      PLAYER_TOKENS.find((t) => !usedTokens.has(t)) ?? PLAYER_TOKENS[idx % PLAYER_TOKENS.length]!;
    const name =
      customName?.trim().slice(0, 24) ||
      BOT_NAMES[Object.values(state.players).filter((p) => p.isBot).length % BOT_NAMES.length]!;

    const now = Date.now();
    state.playerOrder.push(botId);
    state.players[botId] = {
      id: botId,
      name,
      color,
      token,
      isBot: true,
      isConnected: true,
      disconnectedAt: null,
      balance: state.config.startingBalance,
      position: 0,
      inAudit: false,
      auditTurns: 0,
      auditPasses: 0,
      consecutiveDoubles: 0,
      isBankrupt: false,
      bankruptOrder: null,
      joinedAt: now,
    };
    state.version += 1;
    state.updatedAt = now;

    await this.store.set(normalized, state, this.getRoomTtlSeconds(state));
    this.emitRoomUpdated(state);

    return { ok: true, data: { botId, state } };
  }

  async kickPlayer(
    roomCode: string,
    actorPlayerId: string,
    targetPlayerId: string,
  ): Promise<ManagerResult<{ kicked: true; state: GameState }>> {
    const normalized = roomCode.trim().toUpperCase();
    const state = await this.store.get(normalized);
    if (!state) {
      return { ok: false, error: 'ROOM_NOT_FOUND', message: 'Sala no encontrada.' };
    }
    const roomMeta = await this.getOrCreateMeta(normalized, state.playerOrder[0] ?? '');
    if (roomMeta.hostPlayerId !== actorPlayerId) {
      return { ok: false, error: 'UNAUTHORIZED', message: 'Solo el anfitrión puede expulsar jugadores.' };
    }
    if (state.phase !== 'lobby') {
      return { ok: false, error: 'INVALID_PHASE', message: 'Solo puedes expulsar jugadores en el lobby.' };
    }
    if (targetPlayerId === actorPlayerId || !state.players[targetPlayerId]) {
      return { ok: false, error: 'INVALID_ACTION', message: 'Jugador objetivo inválido.' };
    }

    state.playerOrder = state.playerOrder.filter((id) => id !== targetPlayerId);
    delete state.players[targetPlayerId];
    delete roomMeta.sessionTokens[targetPlayerId];
    state.version += 1;
    state.updatedAt = Date.now();

    const ttl = this.getRoomTtlSeconds(state);
    await Promise.all([
      this.store.set(normalized, state, ttl),
      this.store.setMeta(normalized, roomMeta, ttl),
    ]);
    this.emitRoomUpdated(state);

    return { ok: true, data: { kicked: true, state } };
  }

  async leaveRoom(
    roomCode: string,
    playerId: string,
  ): Promise<ManagerResult<{ left: true }>> {
    const normalized = roomCode.trim().toUpperCase();
    const state = await this.store.get(normalized);
    if (!state) {
      return { ok: true, data: { left: true } };
    }

    const roomMeta = await this.getOrCreateMeta(normalized, state.playerOrder[0] ?? '');

    if (state.phase === 'lobby') {
      state.playerOrder = state.playerOrder.filter((id) => id !== playerId);
      delete state.players[playerId];
      delete roomMeta.sessionTokens[playerId];

      const remainingHumans = state.playerOrder.filter((id) => !state.players[id]?.isBot);
      if (state.playerOrder.length === 0 || remainingHumans.length === 0) {
        this.clearRoomTimers(normalized);
        await this.store.delete(normalized);
        this.meta.delete(normalized);
        return { ok: true, data: { left: true } };
      }

      if (roomMeta.hostPlayerId === playerId) {
        roomMeta.hostPlayerId = remainingHumans[0] ?? state.playerOrder[0]!;
      }

      state.version += 1;
      state.updatedAt = Date.now();
      const ttl = this.getRoomTtlSeconds(state);
      await Promise.all([
        this.store.set(normalized, state, ttl),
        this.store.setMeta(normalized, roomMeta, ttl),
      ]);
      this.emitRoomUpdated(state);
      return { ok: true, data: { left: true } };
    }

    // Active game: treat explicit leave as disconnect starting grace window
    await this.handleDisconnect(normalized, playerId);
    return { ok: true, data: { left: true } };
  }

  async startGame(
    roomCode: string,
    actorPlayerId: string,
  ): Promise<ManagerResult<{ state: GameState }>> {
    const normalized = roomCode.trim().toUpperCase();
    const state = await this.store.get(normalized);
    if (!state) {
      return { ok: false, error: 'ROOM_NOT_FOUND', message: 'Sala no encontrada.' };
    }
    const roomMeta = await this.getOrCreateMeta(normalized, state.playerOrder[0] ?? '');
    if (roomMeta.hostPlayerId !== actorPlayerId) {
      return { ok: false, error: 'UNAUTHORIZED', message: 'Solo el anfitrión puede iniciar la partida.' };
    }
    if (state.phase !== 'lobby') {
      return { ok: false, error: 'INVALID_PHASE', message: 'La partida ya ha comenzado.' };
    }
    if (state.playerOrder.length < MIN_PLAYERS) {
      return {
        ok: false,
        error: 'INVALID_ACTION',
        message: `Se necesitan al menos ${MIN_PLAYERS} jugadores para iniciar.`,
      };
    }

    const now = Date.now();
    state.phase = 'awaiting_roll';
    state.activePlayerIndex = 0;
    state.round = 1;
    state.turnNumber = 1;
    state.turnStartedAt = now;
    state.turnDeadlineAt = now + state.config.turnTimeoutMs;
    state.version += 1;
    state.updatedAt = now;

    const startEvent: GameEvent = {
      id: `ev_${state.version}_1_1`,
      type: 'game_started',
      message: `Partida iniciada en la sala ${state.roomCode}.`,
      turnNumber: 1,
      timestamp: now,
    };
    state.events.push(startEvent);
    roomMeta.replay = this.initReplayLog(state, now);

    const ttl = this.getRoomTtlSeconds(state);
    await Promise.all([
      this.store.set(normalized, state, ttl),
      this.store.setMeta(normalized, roomMeta, ttl),
    ]);
    this.emitRoomUpdated(state);
    this.emitGameState(state, [startEvent]);
    await this.notifyTurnIfHuman(state, roomMeta, 'game_started');
    this.scheduleBotIfNeeded(state);

    return { ok: true, data: { state } };
  }

  async executeAction(
    socketId: string,
    roomCode: string,
    playerId: string,
    action: GameAction,
  ): Promise<ManagerResult<{ state: GameState; events: GameEvent[] }>> {
    if (!this.checkRateLimit(socketId)) {
      return {
        ok: false,
        error: 'RATE_LIMITED',
        message: 'Demasiadas acciones en poco tiempo. Espera un momento.',
      };
    }

    const normalized = roomCode.trim().toUpperCase();
    const state = await this.store.get(normalized);
    if (!state) {
      return { ok: false, error: 'ROOM_NOT_FOUND', message: 'Sala no encontrada.' };
    }

    const prevActivePlayerId = state.playerOrder[state.activePlayerIndex] ?? null;
    const now = Date.now();
    const result = applyAction(state, playerId, action, {
      rng: this.rng,
      now,
    });

    if (!result.ok) {
      return {
        ok: false,
        error: result.error,
        message: result.message,
      };
    }

    const dice = this.extractDiceFromEvents(result.events);
    await this.persistAndBroadcast(result.state, result.events, prevActivePlayerId, {
      kind: 'action',
      playerId,
      action,
      now,
      ...(dice ? { dice } : {}),
    });
    return {
      ok: true,
      data: { state: result.state, events: result.events },
    };
  }

  async sendEmote(
    roomCode: string,
    playerId: string,
    emote: QuickEmote,
  ): Promise<void> {
    const normalized = roomCode.trim().toUpperCase();
    const state = await this.store.get(normalized);
    if (!state) return;
    const player = state.players[playerId];
    if (!player) return;

    this.io?.to(normalized).emit('game:emote', {
      playerId,
      playerName: player.name,
      emote,
      timestamp: Date.now(),
    });
  }

  async reconnectPlayer(payload: {
    roomCode: string;
    playerId: string;
    sessionToken: string;
  }): Promise<ManagerResult<{ state: GameState }>> {
    const normalized = payload.roomCode.trim().toUpperCase();
    const state = await this.store.get(normalized);
    if (!state) {
      return { ok: false, error: 'ROOM_NOT_FOUND', message: 'Sala no encontrada.' };
    }

    const roomMeta = await this.loadMeta(normalized);
    const expectedToken = roomMeta?.sessionTokens[payload.playerId];
    if (!expectedToken || !safeTokenCompare(expectedToken, payload.sessionToken)) {
      return { ok: false, error: 'UNAUTHORIZED', message: 'Token de sesión inválido.' };
    }

    const player = state.players[payload.playerId];
    if (!player) {
      return { ok: false, error: 'UNAUTHORIZED', message: 'Jugador no encontrado en la sala.' };
    }

    this.clearDisconnectTimer(normalized, payload.playerId);
    player.isConnected = true;
    player.disconnectedAt = null;
    player.isBot = false;
    state.version += 1;
    state.updatedAt = Date.now();

    await this.store.set(normalized, state, this.getRoomTtlSeconds(state));
    this.emitRoomUpdated(state);
    this.emitGameState(state, []);

    return { ok: true, data: { state } };
  }

  async handleDisconnect(roomCode: string, playerId: string): Promise<void> {
    const normalized = roomCode.trim().toUpperCase();
    const state = await this.store.get(normalized);
    if (!state) return;
    const player = state.players[playerId];
    if (!player) return;

    await this.loadMeta(normalized);

    if (state.phase === 'lobby' || state.phase === 'game_over') {
      if (state.phase === 'game_over') {
        this.clearRoomTimers(normalized);
      }
      player.isConnected = false;
      player.disconnectedAt = Date.now();
      state.version += 1;
      state.updatedAt = Date.now();
      await this.store.set(normalized, state, this.getRoomTtlSeconds(state));
      this.emitRoomUpdated(state);
      return;
    }

    const now = Date.now();
    player.isConnected = false;
    player.disconnectedAt = now;
    state.version += 1;
    state.updatedAt = now;
    await this.store.set(normalized, state, this.getRoomTtlSeconds(state));
    this.emitRoomUpdated(state);

    if (this.isAsyncConfig(state.config)) {
      // Async 24h turns persist turnDeadlineAt in store; disconnecting does not trigger 120s bot takeover.
      this.clearDisconnectTimer(normalized, playerId);
      return;
    }

    // Start reconnect grace window timer; on expiry hand control to AI bot
    this.clearDisconnectTimer(normalized, playerId);
    const graceMs = state.config.reconnectGraceMs ?? this.reconnectGraceMs;
    const timer = setTimeout(() => {
      void this.triggerBotTakeover(normalized, playerId);
    }, graceMs);
    timer.unref();
    this.disconnectTimers.set(this.disconnectKey(normalized, playerId), timer);
  }

  private async triggerBotTakeover(roomCode: string, playerId: string): Promise<void> {
    this.disconnectTimers.delete(this.disconnectKey(roomCode, playerId));
    const state = await this.store.get(roomCode);
    if (!state || state.phase === 'game_over' || state.phase === 'lobby') return;
    const player = state.players[playerId];
    if (!player || player.isConnected) return;

    const now = Date.now();
    player.isBot = true;
    state.version += 1;
    state.updatedAt = now;

    const ev: GameEvent = {
      id: `ev_${state.version}_${state.turnNumber}_bot`,
      type: 'timeout_enforced',
      playerId,
      message: `${player.name} no reconectó a tiempo; el bot de Metrópolis toma el control.`,
      turnNumber: state.turnNumber,
      timestamp: now,
    };
    state.events.push(ev);

    await this.persistAndBroadcast(state, [ev]);
  }

  private async notifyTurnIfHuman(
    state: GameState,
    roomMeta: RoomSessionMeta | null,
    reason: 'game_started' | 'turn_handoff',
  ): Promise<void> {
    if (state.phase === 'lobby' || state.phase === 'game_over') return;
    const active = getActivePlayer(state);
    if (!active || active.isBot || active.isBankrupt) return;

    const asyncMode = this.isAsyncConfig(state.config);
    const payload: TurnNotificationPayload = {
      roomId: state.roomId,
      roomCode: state.roomCode,
      playerId: active.id,
      playerKey: roomMeta?.playerKeys?.[active.id],
      playerName: active.name,
      round: state.round,
      turnNumber: state.turnNumber,
      turnDeadlineAt: state.turnDeadlineAt,
      asyncMode,
      isPlayerConnected: active.isConnected,
      reason,
      title: `Es tu turno en Metrópolis (${state.roomCode})`,
      body: asyncMode
        ? `Ronda ${state.round}: tienes 24h para completar tu turno en la sala ${state.roomCode}.`
        : `Ronda ${state.round}: te toca jugar en la sala ${state.roomCode}.`,
    };

    try {
      await Promise.resolve(this.turnNotifier.notifyTurnStarted(payload));
    } catch {
      // Notification failures must never interrupt authoritative game progression.
    }
  }

  private async persistAndBroadcast(
    state: GameState,
    events: GameEvent[],
    prevActivePlayerId?: string | null,
    replayStep?: Omit<ReplayStep, 'seq'>,
  ): Promise<void> {
    if (state.phase === 'game_over') {
      this.clearRoomTimers(state.roomCode);
    }
    const ttl = this.getRoomTtlSeconds(state);
    const roomMeta = await this.loadMeta(state.roomCode);
    let metaUpdated = false;
    if (replayStep && roomMeta?.replay) {
      roomMeta.replay.steps.push({
        ...replayStep,
        seq: roomMeta.replay.steps.length + 1,
      });
      metaUpdated = true;
    }

    await Promise.all([
      this.store.set(state.roomCode, state, ttl),
      metaUpdated && roomMeta ? this.store.setMeta(state.roomCode, roomMeta, ttl) : Promise.resolve(),
    ]);
    this.emitRoomUpdated(state);
    this.emitGameState(state, events);

    if (state.phase === 'game_over') {
      this.clearRoomTimers(state.roomCode);
      await this.recordMatchIfNeeded(state);
      return;
    }

    const nextActiveId = state.playerOrder[state.activePlayerIndex] ?? null;
    if (
      prevActivePlayerId !== undefined &&
      nextActiveId &&
      nextActiveId !== prevActivePlayerId
    ) {
      await this.notifyTurnIfHuman(state, roomMeta, 'turn_handoff');
    }

    this.scheduleBotIfNeeded(state);
  }

  private async recordMatchIfNeeded(state: GameState): Promise<void> {
    const roomMeta = await this.getOrCreateMeta(state.roomCode, state.playerOrder[0] ?? '');
    if (roomMeta.recordedMatch) return;
    roomMeta.recordedMatch = true;
    await this.store.setMeta(state.roomCode, roomMeta, this.getRoomTtlSeconds(state));

    const rankings = state.playerOrder
      .map((id) => {
        const p = state.players[id]!;
        return {
          player: p,
          netWorth: calculateNetWorth(state, id),
        };
      })
      .sort((a, b) => {
        if (a.player.id === state.winnerId) return -1;
        if (b.player.id === state.winnerId) return 1;
        if (a.player.isBankrupt !== b.player.isBankrupt) {
          return a.player.isBankrupt ? 1 : -1;
        }
        if (a.player.isBankrupt && b.player.isBankrupt) {
          return (b.player.bankruptOrder ?? 0) - (a.player.bankruptOrder ?? 0);
        }
        return b.netWorth - a.netWorth;
      });

    const players: MatchPlayerRecord[] = rankings.map((entry, idx) => ({
      playerId: entry.player.id,
      displayName: entry.player.name,
      isBot: entry.player.isBot,
      finalBalance: entry.player.balance,
      finalNetWorth: entry.netWorth,
      isBankrupt: entry.player.isBankrupt,
      bankruptOrder: entry.player.bankruptOrder,
      placement: idx + 1,
    }));

    const endedAt = Date.now();
    try {
      await this.history.recordMatchResult({
        matchId: state.roomId,
        roomCode: state.roomCode,
        winnerId: state.winnerId,
        winReason: state.winReason,
        rounds: state.round,
        turns: state.turnNumber,
        fastMode: state.config.fastMode,
        startedAt: roomMeta.replay?.startedAt ?? state.createdAt,
        endedAt,
        players,
      });

      if (roomMeta.replay) {
        await this.history.saveMatchReplay(state.roomId, roomMeta.replay);
      }

      if (state.config.isPublic) {
        const seenKeys = new Set<string>();
        const ratedParticipants: Array<{
          playerKey: string;
          displayName: string;
          placement: number;
        }> = [];

        rankings.forEach((entry, idx) => {
          const explicitKey = roomMeta.playerKeys?.[entry.player.id];
          const playerKey =
            explicitKey ??
            (!entry.player.isBot ? normalizePlayerKey(undefined, entry.player.name) : null);
          if (!playerKey || seenKeys.has(playerKey)) return;
          seenKeys.add(playerKey);
          ratedParticipants.push({
            playerKey,
            displayName: entry.player.name,
            placement: idx + 1,
          });
        });

        if (ratedParticipants.length >= 2) {
          const existingRatings = await this.history.getPlayerRatings(
            ratedParticipants.map((p) => p.playerKey),
          );
          const eloUpdates = calculateMultiplayerElo(
            ratedParticipants.map((p) => ({
              id: p.playerKey,
              rating: existingRatings[p.playerKey]?.elo ?? DEFAULT_ELO,
              placement: p.placement,
            })),
          );
          const updateMap = new Map(eloUpdates.map((u) => [u.id, u]));

          const nextEntries: LeaderboardEntry[] = ratedParticipants.map((p) => {
            const prev = existingRatings[p.playerKey];
            const update = updateMap.get(p.playerKey);
            return {
              playerKey: p.playerKey,
              displayName: p.displayName,
              elo: update?.newRating ?? prev?.elo ?? DEFAULT_ELO,
              matchesPlayed: (prev?.matchesPlayed ?? 0) + 1,
              wins: (prev?.wins ?? 0) + (p.placement === 1 ? 1 : 0),
              updatedAt: endedAt,
            };
          });

          await this.history.upsertPlayerRatings(nextEntries);
        }
      }
    } catch {
      roomMeta.recordedMatch = false;
      await this.store.setMeta(state.roomCode, roomMeta, this.getRoomTtlSeconds(state)).catch(() => {});
    }
  }

  private findEligibleBot(state: GameState): string | null {
    if (state.phase === 'lobby' || state.phase === 'game_over') return null;

    if (state.phase === 'auction' && state.auction) {
      for (const pid of state.playerOrder) {
        const p = state.players[pid];
        if (!p || !p.isBot || p.isBankrupt) continue;
        if (state.auction.passedPlayerIds.includes(pid)) continue;
        if (state.auction.highestBidderId === pid) continue;
        return pid;
      }
      return null;
    }

    if (state.phase === 'resolving_debt' && state.pendingDebt) {
      const debtor = state.players[state.pendingDebt.playerId];
      return debtor?.isBot && !debtor.isBankrupt ? debtor.id : null;
    }

    const active = getActivePlayer(state);
    if (active?.isBot && !active.isBankrupt) {
      return active.id;
    }
    return null;
  }

  private scheduleBotIfNeeded(state: GameState): void {
    const normalized = state.roomCode.trim().toUpperCase();
    this.clearBotTimer(normalized);
    const botId = this.findEligibleBot(state);
    if (!botId) return;

    const timer = setTimeout(() => {
      void this.runBotStep(normalized, botId);
    }, this.botStepDelayMs);
    timer.unref();
    this.botTimers.set(normalized, timer);
  }

  private async runBotStep(roomCode: string, botId: string): Promise<void> {
    const normalized = roomCode.trim().toUpperCase();
    this.botTimers.delete(normalized);
    const state = await this.store.get(normalized);
    if (!state || state.phase === 'game_over' || state.phase === 'lobby') return;

    const action = chooseBotAction(state, botId, this.rng);
    if (!action) {
      this.scheduleBotIfNeeded(state);
      return;
    }

    const prevActivePlayerId = state.playerOrder[state.activePlayerIndex] ?? null;
    const now = Date.now();
    const result = applyAction(state, botId, action, {
      rng: this.rng,
      now,
    });
    if (!result.ok) {
      return;
    }

    const dice = this.extractDiceFromEvents(result.events);
    await this.persistAndBroadcast(result.state, result.events, prevActivePlayerId, {
      kind: 'action',
      playerId: botId,
      action,
      now,
      ...(dice ? { dice } : {}),
    });
  }

  async tickTimers(now: number = Date.now()): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const roomCodes = await this.store.listRoomCodes();

      for (const code of roomCodes) {
        const state = await this.store.get(code);
        if (!state || state.phase === 'lobby' || state.phase === 'game_over') continue;

        if (!this.botTimers.has(code)) {
          this.scheduleBotIfNeeded(state);
        }

        if (state.phase === 'auction' && state.auction) {
          const remainingMs = Math.max(0, state.auction.expiresAt - now);
          this.io?.to(code).emit('game:timer', {
            phase: state.phase,
            deadlineAt: state.auction.expiresAt,
            remainingMs,
          });

          if (now >= state.auction.expiresAt) {
            const active = getActivePlayer(state);
            if (active) {
              const prevActivePlayerId = state.playerOrder[state.activePlayerIndex] ?? null;
              const res = applyAction(state, active.id, { type: 'RESOLVE_AUCTION' }, {
                rng: this.rng,
                now,
              });
              if (res.ok) {
                await this.persistAndBroadcast(res.state, res.events, prevActivePlayerId, {
                  kind: 'action',
                  playerId: active.id,
                  action: { type: 'RESOLVE_AUCTION' },
                  now,
                });
              }
            }
          }
          continue;
        }

        if (state.turnDeadlineAt !== null) {
          const remainingMs = Math.max(0, state.turnDeadlineAt - now);
          this.io?.to(code).emit('game:timer', {
            phase: state.phase,
            deadlineAt: state.turnDeadlineAt,
            remainingMs,
          });

          if (now >= state.turnDeadlineAt) {
            const prevActivePlayerId = state.playerOrder[state.activePlayerIndex] ?? null;
            const res = forceTurnTimeout(state, now, this.rng);
            if (res.ok) {
              const dice = this.extractDiceFromEvents(res.events);
              await this.persistAndBroadcast(res.state, res.events, prevActivePlayerId, {
                kind: 'timeout',
                playerId: prevActivePlayerId ?? '',
                now,
                ...(dice ? { dice } : {}),
              });
            }
          }
        }
      }
    } finally {
      this.ticking = false;
    }
  }

  close(): void {
    if (this.tickInterval) {
      clearInterval(this.tickInterval);
      this.tickInterval = null;
    }
    for (const timer of this.disconnectTimers.values()) {
      clearTimeout(timer);
    }
    this.disconnectTimers.clear();
    for (const timer of this.botTimers.values()) {
      clearTimeout(timer);
    }
    this.botTimers.clear();
    this.rateLimits.clear();
  }
}
