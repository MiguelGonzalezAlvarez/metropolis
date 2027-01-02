import { io, type Socket } from 'socket.io-client';
import {
  ASYNC_ROOM_TTL_SECONDS,
  ASYNC_TURN_TIMEOUT_MS,
  DEFAULT_GLOBAL_EVENTS_EVERY_ROUNDS,
  DEFAULT_ROOM_CONFIG,
  DEFAULT_TOURNAMENT_ELIMINATION_ROUNDS,
  FAST_ROOM_CONFIG,
  MAX_PLAYERS,
  PLAYER_COLORS,
  PLAYER_TOKENS,
  RECONNECT_GRACE_MS,
  type GameAction,
  type GameEvent,
  type GameState,
  type LeaderboardEntry,
  type MatchReplayData,
  type MatchmakingMatchFound,
  type MatchmakingQueueStatus,
  type QuickEmote,
  type RecentMatchSummary,
  type RoomConfig,
  type SocketAck,
  type SocketClientEvents,
  type SocketServerEvents,
} from '@metropolis/shared';
import {
  applyAction,
  chooseBotAction,
  createGameState,
  forceTurnTimeout,
} from '@metropolis/engine';

export type ClientMode = 'idle' | 'online' | 'offline';

export interface StoredSession {
  roomCode: string;
  playerId: string;
  token: string;
  playerName: string;
  savedAt: number;
  asyncMode?: boolean;
}

export interface EmoteNotification {
  id: string;
  playerId: string;
  playerName: string;
  emote: QuickEmote;
  timestamp: number;
}

export interface GameClientSnapshot {
  mode: ClientMode;
  connected: boolean;
  connecting: boolean;
  matchmaking: MatchmakingQueueStatus | null;
  state: GameState | null;
  playerId: string | null;
  roomCode: string | null;
  hostPlayerId: string | null;
  error: string | null;
  lastEvents: GameEvent[];
  emotes: EmoteNotification[];
  remainingMs: number | null;
}

export interface CreateRoomParams {
  playerName: string;
  fastMode?: boolean;
  asyncMode?: boolean;
  maxPlayers?: number;
  maxRounds?: number | null;
  inflationEnabled?: boolean;
  globalEventsEveryRounds?: number | null;
  tournamentMode?: boolean;
}

type Listener = (snapshot: GameClientSnapshot) => void;

const STORAGE_KEY = 'metropolis.session.v1';
const PLAYER_KEY_STORAGE_KEY = 'metropolis.player_key.v1';
const BOT_NAMES = ['Lía', 'Mateo', 'Nora', 'Santi', 'Clara'];

function generateClientPlayerKey(): string {
  if (typeof crypto !== 'undefined') {
    if (typeof crypto.randomUUID === 'function') {
      return `usr_${crypto.randomUUID().slice(0, 12)}`;
    }
    if (typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(6);
      crypto.getRandomValues(bytes);
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      return `usr_${hex}`;
    }
  }
  return `usr_${Date.now().toString(36)}`;
}

function getOrCreatePlayerKey(): string {
  try {
    const existing = localStorage.getItem(PLAYER_KEY_STORAGE_KEY);
    if (existing && existing.trim().length > 0) {
      return existing;
    }
    const generated = generateClientPlayerKey();
    localStorage.setItem(PLAYER_KEY_STORAGE_KEY, generated);
    return generated;
  } catch {
    return generateClientPlayerKey();
  }
}

function getServerUrl(): string {
  const configured = import.meta.env.VITE_SERVER_URL as string | undefined;
  if (configured && configured.trim().length > 0) {
    return configured.trim();
  }
  return 'http://localhost:3001';
}

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

