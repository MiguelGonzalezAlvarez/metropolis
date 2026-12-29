import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer, type Server as HttpServer } from 'node:http';
import cors, { type CorsOptions } from 'cors';
import express, { type Express } from 'express';
import { Server as SocketIOServer } from 'socket.io';
import type {
  SocketClientEvents,
  SocketServerEvents,
} from '@metropolis/shared';
import { createCorsOriginPolicy, type ServerConfig } from './config.js';
import { RoomManager } from './rooms/roomManager.js';
import { createGameStore, type GameStore } from './store/gameStore.js';
import { createHistoryRepository, type HistoryRepository } from './store/historyRepo.js';
import type { RngFn } from '@metropolis/engine';

interface SocketSessionData {
  roomCode?: string;
  playerId?: string;
}

export interface MetropolisServerInstance {
  app: Express;
  httpServer: HttpServer;
  io: SocketIOServer<SocketClientEvents, SocketServerEvents, Record<string, never>, SocketSessionData>;
  store: GameStore;
  history: HistoryRepository;
  roomManager: RoomManager;
  close: () => Promise<void>;
}

export interface CreateServerOptions {
  store?: GameStore;
  history?: HistoryRepository;
  rng?: RngFn;
}

export function createMetropolisServer(
  config: ServerConfig,
  options: CreateServerOptions = {},
): MetropolisServerInstance {
  const store = options.store ?? createGameStore(config.redisUrl);
  const history = options.history ?? createHistoryRepository(config.databaseUrl);
  const roomManager = new RoomManager({
    store,
    history,
    reconnectGraceMs: config.reconnectGraceMs,
    botStepDelayMs: config.botStepDelayMs,
    timerTickMs: config.timerTickMs,
    actionRateLimitWindowMs: config.actionRateLimitWindowMs,
    actionRateLimitMax: config.actionRateLimitMax,
    rng: options.rng,
  });

  const corsPolicy = createCorsOriginPolicy(config.corsOrigin, config.nodeEnv);
  const corsOptions: CorsOptions = corsPolicy.isWildcard
    ? {
        origin: '*',
        credentials: true,
      }
    : {
        origin: (requestOrigin, callback) => {
          if (!requestOrigin || !corsPolicy.isAllowed(requestOrigin)) {
            callback(null, false);
            return;
          }
          callback(null, true);
        },
        credentials: true,
      };

  const app = express();
  app.use(cors(corsOptions));
  app.use(express.json());

  app.get('/health', async (_req, res) => {
    try {
      const activeRooms = await roomManager.getActiveRoomCount();
      res.json({
        status: 'ok',
        service: 'metropolis-server',
        store: store.kind,
        db: history.kind,
        activeRooms,
      });
    } catch (err) {
      res.status(503).json({
        status: 'error',
        service: 'metropolis-server',
        message: err instanceof Error ? err.message : 'Service unavailable',
      });
    }
  });

  app.post('/api/auth/guest', async (req, res) => {
    const rawName = typeof req.body?.displayName === 'string' ? req.body.displayName : '';
    const userId = `usr_${randomUUID().slice(0, 12)}`;
    const displayName = rawName.trim().slice(0, 24) || `Invitado ${userId.slice(-4).toUpperCase()}`;
    const token = randomBytes(24).toString('hex');
    const tokenHash = createHash('sha256').update(token).digest('hex');

    try {
      await history.upsertGuestUser({
        userId,
        displayName,
        provider: 'guest',
        tokenHash,
      });
    } catch {
      // Guest session remains usable even if persistence is temporarily unavailable
    }

    res.status(201).json({
      userId,
      displayName,
      token,
      provider: 'guest' as const,
    });
  });

  app.get('/api/rooms/:code', async (req, res) => {
    const code = String(req.params.code ?? '').trim().toUpperCase();
    if (!code) {
      res.status(400).json({ error: 'ROOM_CODE_REQUIRED', message: 'Código de sala requerido.' });
      return;
    }
    const summary = await roomManager.getRoomSummary(code);
    if (!summary) {
      res.status(404).json({ error: 'ROOM_NOT_FOUND', message: `No existe la sala ${code}.` });
      return;
    }
    res.json(summary);
  });

  app.get('/api/matches/recent', async (req, res) => {
    const rawLimit = Number.parseInt(String(req.query.limit ?? '20'), 10);
    const limit = Number.isFinite(rawLimit) ? rawLimit : 20;
    try {
      const matches = await history.getRecentMatches(limit);
      res.json({ matches });
    } catch (err) {
      res.status(500).json({
        error: 'HISTORY_ERROR',
        message: err instanceof Error ? err.message : 'No se pudo obtener el historial.',
      });
    }
  });

  const httpServer = createServer(app);
  const io = new SocketIOServer<
    SocketClientEvents,
    SocketServerEvents,
    Record<string, never>,
    SocketSessionData
  >(httpServer, {
    cors: corsOptions,
    allowRequest: (req, callback) => {
      if (corsPolicy.isWildcard) {
        callback(null, true);
        return;
      }
      const requestOrigin = req.headers.origin;
      if (!requestOrigin) {
        callback(null, true);
        return;
      }
      if (corsPolicy.isAllowed(requestOrigin)) {
        callback(null, true);
        return;
      }
      callback('CORS origin not allowed', false);
    },
  });

  roomManager.attachIO(io);

  io.on('connection', (socket) => {
    socket.on('room:create', async (payload, ack) => {
      try {
        const result = await roomManager.createRoom(payload);
        if (!result.ok) {
          ack?.(result);
          return;
        }
        socket.data.roomCode = result.data.roomCode;
        socket.data.playerId = result.data.playerId;
        await socket.join(result.data.roomCode);
        ack?.({ ok: true, data: result.data });
      } catch (err) {
        ack?.({
          ok: false,
          error: 'INVALID_ACTION',
          message: err instanceof Error ? err.message : 'Error al crear la sala.',
        });
      }
    });

    socket.on('room:join', async (payload, ack) => {
      try {
        const result = await roomManager.joinRoom(payload);
        if (!result.ok) {
          ack?.(result);
          return;
        }
        socket.data.roomCode = result.data.roomCode;
        socket.data.playerId = result.data.playerId;
        await socket.join(result.data.roomCode);
        ack?.({ ok: true, data: result.data });
      } catch (err) {
        ack?.({
          ok: false,
          error: 'INVALID_ACTION',
          message: err instanceof Error ? err.message : 'Error al unirse a la sala.',
        });
      }
    });

    socket.on('room:leave', async (ack) => {
      const { roomCode, playerId } = socket.data;
      if (!roomCode || !playerId) {
        ack?.({ ok: true, data: { left: true } });
        return;
      }
      await socket.leave(roomCode);
      socket.data.roomCode = undefined;
      socket.data.playerId = undefined;
      const result = await roomManager.leaveRoom(roomCode, playerId);
      ack?.(result);
    });

    socket.on('room:add_bot', async (payload, ack) => {
      const { roomCode, playerId } = socket.data;
      if (!roomCode || !playerId) {
        ack?.({ ok: false, error: 'UNAUTHORIZED', message: 'No estás en ninguna sala.' });
        return;
      }
      const result = await roomManager.addBot(roomCode, playerId, payload?.name);
      ack?.(result);
    });

    socket.on('room:kick', async (payload, ack) => {
      const { roomCode, playerId } = socket.data;
      if (!roomCode || !playerId) {
        ack?.({ ok: false, error: 'UNAUTHORIZED', message: 'No estás en ninguna sala.' });
        return;
      }
      const result = await roomManager.kickPlayer(roomCode, playerId, payload.playerId);
      ack?.(result);
    });

    socket.on('room:start', async (ack) => {
      const { roomCode, playerId } = socket.data;
      if (!roomCode || !playerId) {
        ack?.({ ok: false, error: 'UNAUTHORIZED', message: 'No estás en ninguna sala.' });
        return;
      }
      const result = await roomManager.startGame(roomCode, playerId);
      ack?.(result);
    });

    socket.on('game:action', async (action, ack) => {
      const { roomCode, playerId } = socket.data;
      if (!roomCode || !playerId) {
        ack?.({ ok: false, error: 'UNAUTHORIZED', message: 'No estás en ninguna sala.' });
        return;
      }
      const result = await roomManager.executeAction(socket.id, roomCode, playerId, action);
      if (!result.ok) {
        if (result.error !== 'ROOM_NOT_FOUND' && result.error !== 'ROOM_FULL' && result.error !== 'UNAUTHORIZED') {
          socket.emit('game:error', { error: result.error, message: result.message });
        }
        ack?.(result);
        return;
      }
      ack?.(result);
    });

    socket.on('game:reconnect', async (payload, ack) => {
      const result = await roomManager.reconnectPlayer(payload);
      if (!result.ok) {
        ack?.(result);
        return;
      }
      socket.data.roomCode = payload.roomCode.trim().toUpperCase();
      socket.data.playerId = payload.playerId;
      await socket.join(socket.data.roomCode);
      ack?.({ ok: true, data: result.data });
    });

    socket.on('game:emote', async (payload) => {
      const { roomCode, playerId } = socket.data;
      if (!roomCode || !playerId || !payload?.emote) return;
      await roomManager.sendEmote(roomCode, playerId, payload.emote);
    });

    socket.on('disconnect', () => {
      roomManager.clearSocketRateLimit(socket.id);
      const { roomCode, playerId } = socket.data;
      if (roomCode && playerId) {
        void roomManager.handleDisconnect(roomCode, playerId);
      }
    });
  });

  const close = async (): Promise<void> => {
    roomManager.close();
    await new Promise<void>((resolve) => {
      io.close(() => resolve());
    });
    if (httpServer.listening) {
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
      });
    }
    await Promise.allSettled([store.close(), history.close()]);
  };

  return { app, httpServer, io, store, history, roomManager, close };
}
