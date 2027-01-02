import type { AddressInfo } from 'node:net';
import { io as createClient, type Socket } from 'socket.io-client';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ASYNC_ROOM_TTL_SECONDS,
  ASYNC_TURN_TIMEOUT_MS,
  type GameState,
  type LeaderboardEntry,
  type MatchReplayData,
  type MatchmakingMatchFound,
  type MatchmakingQueueStatus,
  type RecentMatchSummary,
  type SocketAck,
  type SocketClientEvents,
  type SocketServerEvents,
} from '@metropolis/shared';
import { createGameState, type RngFn } from '@metropolis/engine';
import {
  createMetropolisServer,
  type MetropolisServerInstance,
} from '../src/app.js';
import {
  createCorsOriginPolicy,
  loadConfig,
  parseCorsOrigin,
} from '../src/config.js';
import {
  createTurnNotificationHook,
  type TurnNotificationHook,
  type TurnNotificationPayload,
} from '../src/notifications/turnNotifier.js';
import { MatchmakingQueue } from '../src/rooms/matchmaking.js';
import { safeTokenCompare } from '../src/rooms/roomManager.js';
import {
  InMemoryGameStore,
  RedisGameStore,
  ROOM_TTL_SECONDS,
  type GameStore,
  type RoomSessionMeta,
} from '../src/store/gameStore.js';

type ClientSocket = Socket<SocketServerEvents, SocketClientEvents>;

function emitWithAck<T>(
  socket: ClientSocket,
  event: keyof SocketClientEvents,
  ...args: unknown[]
): Promise<SocketAck<T>> {
  return new Promise((resolve) => {
    (socket as any).emit(event, ...args, (res: SocketAck<T>) => {
      resolve(res);
    });
  });
}

