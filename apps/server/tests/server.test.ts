import type { AddressInfo } from 'node:net';
import { io as createClient, type Socket } from 'socket.io-client';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  GameState,
  SocketAck,
  SocketClientEvents,
  SocketServerEvents,
} from '@metropolis/shared';
import {
  createMetropolisServer,
  type MetropolisServerInstance,
} from '../src/app.js';
import { safeTokenCompare } from '../src/rooms/roomManager.js';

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
  }): Promise<{ server: MetropolisServerInstance; baseUrl: string }> {
    const server = createMetropolisServer(
      {
        port: 0,
        corsOrigin: '*',
        reconnectGraceMs: overrides?.reconnectGraceMs ?? 120_000,
        botStepDelayMs: overrides?.botStepDelayMs ?? 1500,
        timerTickMs: overrides?.timerTickMs ?? 5000,
        actionRateLimitWindowMs: 1000,
        actionRateLimitMax: 20,
      },
      {
        // Deterministic dice: 1 + 2 = 3 (or 0 => 1)
        rng: () => 0.1,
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
});