export function loadStoredSession(): StoredSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredSession>;
    if (
      typeof parsed.roomCode === 'string' &&
      typeof parsed.playerId === 'string' &&
      typeof parsed.token === 'string' &&
      typeof parsed.savedAt === 'number'
    ) {
      const maxAgeMs = parsed.asyncMode ? ASYNC_ROOM_TTL_SECONDS * 1000 : RECONNECT_GRACE_MS;
      if (Date.now() - parsed.savedAt > maxAgeMs) {
        localStorage.removeItem(STORAGE_KEY);
        return null;
      }
      return {
        roomCode: parsed.roomCode,
        playerId: parsed.playerId,
        token: parsed.token,
        playerName: typeof parsed.playerName === 'string' ? parsed.playerName : 'Jugador',
        savedAt: parsed.savedAt,
        asyncMode: typeof parsed.asyncMode === 'boolean' ? parsed.asyncMode : undefined,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function sanitizeSessionToken(value: string, maxLen: number): string {
  return value.replace(/[^A-Za-z0-9_-]/g, '').slice(0, maxLen);
}

function sanitizePlayerName(value: string): string {
  const cleaned = value
    .replace(/[^A-Za-z0-9 _\-\u00C0-\u00FF]/g, '')
    .trim()
    .slice(0, 24);
  if (/^[A-Za-z0-9 _\-\u00C0-\u00FF]{1,24}$/.test(cleaned)) {
    return cleaned;
  }
  return 'Jugador';
}

function saveStoredSession(session: StoredSession): void {
  try {
    const sanitized: StoredSession = {
      roomCode: sanitizeSessionToken(session.roomCode, 12).toUpperCase(),
      playerId: sanitizeSessionToken(session.playerId, 64),
      token: sanitizeSessionToken(session.token, 128),
      playerName: sanitizePlayerName(session.playerName),
      savedAt: Number.isFinite(session.savedAt) ? session.savedAt : Date.now(),
      asyncMode: Boolean(session.asyncMode),
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearStoredSession(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore
  }
}

function buildConfig(params: CreateRoomParams): Partial<RoomConfig> {
  const base = params.fastMode ? FAST_ROOM_CONFIG : DEFAULT_ROOM_CONFIG;
  const asyncMode = Boolean(params.asyncMode);
  const turnTimeoutMs = asyncMode ? ASYNC_TURN_TIMEOUT_MS : base.turnTimeoutMs;
  const tournamentMode = Boolean(params.tournamentMode);
  const globalEventsEveryRounds =
    params.globalEventsEveryRounds === undefined
      ? tournamentMode
        ? DEFAULT_GLOBAL_EVENTS_EVERY_ROUNDS
        : null
      : params.globalEventsEveryRounds;

  return {
    ...base,
    fastMode: Boolean(params.fastMode),
    asyncMode,
    turnTimeoutMs,
    maxPlayers: Math.max(2, Math.min(MAX_PLAYERS, params.maxPlayers ?? MAX_PLAYERS)),
    maxRounds: params.maxRounds === undefined ? base.maxRounds : params.maxRounds,
    inflationEveryRounds:
      params.inflationEnabled === false ? null : (base.inflationEveryRounds ?? 8),
    tournamentMode,
    globalEventsEveryRounds,
    tournamentEliminationEveryRounds: tournamentMode
      ? DEFAULT_TOURNAMENT_ELIMINATION_ROUNDS
      : null,
  };
}

export class GameClient {
  private socket: Socket<SocketServerEvents, SocketClientEvents> | null = null;
  private listeners = new Set<Listener>();
  private botTimer: number | null = null;
  private deadlineTimer: number | null = null;
  private emoteTimers = new Map<string, number>();

  private snapshot: GameClientSnapshot = {
    mode: 'idle',
    connected: false,
    connecting: false,
    matchmaking: null,
    state: null,
    playerId: null,
    roomCode: null,
    hostPlayerId: null,
    error: null,
    lastEvents: [],
    emotes: [],
    remainingMs: null,
  };

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSnapshot(): GameClientSnapshot {
    return this.snapshot;
  }

  private emit(partial: Partial<GameClientSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...partial };
    for (const listener of this.listeners) {
      listener(this.snapshot);
    }
  }

  private clearTimers(): void {
    if (this.botTimer !== null) {
      window.clearTimeout(this.botTimer);
      this.botTimer = null;
    }
    if (this.deadlineTimer !== null) {
      window.clearInterval(this.deadlineTimer);
      this.deadlineTimer = null;
    }
    for (const timer of this.emoteTimers.values()) {
      window.clearTimeout(timer);
    }
    this.emoteTimers.clear();
  }

  private startDeadlineTicker(): void {
    if (this.deadlineTimer !== null) {
      window.clearInterval(this.deadlineTimer);
    }
    this.deadlineTimer = window.setInterval(() => {
      const state = this.snapshot.state;
      if (!state || state.phase === 'lobby' || state.phase === 'game_over') {
        if (this.snapshot.remainingMs !== null) {
          this.emit({ remainingMs: null });
        }
        return;
      }

      const deadline =
        state.phase === 'auction' && state.auction
          ? state.auction.expiresAt
          : state.turnDeadlineAt;

      if (!deadline) {
        if (this.snapshot.remainingMs !== null) {
          this.emit({ remainingMs: null });
        }
        return;
      }

      const remaining = Math.max(0, deadline - Date.now());
      this.emit({ remainingMs: remaining });

      if (this.snapshot.mode === 'offline' && remaining === 0) {
        this.enforceOfflineTimeout();
      }
    }, 500);
  }

  private pushEmote(playerId: string, playerName: string, emote: QuickEmote, timestamp = Date.now()): void {
    const id = `${playerId}_${timestamp}_${Math.random().toString(36).slice(2, 6)}`;
    const nextEmote: EmoteNotification = { id, playerId, playerName, emote, timestamp };
    this.emit({ emotes: [...this.snapshot.emotes.slice(-5), nextEmote] });

    const timer = window.setTimeout(() => {
      this.emoteTimers.delete(id);
      this.emit({ emotes: this.snapshot.emotes.filter((e) => e.id !== id) });
    }, 3200);
    this.emoteTimers.set(id, timer);
  }

  private ensureSocket(): Socket<SocketServerEvents, SocketClientEvents> {
    if (this.socket) {
      return this.socket;
    }

    const socket: Socket<SocketServerEvents, SocketClientEvents> = io(getServerUrl(), {
      transports: ['websocket', 'polling'],
      autoConnect: false,
      timeout: 6000,
      reconnection: true,
      reconnectionAttempts: 5,
      reconnectionDelay: 1000,
    });

    socket.on('connect', () => {
      this.emit({ connected: true, connecting: false });
    });

    socket.on('disconnect', () => {
      if (this.snapshot.mode === 'online') {
        this.emit({ connected: false, matchmaking: null });
      }
    });

    socket.on('connect_error', () => {
      this.emit({
        connected: false,
        connecting: false,
        matchmaking: null,
        error: 'No se pudo conectar con el servidor. Puedes usar "Jugar Offline vs Bots".',
      });
    });

    socket.on('room:updated', ({ summary, state }) => {
      this.emit({
        state,
        roomCode: summary.roomCode,
        hostPlayerId: summary.hostPlayerId,
        error: null,
      });
    });

    socket.on('game:state', ({ state, events }) => {
      this.emit({
        state,
        lastEvents: events,
        error: null,
      });
      this.startDeadlineTicker();
    });

    socket.on('game:error', ({ message }) => {
      this.emit({ error: message });
    });

    socket.on('game:emote', (payload) => {
      this.pushEmote(payload.playerId, payload.playerName, payload.emote, payload.timestamp);
    });

    socket.on('game:timer', ({ remainingMs }) => {
      this.emit({ remainingMs });
    });

    socket.on('matchmaking:status', (status) => {
      this.emit({ matchmaking: status.queued ? status : null });
    });

    socket.on('matchmaking:matched', (payload: MatchmakingMatchFound) => {
      const playerName = payload.state.players[payload.playerId]?.name ?? 'Jugador';
      saveStoredSession({
        roomCode: payload.roomCode,
        playerId: payload.playerId,
        token: payload.sessionToken,
        playerName,
        savedAt: Date.now(),
      });
      this.emit({
        mode: 'online',
        connected: true,
        connecting: false,
        matchmaking: null,
        state: payload.state,
        playerId: payload.playerId,
        roomCode: payload.roomCode,
        hostPlayerId: payload.state.playerOrder[0] ?? payload.playerId,
        error: null,
        lastEvents: payload.state.events.slice(-3),
      });
      this.startDeadlineTicker();
    });

    this.socket = socket;
    return socket;
  }

  private async connectOnline(): Promise<Socket<SocketServerEvents, SocketClientEvents>> {
    const socket = this.ensureSocket();
    if (socket.connected) return socket;

    this.emit({ connecting: true, error: null });
    return new Promise((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        cleanup();
        reject(new Error('Tiempo de espera agotado al conectar con el servidor.'));
      }, 6500);

      const onConnect = () => {
        cleanup();
        resolve(socket);
      };
      const onError = () => {
        cleanup();
        reject(new Error('Servidor no disponible. Usa "Jugar Offline vs Bots".'));
      };
      const cleanup = () => {
        window.clearTimeout(timeout);
        socket.off('connect', onConnect);
        socket.off('connect_error', onError);
      };

      socket.once('connect', onConnect);
      socket.once('connect_error', onError);
      socket.connect();
    });
  }

  private emitWithAck<T>(
    event: (ack: (res: SocketAck<T>) => void) => void,
    fallbackMsg: string,
  ): Promise<SocketAck<T>> {
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        resolve({ ok: false, error: 'INVALID_ACTION', message: fallbackMsg });
      }, 7000);
      event((res) => {
        window.clearTimeout(timer);
        resolve(res);
      });
    });
  }

  // ==================== ONLINE ROOM OPERATIONS ====================

  async createRoom(params: CreateRoomParams): Promise<boolean> {
    this.clearTimers();
    const playerName = params.playerName.trim() || 'Anfitrión';
    try {
      const socket = await this.connectOnline();
      const config = buildConfig(params);
      const res = await this.emitWithAck<{
        roomId: string;
        roomCode: string;
        playerId: string;
        sessionToken: string;
        state: GameState;
      }>(
        (ack) =>
          socket.emit(
            'room:create',
            { playerName, playerKey: getOrCreatePlayerKey(), config },
            ack,
          ),
        'No se pudo crear la sala.',
      );

      if (!res.ok) {
        this.emit({ error: res.message, connecting: false });
        return false;
      }

      saveStoredSession({
        roomCode: res.data.roomCode,
        playerId: res.data.playerId,
        token: res.data.sessionToken,
        playerName,
        savedAt: Date.now(),
        asyncMode: Boolean(
          res.data.state.config.asyncMode || res.data.state.config.turnTimeoutMs >= ASYNC_TURN_TIMEOUT_MS,
        ),
      });

      this.emit({
        mode: 'online',
        connected: true,
        connecting: false,
        matchmaking: null,
        state: res.data.state,
        playerId: res.data.playerId,
        roomCode: res.data.roomCode,
        hostPlayerId: res.data.playerId,
        error: null,
        lastEvents: [],
      });
      this.startDeadlineTicker();
      return true;
    } catch (err) {
      this.emit({
        connecting: false,
        error: err instanceof Error ? err.message : 'Error de conexión.',
      });
      return false;
    }
  }

  async joinRoom(roomCodeInput: string, playerNameInput: string): Promise<boolean> {
    this.clearTimers();
    const roomCode = roomCodeInput.trim().toUpperCase();
    const playerName = playerNameInput.trim() || 'Jugador';
    if (roomCode.length < 4) {
      this.emit({ error: 'Introduce un código de sala válido.' });
      return false;
    }

    try {
      const socket = await this.connectOnline();
      const existing = loadStoredSession();
      const sessionToken =
        existing && existing.roomCode === roomCode ? existing.token : undefined;

      const res = await this.emitWithAck<{
        roomId: string;
        roomCode: string;
        playerId: string;
        sessionToken: string;
        state: GameState;
      }>(
        (ack) =>
          socket.emit(
            'room:join',
            { roomCode, playerName, playerKey: getOrCreatePlayerKey(), sessionToken },
            ack,
          ),
        'No se pudo unir a la sala.',
      );

      if (!res.ok) {
        this.emit({ error: res.message, connecting: false });
        return false;
      }

      saveStoredSession({
        roomCode: res.data.roomCode,
        playerId: res.data.playerId,
        token: res.data.sessionToken,
        playerName,
        savedAt: Date.now(),
        asyncMode: Boolean(
          res.data.state.config.asyncMode || res.data.state.config.turnTimeoutMs >= ASYNC_TURN_TIMEOUT_MS,
        ),
      });

      this.emit({
        mode: 'online',
        connected: true,
        connecting: false,
        state: res.data.state,
        playerId: res.data.playerId,
        roomCode: res.data.roomCode,
        error: null,
        lastEvents: [],
      });
      this.startDeadlineTicker();
      return true;
    } catch (err) {
      this.emit({
        connecting: false,
        error: err instanceof Error ? err.message : 'Error de conexión.',
      });
      return false;
    }
  }

  async reconnectStored(): Promise<boolean> {
    const stored = loadStoredSession();
    if (!stored) return false;

    try {
      const socket = await this.connectOnline();
      const res = await this.emitWithAck<{ state: GameState }>(
        (ack) =>
          socket.emit(
            'game:reconnect',
            {
              roomCode: stored.roomCode,
              playerId: stored.playerId,
              sessionToken: stored.token,
            },
            ack,
          ),
        'No se pudo reconectar a la sala anterior.',
      );

      if (!res.ok) {
        clearStoredSession();
        this.emit({ connecting: false, error: res.message });
        return false;
      }

      saveStoredSession({
        ...stored,
        savedAt: Date.now(),
        asyncMode: Boolean(
          res.data.state.config.asyncMode || res.data.state.config.turnTimeoutMs >= ASYNC_TURN_TIMEOUT_MS,
        ),
      });
      this.emit({
        mode: 'online',
        connected: true,
        connecting: false,
        state: res.data.state,
        playerId: stored.playerId,
        roomCode: stored.roomCode,
        error: null,
      });
      this.startDeadlineTicker();
      return true;
    } catch {
      this.emit({ connecting: false });
      return false;
    }
  }

  async addBot(): Promise<void> {
    const { mode, state } = this.snapshot;
    if (!state || state.phase !== 'lobby') return;

    if (mode === 'offline') {
      const count = state.playerOrder.length;
      if (count >= state.config.maxPlayers) return;
      const botId = `bot_${Date.now()}_${count}`;
      const botName = BOT_NAMES[(count - 1) % BOT_NAMES.length] ?? `Bot ${count}`;
      const next = structuredClone(state);
      next.playerOrder.push(botId);
      next.players[botId] = {
        id: botId,
        name: botName,
        color: PLAYER_COLORS[count % PLAYER_COLORS.length] ?? '#10B981',
        token: PLAYER_TOKENS[count % PLAYER_TOKENS.length] ?? 'cube',
        isBot: true,
        isConnected: true,
        disconnectedAt: null,
        balance: next.config.startingBalance,
        position: 0,
        inAudit: false,
        auditTurns: 0,
        auditPasses: 0,
        consecutiveDoubles: 0,
        isBankrupt: false,
        bankruptOrder: null,
        joinedAt: Date.now(),
      };
      this.emit({ state: next, error: null });
      return;
    }

    if (this.socket?.connected) {
      const res = await this.emitWithAck<{ botId: string; state: GameState }>(
        (ack) => this.socket!.emit('room:add_bot', {}, ack),
        'No se pudo añadir bot.',
      );
      if (res.ok) {
        this.emit({ state: res.data.state, error: null });
      } else {
        this.emit({ error: res.message });
      }
    }
  }

  async kickPlayer(targetPlayerId: string): Promise<void> {
    const { mode, state, playerId } = this.snapshot;
    if (!state || state.phase !== 'lobby' || targetPlayerId === playerId) return;

    if (mode === 'offline') {
      const next = structuredClone(state);
      next.playerOrder = next.playerOrder.filter((id) => id !== targetPlayerId);
      delete next.players[targetPlayerId];
      this.emit({ state: next });
      return;
    }

    if (this.socket?.connected) {
      const res = await this.emitWithAck<{ kicked: true; state: GameState }>(
        (ack) => this.socket!.emit('room:kick', { playerId: targetPlayerId }, ack),
        'No se pudo expulsar jugador.',
      );
      if (res.ok) {
        this.emit({ state: res.data.state, error: null });
      } else {
        this.emit({ error: res.message });
      }
    }
  }

  async startGame(): Promise<void> {
    const { mode, state } = this.snapshot;
    if (!state || state.phase !== 'lobby') return;

    if (mode === 'offline') {
      if (state.playerOrder.length < 2) {
        this.emit({ error: 'Necesitas al menos 2 jugadores para empezar.' });
        return;
      }
      const next = createGameState({
        roomId: state.roomId,
        roomCode: state.roomCode,
        config: state.config,
        players: state.playerOrder.map((id) => {
          const p = state.players[id]!;
          return {
            id: p.id,
            name: p.name,
            color: p.color,
            token: p.token,
            isBot: p.isBot,
            isConnected: true,
          };
        }),
        startInLobby: false,
      });
      this.emit({ state: next, lastEvents: next.events.slice(-3), error: null });
      this.startDeadlineTicker();
      this.scheduleOfflineBotStep();
      return;
    }

    if (this.socket?.connected) {
      const res = await this.emitWithAck<{ state: GameState }>(
        (ack) => this.socket!.emit('room:start', ack),
        'No se pudo iniciar la partida.',
      );
      if (res.ok) {
        this.emit({ state: res.data.state, error: null });
        this.startDeadlineTicker();
      } else {
        this.emit({ error: res.message });
      }
    }
  }

  // ==================== OFFLINE SOLO MODE ====================

  startOfflineDemo(params: CreateRoomParams, botCount = 3): void {
    this.clearTimers();
    if (this.socket?.connected) {
      this.socket.disconnect();
    }

    const playerName = params.playerName.trim() || 'Tú';
    const localId = 'local_human';
    const clampedBots = Math.max(1, Math.min(5, botCount));
    const roomCode = generateRoomCode();
    const config = buildConfig(params);

    const players = [
      {
        id: localId,
        name: playerName,
        color: PLAYER_COLORS[0]!,
        token: PLAYER_TOKENS[0]!,
        isBot: false,
        isConnected: true,
      },
      ...Array.from({ length: clampedBots }, (_, i) => ({
        id: `bot_${i + 1}`,
        name: BOT_NAMES[i % BOT_NAMES.length] ?? `Bot ${i + 1}`,
        color: PLAYER_COLORS[(i + 1) % PLAYER_COLORS.length]!,
        token: PLAYER_TOKENS[(i + 1) % PLAYER_TOKENS.length]!,
        isBot: true,
        isConnected: true,
      })),
    ];

    const state = createGameState({
      roomId: `local_${Date.now()}`,
      roomCode,
      config,
      players,
      startInLobby: false,
    });

    this.emit({
      mode: 'offline',
      connected: true,
      connecting: false,
      state,
      playerId: localId,
      roomCode,
      hostPlayerId: localId,
      error: null,
      lastEvents: state.events.slice(-3),
      emotes: [],
    });

    this.startDeadlineTicker();
    this.scheduleOfflineBotStep();
  }

  private enforceOfflineTimeout(): void {
    const state = this.snapshot.state;
    if (!state || this.snapshot.mode !== 'offline') return;
    if (state.phase === 'lobby' || state.phase === 'game_over') return;

    const result = forceTurnTimeout(state, Date.now());
    if (result.ok) {
      this.emit({ state: result.state, lastEvents: result.events });
      this.scheduleOfflineBotStep();
    }
  }

  private scheduleOfflineBotStep(): void {
    if (this.botTimer !== null) {
      window.clearTimeout(this.botTimer);
      this.botTimer = null;
    }

    const state = this.snapshot.state;
    if (!state || this.snapshot.mode !== 'offline') return;
    if (state.phase === 'lobby' || state.phase === 'game_over') return;

    // Auto-respond to pending trades aimed at bots
    const pendingBotTrade = state.trades.find(
      (t) => t.status === 'pending' && state.players[t.toPlayerId]?.isBot,
    );
    if (pendingBotTrade) {
      this.botTimer = window.setTimeout(() => {
        const current = this.snapshot.state;
        if (!current) return;
        const netOffer =
          pendingBotTrade.offeredCash -
          pendingBotTrade.requestedCash +
          (pendingBotTrade.offeredTiles.length - pendingBotTrade.requestedTiles.length) * 140;
        const accept = netOffer >= 20;
        const res = applyAction(current, pendingBotTrade.toPlayerId, {
          type: 'RESPOND_TRADE',
          tradeId: pendingBotTrade.id,
          accept,
        });
        if (res.ok) {
          this.emit({ state: res.state, lastEvents: res.events });
          this.scheduleOfflineBotStep();
        }
      }, 900);
      return;
    }

    // Find a bot that can act right now
    let actingBotId: string | null = null;
    let botAction: GameAction | null = null;

    if (state.phase === 'auction' && state.auction) {
      for (const id of state.playerOrder) {
        const p = state.players[id];
        if (!p || !p.isBot || p.isBankrupt) continue;
        const act = chooseBotAction(state, id);
        if (act) {
          actingBotId = id;
          botAction = act;
          break;
        }
      }
    } else if (state.phase === 'resolving_debt' && state.pendingDebt) {
      const p = state.players[state.pendingDebt.playerId];
      if (p?.isBot) {
        actingBotId = p.id;
        botAction = chooseBotAction(state, p.id);
      }
    } else {
      const activeId = state.playerOrder[state.activePlayerIndex];
      const active = activeId ? state.players[activeId] : undefined;
      if (active?.isBot) {
        actingBotId = active.id;
        botAction = chooseBotAction(state, active.id);
      }
    }

    if (!actingBotId || !botAction) return;

    const delay = state.phase === 'auction' ? 650 : 750;
    this.botTimer = window.setTimeout(() => {
      const current = this.snapshot.state;
      if (!current || this.snapshot.mode !== 'offline') return;
      const res = applyAction(current, actingBotId!, botAction!, { now: Date.now() });
      if (res.ok) {
        this.emit({ state: res.state, lastEvents: res.events });
        this.scheduleOfflineBotStep();
      }
    }, delay);
  }

  // ==================== ACTIONS ====================

  async sendAction(action: GameAction): Promise<boolean> {
    const { mode, state, playerId } = this.snapshot;
    if (!state || !playerId) return false;

    if (action.type === 'SEND_EMOTE') {
      const me = state.players[playerId];
      if (mode === 'offline') {
        this.pushEmote(playerId, me?.name ?? 'Tú', action.emote);
        return true;
      }
      if (this.socket?.connected) {
        this.socket.emit('game:emote', { emote: action.emote });
        return true;
      }
      return false;
    }

    if (mode === 'offline') {
      const res = applyAction(state, playerId, action, { now: Date.now() });
      if (!res.ok) {
        this.emit({ error: res.message });
        return false;
      }
      this.emit({ state: res.state, lastEvents: res.events, error: null });
      this.scheduleOfflineBotStep();
      return true;
    }

    if (this.socket?.connected) {
      const res = await this.emitWithAck<{ state: GameState; events: GameEvent[] }>(
        (ack) => this.socket!.emit('game:action', action, ack),
        'No se pudo ejecutar la acción.',
      );
      if (!res.ok) {
        this.emit({ error: res.message });
        return false;
      }
      this.emit({ state: res.data.state, lastEvents: res.data.events, error: null });
      return true;
    }

    this.emit({ error: 'Sin conexión con el servidor.' });
    return false;
  }

  async joinMatchmaking(playerNameInput: string, targetPlayers = 2): Promise<boolean> {
    this.clearTimers();
    const playerName = playerNameInput.trim() || 'Jugador';
    try {
      const socket = await this.connectOnline();
      const res = await this.emitWithAck<MatchmakingQueueStatus>(
        (ack) =>
          socket.emit(
            'matchmaking:join',
            {
              playerName,
              playerKey: getOrCreatePlayerKey(),
              targetPlayers,
            },
            ack,
          ),
        'No se pudo entrar en la cola pública.',
      );

      if (!res.ok) {
        this.emit({ error: res.message, connecting: false });
        return false;
      }

      this.emit({
        mode: 'online',
        connected: true,
        connecting: false,
        matchmaking: res.data.queued ? res.data : null,
        error: null,
      });
      return true;
    } catch (err) {
      this.emit({
        connecting: false,
        matchmaking: null,
        error: err instanceof Error ? err.message : 'Error de conexión.',
      });
      return false;
    }
  }

  async leaveMatchmaking(): Promise<void> {
    if (this.socket?.connected) {
      await this.emitWithAck<{ left: true }>(
        (ack) => this.socket!.emit('matchmaking:leave', ack),
        'No se pudo salir de la cola pública.',
      );
    }
    this.emit({ matchmaking: null });
  }

  async fetchLeaderboard(limit = 20): Promise<LeaderboardEntry[]> {
    const res = await fetch(`${getServerUrl()}/api/leaderboard?limit=${encodeURIComponent(String(limit))}`);
    if (!res.ok) {
      throw new Error('No se pudo cargar el ranking ELO.');
    }
    const payload = (await res.json()) as { leaderboard?: LeaderboardEntry[] };
    return Array.isArray(payload.leaderboard) ? payload.leaderboard : [];
  }

  async fetchRecentMatches(limit = 15): Promise<RecentMatchSummary[]> {
    const res = await fetch(`${getServerUrl()}/api/matches/recent?limit=${encodeURIComponent(String(limit))}`);
    if (!res.ok) {
      throw new Error('No se pudo cargar el historial de partidas.');
    }
    const payload = (await res.json()) as { matches?: RecentMatchSummary[] };
    return Array.isArray(payload.matches) ? payload.matches : [];
  }

  async fetchMatchReplay(matchId: string): Promise<MatchReplayData> {
    const res = await fetch(`${getServerUrl()}/api/matches/${encodeURIComponent(matchId)}/replay`);
    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { message?: string };
      throw new Error(errBody.message || 'No se pudo cargar el replay de la partida.');
    }
    return (await res.json()) as MatchReplayData;
  }

  leaveRoom(): void {
    this.clearTimers();
    if (this.socket?.connected) {
      this.socket.emit('room:leave');
      this.socket.disconnect();
    }
    clearStoredSession();
    this.emit({
      mode: 'idle',
      connected: false,
      connecting: false,
      matchmaking: null,
      state: null,
      playerId: null,
      roomCode: null,
      hostPlayerId: null,
      error: null,
      lastEvents: [],
      emotes: [],
      remainingMs: null,
    });
  }

  clearError(): void {
    if (this.snapshot.error) {
      this.emit({ error: null });
    }
  }

  destroy(): void {
    this.clearTimers();
    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.disconnect();
      this.socket = null;
    }
    this.listeners.clear();
  }
}

export const gameClient = new GameClient();