function waitForEvent<T>(
  socket: ClientSocket,
  event: keyof SocketServerEvents,
  predicate?: (payload: T) => boolean,
  timeoutMs = 3000,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler as any);
      reject(new Error(`Timed out waiting for event "${String(event)}"`));
    }, timeoutMs);

    const handler = (payload: T) => {
      if (!predicate || predicate(payload)) {
        clearTimeout(timer);
        socket.off(event, handler as any);
        resolve(payload);
      }
    };

    socket.on(event, handler as any);
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('@metropolis/server integration', () => {
  const activeServers: MetropolisServerInstance[] = [];
  const activeClients: ClientSocket[] = [];

  async function bootServer(overrides?: {
    reconnectGraceMs?: number;
    botStepDelayMs?: number;
    timerTickMs?: number;
    store?: GameStore;
    corsOrigin?: string | string[];
    nodeEnv?: string;
    rng?: RngFn;
    turnNotifier?: TurnNotificationHook;
  }): Promise<{ server: MetropolisServerInstance; baseUrl: string }> {
    const server = createMetropolisServer(
      {
        port: 0,
        nodeEnv: overrides?.nodeEnv,
        corsOrigin: overrides?.corsOrigin ?? '*',
        reconnectGraceMs: overrides?.reconnectGraceMs ?? 120_000,
        botStepDelayMs: overrides?.botStepDelayMs ?? 1500,
        timerTickMs: overrides?.timerTickMs ?? 5000,
        actionRateLimitWindowMs: 1000,
        actionRateLimitMax: 20,
      },
      {
        // Deterministic dice: 1 + 2 = 3 (or 0 => 1)
        rng: overrides?.rng ?? (() => 0.1),
        store: overrides?.store,
        turnNotifier: overrides?.turnNotifier,
      },
    );

    await new Promise<void>((resolve) => {
      server.httpServer.listen(0, '127.0.0.1', () => resolve());
    });

    const address = server.httpServer.address() as AddressInfo;
    activeServers.push(server);
    return {
      server,
      baseUrl: `http://127.0.0.1:${address.port}`,
    };
  }

  async function connectClient(baseUrl: string): Promise<ClientSocket> {
    const client: ClientSocket = createClient(baseUrl, {
      transports: ['websocket'],
      forceNew: true,
    });
    activeClients.push(client);
    await new Promise<void>((resolve, reject) => {
      client.once('connect', () => resolve());
      client.once('connect_error', reject);
    });
    return client;
  }

  afterEach(async () => {
    for (const c of activeClients.splice(0)) {
      if (c.connected) c.disconnect();
    }
    for (const s of activeServers.splice(0)) {
      await s.close();
    }
  });

  it('serves /health, guest auth, room summary, and recent matches', async () => {
    const { baseUrl } = await bootServer();

    const healthRes = await fetch(`${baseUrl}/health`);
    expect(healthRes.status).toBe(200);
    const health = await healthRes.json();
    expect(health).toEqual({
      status: 'ok',
      service: 'metropolis-server',
      store: 'memory',
      db: 'memory',
      activeRooms: 0,
    });

    const authRes = await fetch(`${baseUrl}/api/auth/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: 'Elena' }),
    });
    expect(authRes.status).toBe(201);
    const guest = await authRes.json();
    expect(guest.displayName).toBe('Elena');
    expect(guest.provider).toBe('guest');
    expect(typeof guest.userId).toBe('string');
    expect(typeof guest.token).toBe('string');

    const missingRoomRes = await fetch(`${baseUrl}/api/rooms/XXXXXX`);
    expect(missingRoomRes.status).toBe(404);

    const matchesRes = await fetch(`${baseUrl}/api/matches/recent`);
    expect(matchesRes.status).toBe(200);
    const matchesPayload = await matchesRes.json();
    expect(Array.isArray(matchesPayload.matches)).toBe(true);
  });

  it('creates a room, joins by code, adds a bot, and starts the game', async () => {
    const { baseUrl } = await bootServer();
    const host = await connectClient(baseUrl);
    const guest = await connectClient(baseUrl);

    const createAck = await emitWithAck<{
      roomId: string;
      roomCode: string;
      playerId: string;
      sessionToken: string;
      state: GameState;
    }>(host, 'room:create', { playerName: 'Host', config: { fastMode: true } });

    expect(createAck.ok).toBe(true);
    if (!createAck.ok) return;
    expect(createAck.data.roomCode).toMatch(/^[A-Z0-9]{6}$/);
    expect(createAck.data.state.config.fastMode).toBe(true);

    const roomSummaryRes = await fetch(`${baseUrl}/api/rooms/${createAck.data.roomCode}`);
    expect(roomSummaryRes.status).toBe(200);
    const roomSummary = await roomSummaryRes.json();
    expect(roomSummary.roomCode).toBe(createAck.data.roomCode);
    expect(roomSummary.playerCount).toBe(1);

    const joinAck = await emitWithAck<{
      roomId: string;
      roomCode: string;
      playerId: string;
      sessionToken: string;
      state: GameState;
    }>(guest, 'room:join', {
      roomCode: createAck.data.roomCode,
      playerName: 'Guest',
    });
    expect(joinAck.ok).toBe(true);

    const botAck = await emitWithAck<{ botId: string; state: GameState }>(
      host,
      'room:add_bot',
      { name: 'Civic Bot' },
    );
    expect(botAck.ok).toBe(true);
    if (!botAck.ok) return;
    expect(botAck.data.state.playerOrder).toHaveLength(3);

    const startAck = await emitWithAck<{ state: GameState }>(host, 'room:start');
    expect(startAck.ok).toBe(true);
    if (!startAck.ok) return;
    expect(startAck.data.state.phase).toBe('awaiting_roll');
  });

  it('DoD 1 (anti-cheat): rejects BUY_PROPERTY with insufficient funds without altering state', async () => {
    const { server, baseUrl } = await bootServer();
    const host = await connectClient(baseUrl);
    const guest = await connectClient(baseUrl);

    const createAck = await emitWithAck<{
      roomCode: string;
      playerId: string;
      sessionToken: string;
      state: GameState;
    }>(host, 'room:create', { playerName: 'Alice' });
    expect(createAck.ok).toBe(true);
    if (!createAck.ok) return;

    await emitWithAck(guest, 'room:join', {
      roomCode: createAck.data.roomCode,
      playerName: 'Bob',
    });
    await emitWithAck(host, 'room:start');

    // Place Alice on tile 1 (Barrio del Río, price 60) with insufficient balance (20)
    const state = await server.store.get(createAck.data.roomCode);
    expect(state).not.toBeNull();
    if (!state) return;

    state.phase = 'awaiting_purchase';
    state.pendingTileIndex = 1;
    state.players[createAck.data.playerId]!.position = 1;
    state.players[createAck.data.playerId]!.balance = 20;
    await server.store.set(createAck.data.roomCode, state);

    const buyAck = await emitWithAck<{ state: GameState }>(host, 'game:action', {
      type: 'BUY_PROPERTY',
    });

    expect(buyAck.ok).toBe(false);
    if (!buyAck.ok) {
      expect(buyAck.error).toBe('INSUFFICIENT_FUNDS');
    }

    const afterState = await server.store.get(createAck.data.roomCode);
    expect(afterState?.players[createAck.data.playerId]?.balance).toBe(20);
    expect(afterState?.properties[1]?.ownerId).toBeNull();
    expect(afterState?.phase).toBe('awaiting_purchase');
  });

  it('DoD 2 (auction): declining a property triggers auction phase and broadcasts to room', async () => {
    const { server, baseUrl } = await bootServer();
    const host = await connectClient(baseUrl);
    const guest = await connectClient(baseUrl);

    const createAck = await emitWithAck<{
      roomCode: string;
      playerId: string;
      state: GameState;
    }>(host, 'room:create', { playerName: 'Alice' });
    if (!createAck.ok) throw new Error('room:create failed');

    await emitWithAck(guest, 'room:join', {
      roomCode: createAck.data.roomCode,
      playerName: 'Bob',
    });
    await emitWithAck(host, 'room:start');

    const state = await server.store.get(createAck.data.roomCode);
    if (!state) throw new Error('missing state');

    state.phase = 'awaiting_purchase';
    state.pendingTileIndex = 1;
    state.players[createAck.data.playerId]!.position = 1;
    await server.store.set(createAck.data.roomCode, state);

    const auctionBroadcast = waitForEvent<{ state: GameState }>(
      guest,
      'game:state',
      (payload) => payload.state.phase === 'auction',
    );

    const declineAck = await emitWithAck<{ state: GameState }>(host, 'game:action', {
      type: 'DECLINE_PROPERTY',
    });

    expect(declineAck.ok).toBe(true);
    const broadcast = await auctionBroadcast;
    expect(broadcast.state.phase).toBe('auction');
    expect(broadcast.state.auction?.tileIndex).toBe(1);
  });

  it('DoD 3 (reconnect): restores exact state within grace window and triggers bot takeover after expiry', async () => {
    const { server, baseUrl } = await bootServer({
      reconnectGraceMs: 120,
      botStepDelayMs: 5000,
    });
    const host = await connectClient(baseUrl);
    const guest = await connectClient(baseUrl);

    const createAck = await emitWithAck<{
      roomCode: string;
      playerId: string;
      sessionToken: string;
      state: GameState;
    }>(host, 'room:create', { playerName: 'Alice' });
    if (!createAck.ok) throw new Error('room:create failed');

    const { roomCode, playerId, sessionToken } = createAck.data;
    await emitWithAck(guest, 'room:join', { roomCode, playerName: 'Bob' });
    await emitWithAck(host, 'room:start');

    // Mutate a known balance & position to confirm verbatim restoration
    const preDisconnect = await server.store.get(roomCode);
    if (!preDisconnect) throw new Error('missing state');
    preDisconnect.players[playerId]!.balance = 1337;
    preDisconnect.players[playerId]!.position = 4;
    await server.store.set(roomCode, preDisconnect);

    // 1. Disconnect and reconnect BEFORE grace window expires
    host.disconnect();
    await delay(25);

    const reconnected = await connectClient(baseUrl);
    const recAck = await emitWithAck<{ state: GameState }>(
      reconnected,
      'game:reconnect',
      { roomCode, playerId, sessionToken },
    );

    expect(recAck.ok).toBe(true);
    if (!recAck.ok) return;
    expect(recAck.data.state.players[playerId]?.balance).toBe(1337);
    expect(recAck.data.state.players[playerId]?.position).toBe(4);
    expect(recAck.data.state.players[playerId]?.isConnected).toBe(true);
    expect(recAck.data.state.players[playerId]?.isBot).toBe(false);

    // 2. Attempt unauthorized reconnect with mismatched length token
    const wrongLenAck = await emitWithAck<{ state: GameState }>(
      reconnected,
      'game:reconnect',
      { roomCode, playerId, sessionToken: 'wrong-len' },
    );
    expect(wrongLenAck.ok).toBe(false);
    if (!wrongLenAck.ok) {
      expect(wrongLenAck.error).toBe('UNAUTHORIZED');
    }

    // 3. Attempt unauthorized reconnect with mismatched token of identical length
    const wrongTokenAck = await emitWithAck<{ state: GameState }>(
      reconnected,
      'game:reconnect',
      { roomCode, playerId, sessionToken: 'f'.repeat(sessionToken.length) },
    );
    expect(wrongTokenAck.ok).toBe(false);
    if (!wrongTokenAck.ok) {
      expect(wrongTokenAck.error).toBe('UNAUTHORIZED');
    }

    // 4. Disconnect again and let the short grace window expire -> bot takeover
    reconnected.disconnect();
    await delay(220);

    const afterExpiry = await server.store.get(roomCode);
    expect(afterExpiry?.players[playerId]?.isConnected).toBe(false);
    expect(afterExpiry?.players[playerId]?.isBot).toBe(true);
  });

  it('safely compares session tokens with constant-time equality', () => {
    const valid = 'a1b2c3d4e5f67890abcdef1234567890';
    expect(safeTokenCompare(valid, valid)).toBe(true);
    expect(safeTokenCompare(valid, 'a1b2c3d4e5f67890abcdef1234567891')).toBe(false);
    expect(safeTokenCompare(valid, 'short')).toBe(false);
    expect(safeTokenCompare(valid, valid + 'x')).toBe(false);
    expect(safeTokenCompare('', '')).toBe(true);
    expect(safeTokenCompare('', 'a')).toBe(false);
    expect(safeTokenCompare(undefined, valid)).toBe(false);
    expect(safeTokenCompare(valid, null as any)).toBe(false);
    expect(safeTokenCompare(null as any, null as any)).toBe(false);
  });

  it('persists, isolates, and deletes RoomSessionMeta in InMemoryGameStore', async () => {
    const store = new InMemoryGameStore();
    const state = createGameState({
      roomId: 'room_meta_1',
      roomCode: 'META01',
      players: [{ id: 'p1', name: 'Alice', isBot: false, isConnected: true }],
      startInLobby: true,
    });
    const meta: RoomSessionMeta = {
      hostPlayerId: 'p1',
      sessionTokens: { p1: 'tok_alice_123' },
      recordedMatch: false,
    };

    await store.set('meta01', state);
    await store.setMeta('meta01', meta);

    const loaded = await store.getMeta('META01');
    expect(loaded).toEqual(meta);

    // Mutating returned object must not mutate stored copy
    loaded!.sessionTokens.p1 = 'tampered';
    const reloaded = await store.getMeta('META01');
    expect(reloaded?.sessionTokens.p1).toBe('tok_alice_123');
    expect(await store.listRoomCodes()).toEqual(['META01']);

    await store.delete('META01');
    expect(await store.get('META01')).toBeNull();
    expect(await store.getMeta('META01')).toBeNull();
    await store.close();
  });

  it('persists RoomSessionMeta in RedisGameStore with matching 24h TTL and key isolation', async () => {
    const entries = new Map<string, { value: string; ttl: number }>();
    const expiredCalls: Array<{ key: string; ttl: number }> = [];
    const deletedCalls: string[][] = [];

    const mockRedis = {
      async get(key: string): Promise<string | null> {
        return entries.get(key)?.value ?? null;
      },
      async set(key: string, value: string, _mode: 'EX', ttl: number): Promise<'OK'> {
        entries.set(key, { value, ttl });
        return 'OK';
      },
      async expire(key: string, ttl: number): Promise<number> {
        expiredCalls.push({ key, ttl });
        const entry = entries.get(key);
        if (!entry) return 0;
        entry.ttl = ttl;
        return 1;
      },
      async del(...keys: string[]): Promise<number> {
        deletedCalls.push(keys);
        let removed = 0;
        for (const k of keys) {
          if (entries.delete(k)) removed += 1;
        }
        return removed;
      },
      async scan(
        _cursor: string,
        _matchToken: 'MATCH',
        pattern: string,
      ): Promise<[string, string[]]> {
        const prefix = pattern.endsWith('*') ? pattern.slice(0, -1) : pattern;
        const keys = Array.from(entries.keys()).filter((k) => k.startsWith(prefix));
        return ['0', keys];
      },
      async quit(): Promise<'OK'> {
        return 'OK';
      },
    };

    const store = new RedisGameStore(
      'redis://127.0.0.1:6379',
      mockRedis as unknown as ConstructorParameters<typeof RedisGameStore>[1],
    );

    const state = createGameState({
      roomId: 'room_redis_1',
      roomCode: 'RDS001',
      players: [{ id: 'p1', name: 'Alice', isBot: false, isConnected: true }],
      startInLobby: true,
    });
    const meta: RoomSessionMeta = {
      hostPlayerId: 'p1',
      sessionTokens: { p1: 'tok_redis_abc' },
      recordedMatch: false,
    };

    await store.setMeta('rds001', meta);
    await store.set('rds001', state);

    expect(entries.get('metropolis:room_meta:RDS001')?.ttl).toBe(ROOM_TTL_SECONDS);
    expect(entries.get('metropolis:room:RDS001')?.ttl).toBe(ROOM_TTL_SECONDS);
    expect(expiredCalls).toContainEqual({
      key: 'metropolis:room_meta:RDS001',
      ttl: ROOM_TTL_SECONDS,
    });

    expect(await store.listRoomCodes()).toEqual(['RDS001']);
    expect(await store.getMeta('RDS001')).toEqual(meta);

    // Optional playerKeys round-trips and sanitizes dangerous keys
    await store.setMeta('rds002', {
      hostPlayerId: 'p1',
      sessionTokens: { p1: 'tok_redis_abc' },
      playerKeys: { p1: 'usr_p1', bad: '__proto__' },
      recordedMatch: false,
    });
    expect(await store.getMeta('RDS002')).toEqual({
      hostPlayerId: 'p1',
      sessionTokens: { p1: 'tok_redis_abc' },
      playerKeys: { p1: 'usr_p1' },
      recordedMatch: false,
    });

    // Corrupted metadata JSON degrades safely to null
    entries.set('metropolis:room_meta:BAD001', { value: '{broken', ttl: ROOM_TTL_SECONDS });
    expect(await store.getMeta('BAD001')).toBeNull();

    await store.delete('RDS001');
    expect(deletedCalls).toContainEqual([
      'metropolis:room:RDS001',
      'metropolis:room_meta:RDS001',
    ]);
    expect(await store.getMeta('RDS001')).toBeNull();
    await store.close();
  });

  it('restores reconnect tokens and host ownership across server restart', async () => {
    const persistentBacking = new InMemoryGameStore();
    const sharedStore: GameStore = {
      kind: persistentBacking.kind,
      get: (roomCode) => persistentBacking.get(roomCode),
      set: (roomCode, state, ttl) => persistentBacking.set(roomCode, state, ttl),
      getMeta: (roomCode) => persistentBacking.getMeta(roomCode),
      setMeta: (roomCode, meta, ttl) => persistentBacking.setMeta(roomCode, meta, ttl),
      delete: (roomCode) => persistentBacking.delete(roomCode),
      listRoomCodes: () => persistentBacking.listRoomCodes(),
      close: async () => {},
    };

    // --- Instance 1: Create room, join, start game, then simulate restart ---
    const { baseUrl: url1 } = await bootServer({ store: sharedStore });
    const alice1 = await connectClient(url1);
    const bob1 = await connectClient(url1);

    const createAck = await emitWithAck<{
      roomCode: string;
      playerId: string;
      sessionToken: string;
      state: GameState;
    }>(alice1, 'room:create', { playerName: 'Alice' });
    if (!createAck.ok) throw new Error('room:create failed');

    const { roomCode, playerId: aliceId, sessionToken: aliceToken } = createAck.data;

    const joinAck = await emitWithAck<{
      playerId: string;
      sessionToken: string;
      state: GameState;
    }>(bob1, 'room:join', { roomCode, playerName: 'Bob' });
    if (!joinAck.ok) throw new Error('room:join failed');
    const { playerId: bobId, sessionToken: bobToken } = joinAck.data;

    const startAck = await emitWithAck<{ state: GameState }>(alice1, 'room:start');
    expect(startAck.ok).toBe(true);

    alice1.disconnect();
    bob1.disconnect();
    await activeServers.pop()?.close();

    // --- Instance 2: Fresh RoomManager cache reading from same GameStore ---
    const { baseUrl: url2 } = await bootServer({ store: sharedStore });

    const summaryRes = await fetch(`${url2}/api/rooms/${roomCode}`);
    expect(summaryRes.status).toBe(200);
    const summary = await summaryRes.json();
    expect(summary.hostPlayerId).toBe(aliceId);

    const alice2 = await connectClient(url2);
    const badReconnect = await emitWithAck<{ state: GameState }>(alice2, 'game:reconnect', {
      roomCode,
      playerId: aliceId,
      sessionToken: 'invalid-token',
    });
    expect(badReconnect.ok).toBe(false);
    if (!badReconnect.ok) {
      expect(badReconnect.error).toBe('UNAUTHORIZED');
    }

    const goodReconnect = await emitWithAck<{ state: GameState }>(alice2, 'game:reconnect', {
      roomCode,
      playerId: aliceId,
      sessionToken: aliceToken,
    });
    expect(goodReconnect.ok).toBe(true);
    if (goodReconnect.ok) {
      expect(goodReconnect.data.state.players[aliceId]?.isConnected).toBe(true);
    }

    // Seamless reconnect via room:join with existing sessionToken also works after restart
    const bob2 = await connectClient(url2);
    const bobRejoin = await emitWithAck<{
      playerId: string;
      sessionToken: string;
      state: GameState;
    }>(bob2, 'room:join', {
      roomCode,
      playerName: 'Bob',
      sessionToken: bobToken,
    });
    expect(bobRejoin.ok).toBe(true);
    if (bobRejoin.ok) {
      expect(bobRejoin.data.playerId).toBe(bobId);
      expect(bobRejoin.data.state.players[bobId]?.isConnected).toBe(true);
    }

    // Also verify lobby host transfer survives server restart
    const lobbyHost1 = await connectClient(url2);
    const lobbyGuest1 = await connectClient(url2);
    const lobbyCreate = await emitWithAck<{
      roomCode: string;
      playerId: string;
    }>(lobbyHost1, 'room:create', { playerName: 'Host1' });
    if (!lobbyCreate.ok) throw new Error('lobby create failed');
    const lobbyCode = lobbyCreate.data.roomCode;

    const lobbyJoin = await emitWithAck<{
      playerId: string;
      sessionToken: string;
    }>(lobbyGuest1, 'room:join', { roomCode: lobbyCode, playerName: 'GuestPromoted' });
    if (!lobbyJoin.ok) throw new Error('lobby join failed');
    const promotedHostId = lobbyJoin.data.playerId;
    const promotedToken = lobbyJoin.data.sessionToken;

    await emitWithAck(lobbyHost1, 'room:leave');
    lobbyHost1.disconnect();
    lobbyGuest1.disconnect();
    alice2.disconnect();
    bob2.disconnect();
    await activeServers.pop()?.close();

    // --- Instance 3: Promoted host reconnects and exercises host-only action ---
    const { baseUrl: url3 } = await bootServer({ store: sharedStore });
    const lobbyGuest2 = await connectClient(url3);
    const rejoinPromoted = await emitWithAck<{ playerId: string }>(lobbyGuest2, 'room:join', {
      roomCode: lobbyCode,
      playerName: 'GuestPromoted',
      sessionToken: promotedToken,
    });
    expect(rejoinPromoted.ok).toBe(true);
    if (rejoinPromoted.ok) {
      expect(rejoinPromoted.data.playerId).toBe(promotedHostId);
    }

    const addBotAck = await emitWithAck<{ botId: string; state: GameState }>(
      lobbyGuest2,
      'room:add_bot',
      { name: 'PostRestart Bot' },
    );
    expect(addBotAck.ok).toBe(true);

    await persistentBacking.close();
  });

  it('clears room-scoped disconnectTimers when transitioning to game_over without affecting other rooms', async () => {
    const { server, baseUrl } = await bootServer({
      reconnectGraceMs: 120,
      botStepDelayMs: 5000,
    });

    // Room A: 2 players (Alice, Bob)
    const aliceA = await connectClient(baseUrl);
    const bobA = await connectClient(baseUrl);
    const createA = await emitWithAck<{
      roomCode: string;
      playerId: string;
    }>(aliceA, 'room:create', { playerName: 'AliceA' });
    if (!createA.ok) throw new Error('Room A create failed');
    const roomCodeA = createA.data.roomCode;

    const joinA = await emitWithAck<{ playerId: string }>(bobA, 'room:join', {
      roomCode: roomCodeA,
      playerName: 'BobA',
    });
    if (!joinA.ok) throw new Error('Room A join failed');
    const bobAId = joinA.data.playerId;

    const startA = await emitWithAck<{ state: GameState }>(aliceA, 'room:start');
    expect(startA.ok).toBe(true);

    // Room B: 2 players (Carol, Dave) — must remain isolated when Room A finishes
    const carolB = await connectClient(baseUrl);
    const daveB = await connectClient(baseUrl);
    const createB = await emitWithAck<{
      roomCode: string;
      playerId: string;
    }>(carolB, 'room:create', { playerName: 'CarolB' });
    if (!createB.ok) throw new Error('Room B create failed');
    const roomCodeB = createB.data.roomCode;

    const joinB = await emitWithAck<{ playerId: string }>(daveB, 'room:join', {
      roomCode: roomCodeB,
      playerName: 'DaveB',
    });
    if (!joinB.ok) throw new Error('Room B join failed');
    const daveBId = joinB.data.playerId;

    const startB = await emitWithAck<{ state: GameState }>(carolB, 'room:start');
    expect(startB.ok).toBe(true);

    // Disconnect BobA (Room A) and DaveB (Room B) to arm disconnect timers in both rooms
    const bobDisconnectedRoomUpdate = waitForEvent<{ state: GameState }>(
      aliceA,
      'room:updated',
      (payload) => payload.state.players[bobAId]?.isConnected === false,
    );
    const daveDisconnectedRoomUpdate = waitForEvent<{ state: GameState }>(
      carolB,
      'room:updated',
      (payload) => payload.state.players[daveBId]?.isConnected === false,
    );

    bobA.disconnect();
    daveB.disconnect();
    await Promise.all([bobDisconnectedRoomUpdate, daveDisconnectedRoomUpdate]);

    expect(server.roomManager.getPendingTimerCounts(roomCodeA)).toEqual({
      disconnectTimers: 1,
      botTimers: 0,
    });
    expect(server.roomManager.getPendingTimerCounts(roomCodeB)).toEqual({
      disconnectTimers: 1,
      botTimers: 0,
    });

    // AliceA declares voluntary bankruptcy -> Room A transitions immediately to game_over
    const bankruptAck = await emitWithAck<{ state: GameState }>(aliceA, 'game:action', {
      type: 'DECLARE_BANKRUPTCY',
    });
    expect(bankruptAck.ok).toBe(true);
    if (bankruptAck.ok) {
      expect(bankruptAck.data.state.phase).toBe('game_over');
      expect(bankruptAck.data.state.winnerId).toBe(bobAId);
    }

    // Room A timers must be cleared immediately, while Room B stays armed
    expect(server.roomManager.getPendingTimerCounts(roomCodeA)).toEqual({
      disconnectTimers: 0,
      botTimers: 0,
    });
    expect(server.roomManager.getPendingTimerCounts(roomCodeB)).toEqual({
      disconnectTimers: 1,
      botTimers: 0,
    });

    // Wait past reconnectGraceMs: BobA must NOT be handed over to a bot; DaveB SHOULD be
    await delay(220);

    const finalStateA = await server.store.get(roomCodeA);
    expect(finalStateA?.phase).toBe('game_over');
    expect(finalStateA?.players[bobAId]?.isBot).toBe(false);
    expect(
      finalStateA?.events.some((ev) => ev.type === 'timeout_enforced' && ev.playerId === bobAId),
    ).toBe(false);

    const finalStateB = await server.store.get(roomCodeB);
    expect(finalStateB?.phase).toBe('awaiting_roll');
    expect(finalStateB?.players[daveBId]?.isBot).toBe(true);
    expect(server.roomManager.getPendingTimerCounts(roomCodeB).disconnectTimers).toBe(0);
  });

  it('parses CORS_ORIGIN into an explicit allowlist in production while preserving dev defaults', () => {
    expect(
      parseCorsOrigin(
        'https://play.metropolis.app/, https://admin.metropolis.app , https://play.metropolis.app, *, capacitor://localhost/',
        'production',
      ),
    ).toEqual([
      'https://play.metropolis.app',
      'https://admin.metropolis.app',
      'capacitor://localhost',
    ]);

    expect(parseCorsOrigin(undefined, 'production')).toEqual([]);
    expect(parseCorsOrigin('', 'production')).toEqual([]);
    expect(parseCorsOrigin('*', 'production')).toEqual([]);

    expect(parseCorsOrigin(undefined, 'development')).toBe('*');
    expect(parseCorsOrigin('*', 'development')).toBe('*');
    expect(parseCorsOrigin('http://localhost:5173/, http://127.0.0.1:5173', 'development')).toEqual([
      'http://localhost:5173',
      'http://127.0.0.1:5173',
    ]);

    const prodConfig = loadConfig({
      NODE_ENV: 'production',
      CORS_ORIGIN: 'https://play.metropolis.app,https://admin.metropolis.app',
    });
    expect(prodConfig.nodeEnv).toBe('production');
    expect(prodConfig.corsOrigin).toEqual([
      'https://play.metropolis.app',
      'https://admin.metropolis.app',
    ]);

    const wildcardInProdPolicy = createCorsOriginPolicy('*', 'production');
    expect(wildcardInProdPolicy.isProduction).toBe(true);
    expect(wildcardInProdPolicy.isWildcard).toBe(false);
    expect(wildcardInProdPolicy.allowedOrigins).toEqual([]);
    expect(wildcardInProdPolicy.isAllowed('https://evil.example')).toBe(false);

    const capacitorPolicy = createCorsOriginPolicy(['capacitor://localhost'], 'production');
    expect(capacitorPolicy.isAllowed('capacitor://localhost')).toBe(true);
    expect(capacitorPolicy.isAllowed('https://evil.example')).toBe(false);
  });

  it('pins CORS_ORIGIN to explicit allowlist in production across HTTP and Socket.IO without reflecting arbitrary origins', async () => {
    const { baseUrl } = await bootServer({
      nodeEnv: 'production',
      corsOrigin: ['https://play.metropolis.app', 'https://admin.metropolis.app'],
    });

    // Allowed origin receives explicit ACAO + ACAC
    const allowedRes = await fetch(`${baseUrl}/health`, {
      headers: { Origin: 'https://play.metropolis.app' },
    });
    expect(allowedRes.status).toBe(200);
    expect(allowedRes.headers.get('access-control-allow-origin')).toBe(
      'https://play.metropolis.app',
    );
    expect(allowedRes.headers.get('access-control-allow-credentials')).toBe('true');

    // Allowed preflight OPTIONS request
    const allowedPreflight = await fetch(`${baseUrl}/api/auth/guest`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://admin.metropolis.app',
        'Access-Control-Request-Method': 'POST',
      },
    });
    expect(allowedPreflight.status).toBe(204);
    expect(allowedPreflight.headers.get('access-control-allow-origin')).toBe(
      'https://admin.metropolis.app',
    );
    expect(allowedPreflight.headers.get('access-control-allow-credentials')).toBe('true');

    // Rejected origin must NOT be reflected or receive ACAO
    const rejectedRes = await fetch(`${baseUrl}/health`, {
      headers: { Origin: 'https://evil.example' },
    });
    expect(rejectedRes.status).toBe(200);
    expect(rejectedRes.headers.get('access-control-allow-origin')).toBeNull();

    const rejectedPreflight = await fetch(`${baseUrl}/api/auth/guest`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://evil.example',
        'Access-Control-Request-Method': 'POST',
      },
    });
    expect(rejectedPreflight.headers.get('access-control-allow-origin')).toBeNull();

    // Non-browser / health request without Origin header still succeeds
    const noOriginRes = await fetch(`${baseUrl}/health`);
    expect(noOriginRes.status).toBe(200);
    expect(noOriginRes.headers.get('access-control-allow-origin')).toBeNull();

    // Socket.IO allows allowlisted origin
    const allowedSocket: ClientSocket = createClient(baseUrl, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      extraHeaders: { Origin: 'https://play.metropolis.app' },
    });
    activeClients.push(allowedSocket);
    await new Promise<void>((resolve, reject) => {
      allowedSocket.once('connect', () => resolve());
      allowedSocket.once('connect_error', reject);
    });
    expect(allowedSocket.connected).toBe(true);

    // Socket.IO rejects disallowed origin on both websocket and polling transports
    for (const transport of ['websocket', 'polling'] as const) {
      const rejectedSocket: ClientSocket = createClient(baseUrl, {
        transports: [transport],
        forceNew: true,
        reconnection: false,
        extraHeaders: { Origin: 'https://evil.example' },
      });
      activeClients.push(rejectedSocket);
      const err = await new Promise<Error>((resolve, reject) => {
        rejectedSocket.once('connect', () =>
          reject(new Error(`Expected ${transport} connection from disallowed origin to fail`)),
        );
        rejectedSocket.once('connect_error', (connectErr) => resolve(connectErr));
      });
      expect(err).toBeInstanceOf(Error);
      rejectedSocket.close();
    }
  });

  it('fails closed in production when corsOrigin is wildcard or empty', async () => {
    const { baseUrl } = await bootServer({
      nodeEnv: 'production',
      corsOrigin: '*',
    });

    const res = await fetch(`${baseUrl}/health`, {
      headers: { Origin: 'https://arbitrary.example' },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBeNull();

    const rejectedSocket: ClientSocket = createClient(baseUrl, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      extraHeaders: { Origin: 'https://arbitrary.example' },
    });
    activeClients.push(rejectedSocket);
    const err = await new Promise<Error>((resolve, reject) => {
      rejectedSocket.once('connect', () =>
        reject(new Error('Expected wildcard production Socket.IO connection to fail')),
      );
      rejectedSocket.once('connect_error', (connectErr) => resolve(connectErr));
    });
    expect(err).toBeInstanceOf(Error);
    rejectedSocket.close();
  });

  it('deduplicates, isolates buckets, and updates queue positions in MatchmakingQueue', () => {
    const queue = new MatchmakingQueue();

    const p1 = queue.enqueue({
      socketId: 'sock-1',
      playerName: 'Elena',
      playerKey: 'usr_elena',
      targetPlayers: 3,
    });
    expect(p1.matched).toBeNull();
    expect(p1.status).toEqual({
      queued: true,
      position: 1,
      queueSize: 1,
      targetPlayers: 3,
      fastMode: true,
    });

    // Same playerKey re-enqueuing from a different socket replaces instead of duplicating
    const p1Dup = queue.enqueue({
      socketId: 'sock-1b',
      playerName: 'Elena',
      playerKey: 'usr_elena',
      targetPlayers: 3,
    });
    expect(p1Dup.matched).toBeNull();
    expect(queue.getQueueSize(3)).toBe(1);

    const p2 = queue.enqueue({
      socketId: 'sock-2',
      playerName: 'Marcos',
      playerKey: 'usr_marcos',
      targetPlayers: 3,
    });
    expect(p2.matched).toBeNull();
    expect(p2.status.position).toBe(2);
    expect(p2.status.queueSize).toBe(2);

    // Leaving updates remaining queued player's position
    const leaveRes = queue.removeBySocketId('sock-1b');
    expect(leaveRes.removed).toBe(true);
    expect(leaveRes.notifications).toEqual([
      {
        socketId: 'sock-2',
        status: {
          queued: true,
          position: 1,
          queueSize: 1,
          targetPlayers: 3,
          fastMode: true,
        },
      },
    ]);

    // Target players clamps to 2..4
    const clamped = queue.enqueue({
      socketId: 'sock-3',
      playerName: 'Nora',
      playerKey: 'usr_nora',
      targetPlayers: 99,
    });
    expect(clamped.targetPlayers).toBe(4);
    expect(clamped.matched).toBeNull();
  });

  it('pairs public matchmaking players in Fast mode, starts the room automatically, and updates Elo leaderboard', async () => {
    const { baseUrl } = await bootServer();

    const emptyLbRes = await fetch(`${baseUrl}/api/leaderboard`);
    expect(emptyLbRes.status).toBe(200);
    const emptyLbPayload = (await emptyLbRes.json()) as { leaderboard: LeaderboardEntry[] };
    expect(emptyLbPayload.leaderboard).toEqual([]);

    const elena = await connectClient(baseUrl);
    const clara = await connectClient(baseUrl);
    const marcos = await connectClient(baseUrl);

    // Clara queues for 3-player match (different bucket) and then leaves
    const claraJoin = await emitWithAck<MatchmakingQueueStatus>(clara, 'matchmaking:join', {
      playerName: 'Clara',
      playerKey: 'usr_clara',
      targetPlayers: 3,
    });
    expect(claraJoin.ok).toBe(true);
    if (claraJoin.ok) {
      expect(claraJoin.data.queued).toBe(true);
      expect(claraJoin.data.targetPlayers).toBe(3);
    }
    const claraLeave = await emitWithAck<{ left: true }>(clara, 'matchmaking:leave');
    expect(claraLeave.ok).toBe(true);

    const elenaMatchedPromise = waitForEvent<MatchmakingMatchFound>(elena, 'matchmaking:matched');
    const marcosMatchedPromise = waitForEvent<MatchmakingMatchFound>(marcos, 'matchmaking:matched');

    const elenaJoin = await emitWithAck<MatchmakingQueueStatus>(elena, 'matchmaking:join', {
      playerName: 'Elena',
      playerKey: 'usr_elena',
      targetPlayers: 2,
    });
    expect(elenaJoin.ok).toBe(true);
    if (elenaJoin.ok) {
      expect(elenaJoin.data.queued).toBe(true);
      expect(elenaJoin.data.position).toBe(1);
      expect(elenaJoin.data.queueSize).toBe(1);
      expect(elenaJoin.data.fastMode).toBe(true);
    }

    const marcosJoin = await emitWithAck<MatchmakingQueueStatus>(marcos, 'matchmaking:join', {
      playerName: 'Marcos',
      playerKey: 'usr_marcos',
      targetPlayers: 2,
    });
    expect(marcosJoin.ok).toBe(true);
    if (marcosJoin.ok) {
      expect(marcosJoin.data.queued).toBe(false);
    }

    const [elenaMatch, marcosMatch] = await Promise.all([elenaMatchedPromise, marcosMatchedPromise]);
    expect(elenaMatch.roomCode).toBe(marcosMatch.roomCode);
    expect(elenaMatch.state.phase).toBe('awaiting_roll');
    expect(elenaMatch.state.config.fastMode).toBe(true);
    expect(elenaMatch.state.config.isPublic).toBe(true);
    expect(elenaMatch.state.config.maxPlayers).toBe(2);
    expect(elenaMatch.state.playerOrder).toHaveLength(2);
    expect(elenaMatch.playerId).not.toBe(marcosMatch.playerId);

    // Elena (active player) declares bankruptcy -> Marcos wins public match
    const marcosGameOver = waitForEvent<{ state: GameState }>(
      marcos,
      'game:state',
      (payload) => payload.state.phase === 'game_over',
    );

    const bankruptAck = await emitWithAck<{ state: GameState }>(elena, 'game:action', {
      type: 'DECLARE_BANKRUPTCY',
    });
    expect(bankruptAck.ok).toBe(true);
    await marcosGameOver;

    const lbRes = await fetch(`${baseUrl}/api/leaderboard?limit=10`);
    expect(lbRes.status).toBe(200);
    const lbPayload = (await lbRes.json()) as { leaderboard: LeaderboardEntry[] };
    expect(lbPayload.leaderboard).toHaveLength(2);
    expect(lbPayload.leaderboard[0]).toMatchObject({
      playerKey: 'usr_marcos',
      displayName: 'Marcos',
      elo: 1216,
      matchesPlayed: 1,
      wins: 1,
    });
    expect(lbPayload.leaderboard[1]).toMatchObject({
      playerKey: 'usr_elena',
      displayName: 'Elena',
      elo: 1184,
      matchesPlayed: 1,
      wins: 0,
    });
  });

  it('creates tournament rooms with sanitized global event and elimination intervals', async () => {
    const { baseUrl } = await bootServer();
    const host = await connectClient(baseUrl);

    const createAck = await emitWithAck<{
      roomCode: string;
      state: GameState;
    }>(host, 'room:create', {
      playerName: 'TorneoHost',
      config: {
        tournamentMode: true,
        globalEventsEveryRounds: 3,
        tournamentEliminationEveryRounds: -5,
      },
    });

    expect(createAck.ok).toBe(true);
    if (!createAck.ok) return;

    expect(createAck.data.state.config.tournamentMode).toBe(true);
    expect(createAck.data.state.config.globalEventsEveryRounds).toBe(3);
    // Negative elimination interval falls back safely to default (5)
    expect(createAck.data.state.config.tournamentEliminationEveryRounds).toBe(5);

    const summaryRes = await fetch(`${baseUrl}/api/rooms/${createAck.data.roomCode}`);
    expect(summaryRes.status).toBe(200);
    const summary = await summaryRes.json();
    expect(summary.tournamentMode).toBe(true);
    expect(summary.globalEventsEveryRounds).toBe(3);
  });

  it('supports 24h async mode (86_400_000ms), extends TTL, skips 120s bot takeover, and survives server restarts via persisted deadlines', async () => {
    const persistentBacking = new InMemoryGameStore();
    const recordedTtls: Array<{ kind: 'state' | 'meta'; roomCode: string; ttl?: number }> = [];
    const trackingStore: GameStore = {
      kind: persistentBacking.kind,
      get: (roomCode) => persistentBacking.get(roomCode),
      set: async (roomCode, state, ttl) => {
        recordedTtls.push({ kind: 'state', roomCode, ttl });
        await persistentBacking.set(roomCode, state, ttl);
      },
      getMeta: (roomCode) => persistentBacking.getMeta(roomCode),
      setMeta: async (roomCode, meta, ttl) => {
        recordedTtls.push({ kind: 'meta', roomCode, ttl });
        await persistentBacking.setMeta(roomCode, meta, ttl);
      },
      delete: (roomCode) => persistentBacking.delete(roomCode),
      listRoomCodes: () => persistentBacking.listRoomCodes(),
      close: async () => {},
    };

    const { server: server1, baseUrl: url1 } = await bootServer({
      store: trackingStore,
      reconnectGraceMs: 80,
      botStepDelayMs: 5000,
    });
    const ana1 = await connectClient(url1);
    const bob1 = await connectClient(url1);

    const createAck = await emitWithAck<{
      roomCode: string;
      playerId: string;
      state: GameState;
    }>(ana1, 'room:create', {
      playerName: 'Ana',
      playerKey: 'usr_ana',
      config: { asyncMode: true },
    });
    expect(createAck.ok).toBe(true);
    if (!createAck.ok) return;

    const { roomCode, playerId: anaId } = createAck.data;
    expect(createAck.data.state.config.asyncMode).toBe(true);
    expect(createAck.data.state.config.turnTimeoutMs).toBe(ASYNC_TURN_TIMEOUT_MS);
    expect(recordedTtls.some((entry) => (entry.ttl ?? 0) >= ASYNC_ROOM_TTL_SECONDS)).toBe(true);

    const summaryRes = await fetch(`${url1}/api/rooms/${roomCode}`);
    expect(summaryRes.status).toBe(200);
    const summary = await summaryRes.json();
    expect(summary.asyncMode).toBe(true);

    await emitWithAck(bob1, 'room:join', {
      roomCode,
      playerName: 'Bob',
      playerKey: 'usr_bob',
    });

    const startAck = await emitWithAck<{ state: GameState }>(ana1, 'room:start');
    expect(startAck.ok).toBe(true);
    if (!startAck.ok) return;

    const persistedDeadline = startAck.data.state.turnDeadlineAt;
    expect(persistedDeadline).not.toBeNull();
    expect(persistedDeadline! - startAck.data.state.turnStartedAt).toBe(ASYNC_TURN_TIMEOUT_MS);

    // Disconnecting in 24h async mode must NOT schedule 120s bot takeover
    const anaDisconnected = waitForEvent<{ state: GameState }>(
      bob1,
      'room:updated',
      (payload) => payload.state.players[anaId]?.isConnected === false,
    );
    ana1.disconnect();
    await anaDisconnected;

    expect(server1.roomManager.getPendingTimerCounts(roomCode).disconnectTimers).toBe(0);
    await delay(130);
    const afterDisconnectGrace = await trackingStore.get(roomCode);
    expect(afterDisconnectGrace?.players[anaId]?.isBot).toBe(false);

    // Simulate server restart onto a fresh instance sharing the persisted store
    bob1.disconnect();
    await activeServers.pop()?.close();

    const { server: server2 } = await bootServer({
      store: trackingStore,
      rng: (() => {
        const faces = [0.05, 0.25]; // 1 + 2 = 3 (no doubles)
        let idx = 0;
        return () => faces[idx++ % faces.length]!;
      })(),
    });

    // Tick 1 hour after turn start: persisted deadline must remain intact without timing out
    await server2.roomManager.tickTimers(startAck.data.state.turnStartedAt + 3_600_000);
    const midTurnState = await trackingStore.get(roomCode);
    expect(midTurnState?.phase).toBe('awaiting_roll');
    expect(midTurnState?.turnDeadlineAt).toBe(persistedDeadline);

    // Tick at exact 24h deadline: forceTurnTimeout executes cleanly across restart
    await server2.roomManager.tickTimers(persistedDeadline!);
    const afterExpiryState = await trackingStore.get(roomCode);
    expect(afterExpiryState?.phase).toBe('awaiting_purchase');
    expect(afterExpiryState?.players[anaId]?.position).toBe(3);

    await persistentBacking.close();
  });

  it('invokes pluggable TurnNotificationHook on start and turn handoff, skips bots, and isolates hook errors', async () => {
    const notifications: TurnNotificationPayload[] = [];
    let shouldFailNext = false;

    const customNotifier: TurnNotificationHook = {
      kind: 'fcm',
      async notifyTurnStarted(payload) {
        if (shouldFailNext) {
          shouldFailNext = false;
          throw new Error('FCM gateway temporary error');
        }
        notifications.push(payload);
      },
    };

    // Default zero-infra fallback is noop
    expect(createTurnNotificationHook().kind).toBe('noop');
    expect(createTurnNotificationHook('ftp://invalid').kind).toBe('noop');
    expect(
      createTurnNotificationHook(loadConfig({ PUSH_WEBHOOK_URL: 'https://push.example.com/turn' }).pushWebhookUrl).kind,
    ).toBe('webhook');

    const faces = [0.05, 0.25]; // 1 + 2 = 3 (never doubles)
    let faceIdx = 0;
    const { server, baseUrl } = await bootServer({
      botStepDelayMs: 5000,
      turnNotifier: customNotifier,
      rng: () => faces[faceIdx++ % faces.length]!,
    });
    expect(server.turnNotifier.kind).toBe('fcm');

    const alice = await connectClient(baseUrl);
    const bob = await connectClient(baseUrl);

    const createAck = await emitWithAck<{
      roomCode: string;
      playerId: string;
      state: GameState;
    }>(alice, 'room:create', {
      playerName: 'Alice',
      playerKey: 'usr_alice',
      config: { turnTimeoutMs: ASYNC_TURN_TIMEOUT_MS },
    });
    if (!createAck.ok) throw new Error('room:create failed');
    const roomCode = createAck.data.roomCode;
    const aliceId = createAck.data.playerId;

    const bobJoin = await emitWithAck<{ playerId: string }>(bob, 'room:join', {
      roomCode,
      playerName: 'Bob',
      playerKey: 'usr_bob',
    });
    if (!bobJoin.ok) throw new Error('room:join failed');
    const bobId = bobJoin.data.playerId;

    await emitWithAck(alice, 'room:add_bot', { name: 'Civic Bot' });
    await emitWithAck(alice, 'room:start');

    // Game start notifies Alice
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({
      roomCode,
      playerId: aliceId,
      playerKey: 'usr_alice',
      playerName: 'Alice',
      round: 1,
      turnNumber: 1,
      asyncMode: true,
      isPlayerConnected: true,
      reason: 'game_started',
    });

    // Alice rolls & buys property: same turn, must NOT duplicate notification
    await emitWithAck(alice, 'game:action', { type: 'ROLL_DICE' });
    await emitWithAck(alice, 'game:action', { type: 'BUY_PROPERTY' });
    expect(notifications).toHaveLength(1);

    // Alice ends turn -> handoff to Bob triggers notification
    await emitWithAck(alice, 'game:action', { type: 'END_TURN' });
    expect(notifications).toHaveLength(2);
    expect(notifications[1]).toMatchObject({
      roomCode,
      playerId: bobId,
      playerKey: 'usr_bob',
      playerName: 'Bob',
      turnNumber: 2,
      asyncMode: true,
      reason: 'turn_handoff',
    });

    // Bob rolls, declines -> resolves auction / moves to free_action, ends turn -> handoff to Bot must NOT notify
    await emitWithAck(bob, 'game:action', { type: 'ROLL_DICE' });
    // Tile 3 is now owned by Alice (Bob paid rent and entered free_action)
    const endBobAck = await emitWithAck<{ state: GameState }>(bob, 'game:action', {
      type: 'END_TURN',
    });
    expect(endBobAck.ok).toBe(true);
    expect(notifications).toHaveLength(2);

    // Force bot's turn timeout -> bot rolls 3 onto Alice's Tile 3 -> pays rent -> free_action
    shouldFailNext = true;
    const stateBeforeBotTimeout = await server.store.get(roomCode);
    expect(stateBeforeBotTimeout?.turnDeadlineAt).not.toBeNull();
    await server.roomManager.tickTimers(stateBeforeBotTimeout!.turnDeadlineAt!);
    const stateAfterBotTimeout = await server.store.get(roomCode);
    expect(stateAfterBotTimeout?.phase).toBe('free_action');
    expect(stateAfterBotTimeout?.turnDeadlineAt).not.toBeNull();

    // Finish bot's turn via timeout -> END_TURN hands off to Alice even if hook rejects
    await server.roomManager.tickTimers(stateAfterBotTimeout!.turnDeadlineAt!);

    const aliceTurnAgain = await server.store.get(roomCode);
    expect(aliceTurnAgain?.playerOrder[aliceTurnAgain.activePlayerIndex]).toBe(aliceId);
    // Notice shouldFailNext consumed on handoff error without crashing tickTimers
    expect(shouldFailNext).toBe(false);
  });

  it('sanitizes invalid/short turnTimeoutMs values and suppresses turn notifications on doubles bonus rolls and game_over', async () => {
    const notifications: TurnNotificationPayload[] = [];
    const { baseUrl } = await bootServer({
      rng: () => 0.05, // Always doubles (1 + 1 = 2)
      turnNotifier: {
        kind: 'web_push',
        notifyTurnStarted(payload) {
          notifications.push(payload);
        },
      },
    });

    const host = await connectClient(baseUrl);
    const guest = await connectClient(baseUrl);

    // Sub-5s / fractional turnTimeoutMs falls back safely to standard 45s default
    const invalidTimeoutCreate = await emitWithAck<{
      roomCode: string;
      state: GameState;
    }>(host, 'room:create', {
      playerName: 'Host',
      config: { turnTimeoutMs: 0.5 },
    });
    expect(invalidTimeoutCreate.ok).toBe(true);
    if (invalidTimeoutCreate.ok) {
      expect(invalidTimeoutCreate.data.state.config.asyncMode).toBe(false);
      expect(invalidTimeoutCreate.data.state.config.turnTimeoutMs).toBe(45_000);
    }

    // Explicit asyncMode: true enforces full 24h turnTimeoutMs even if client passes shorter value
    const spoofedAsyncCreate = await emitWithAck<{
      roomCode: string;
      state: GameState;
    }>(host, 'room:create', {
      playerName: 'Host2',
      config: { asyncMode: true, turnTimeoutMs: 5_000 },
    });
    expect(spoofedAsyncCreate.ok).toBe(true);
    if (!spoofedAsyncCreate.ok) return;
    expect(spoofedAsyncCreate.data.state.config.asyncMode).toBe(true);
    expect(spoofedAsyncCreate.data.state.config.turnTimeoutMs).toBe(ASYNC_TURN_TIMEOUT_MS);

    await emitWithAck(guest, 'room:join', {
      roomCode: spoofedAsyncCreate.data.roomCode,
      playerName: 'Guest',
    });
    await emitWithAck(host, 'room:start');
    expect(notifications).toHaveLength(1);

    // Doubles roll grants bonus roll to the same player: must NOT emit a duplicate notification
    const rollAck = await emitWithAck<{ state: GameState }>(host, 'game:action', {
      type: 'ROLL_DICE',
    });
    expect(rollAck.ok).toBe(true);
    expect(notifications).toHaveLength(1);

    // Transitioning directly to game_over must NOT emit a turn_handoff notification
    const bankruptAck = await emitWithAck<{ state: GameState }>(host, 'game:action', {
      type: 'DECLARE_BANKRUPTCY',
    });
    expect(bankruptAck.ok).toBe(true);
    if (bankruptAck.ok) {
      expect(bankruptAck.data.state.phase).toBe('game_over');
    }
    expect(notifications).toHaveLength(1);
  });

  it('persists match replay log and reconstructs deterministic frames via GET /api/matches/:id/replay', async () => {
    const faces = [0.05, 0.25]; // 1 + 2 = 3 (no doubles -> lands on tile 3 Muelle Viejo)
    let faceIdx = 0;
    const { baseUrl } = await bootServer({
      botStepDelayMs: 5000,
      rng: () => faces[faceIdx++ % faces.length]!,
    });

    const alice = await connectClient(baseUrl);
    const bob = await connectClient(baseUrl);

    const createAck = await emitWithAck<{
      roomId: string;
      roomCode: string;
      playerId: string;
      sessionToken: string;
    }>(alice, 'room:create', { playerName: 'Alice' });
    if (!createAck.ok) throw new Error('room:create failed');
    const { roomId, roomCode, playerId: aliceId, sessionToken: aliceToken } = createAck.data;

    const joinAck = await emitWithAck<{ playerId: string }>(bob, 'room:join', {
      roomCode,
      playerName: 'Bob',
    });
    if (!joinAck.ok) throw new Error('room:join failed');
    const bobId = joinAck.data.playerId;

    await emitWithAck(alice, 'room:start');

    // Alice rolls 3 -> buys tile 3 (Muelle Viejo, 80 CR)
    const r1 = await emitWithAck<{ state: GameState }>(alice, 'game:action', { type: 'ROLL_DICE' });
    expect(r1.ok).toBe(true);
    const b1 = await emitWithAck<{ state: GameState }>(alice, 'game:action', { type: 'BUY_PROPERTY' });
    expect(b1.ok).toBe(true);

    // Simulate reconnect mid-match (version bump must not break deterministic trade replay)
    alice.disconnect();
    await delay(20);
    const aliceReconnected = await connectClient(baseUrl);
    const recAck = await emitWithAck<{ state: GameState }>(aliceReconnected, 'game:reconnect', {
      roomCode,
      playerId: aliceId,
      sessionToken: aliceToken,
    });
    expect(recAck.ok).toBe(true);

    // Propose & accept trade
    const tradeAck = await emitWithAck<{ state: GameState }>(aliceReconnected, 'game:action', {
      type: 'PROPOSE_TRADE',
      toPlayerId: bobId,
      offeredCash: 0,
      requestedCash: 100,
      offeredTiles: [3],
      requestedTiles: [],
    });
    expect(tradeAck.ok).toBe(true);
    if (!tradeAck.ok) return;
    const tradeId = tradeAck.data.state.trades[0]!.id;

    const respondAck = await emitWithAck<{ state: GameState }>(bob, 'game:action', {
      type: 'RESPOND_TRADE',
      tradeId,
      accept: true,
    });
    expect(respondAck.ok).toBe(true);

    // Alice ends turn, Bob declares bankruptcy -> game_over
    await emitWithAck(aliceReconnected, 'game:action', { type: 'END_TURN' });
    const finalAck = await emitWithAck<{ state: GameState }>(bob, 'game:action', {
      type: 'DECLARE_BANKRUPTCY',
    });
    expect(finalAck.ok).toBe(true);
    if (!finalAck.ok) return;
    const liveFinal = finalAck.data.state;
    expect(liveFinal.phase).toBe('game_over');
    expect(liveFinal.winnerId).toBe(aliceId);

    // Recent matches lists hasReplay: true
    const recentRes = await fetch(`${baseUrl}/api/matches/recent`);
    expect(recentRes.status).toBe(200);
    const recentPayload = (await recentRes.json()) as { matches: RecentMatchSummary[] };
    const recorded = recentPayload.matches.find((m) => m.matchId === roomId);
    expect(recorded).toBeDefined();
    expect(recorded?.hasReplay).toBe(true);

    // GET /api/matches/:id/replay reconstructs exact step-by-step states to final standings
    const replayRes = await fetch(`${baseUrl}/api/matches/${encodeURIComponent(roomId)}/replay`);
    expect(replayRes.status).toBe(200);
    const replayData = (await replayRes.json()) as MatchReplayData;
    expect(replayData.matchId).toBe(roomId);
    expect(replayData.roomCode).toBe(roomCode);
    expect(replayData.winnerId).toBe(aliceId);
    expect(replayData.replay.steps).toHaveLength(6);
    expect(replayData.frames).toHaveLength(7); // initial + 6 steps

    // Frame 4 (after RESPOND_TRADE) reflects tile 3 transferred to Bob
    expect(replayData.frames[4]!.state.properties[3]?.ownerId).toBe(bobId);

    const replayedFinal = replayData.frames[replayData.frames.length - 1]!.state;
    expect(replayedFinal.phase).toBe('game_over');
    expect(replayedFinal.winnerId).toBe(liveFinal.winnerId);
    expect(replayedFinal.winReason).toBe(liveFinal.winReason);
    expect(replayedFinal.players[aliceId]?.balance).toBe(liveFinal.players[aliceId]?.balance);
    expect(replayedFinal.players[bobId]?.isBankrupt).toBe(true);
    expect(replayedFinal.properties[3]?.ownerId).toBe(liveFinal.properties[3]?.ownerId);
    expect(replayedFinal.properties[3]?.ownerId).toBeNull();

    // Missing replay returns 404
    const missingRes = await fetch(`${baseUrl}/api/matches/unknown-match-id/replay`);
    expect(missingRes.status).toBe(404);
  });
});

