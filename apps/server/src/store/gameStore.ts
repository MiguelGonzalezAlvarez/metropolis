import type { GameState, MatchReplayLog } from '@metropolis/shared';
import { Redis } from 'ioredis';

export const ROOM_TTL_SECONDS = 60 * 60 * 24; // 24 hours
const REDIS_KEY_PREFIX = 'metropolis:room:';
const REDIS_META_KEY_PREFIX = 'metropolis:room_meta:';

export interface RoomSessionMeta {
  hostPlayerId: string;
  sessionTokens: Record<string, string>; // playerId -> sessionToken
  playerKeys?: Record<string, string>; // playerId -> persistent playerKey
  recordedMatch: boolean;
  replay?: MatchReplayLog;
}

export interface GameStore {
  readonly kind: 'memory' | 'redis';
  get(roomCode: string): Promise<GameState | null>;
  set(roomCode: string, state: GameState, ttlSeconds?: number): Promise<void>;
  getMeta(roomCode: string): Promise<RoomSessionMeta | null>;
  setMeta(roomCode: string, meta: RoomSessionMeta, ttlSeconds?: number): Promise<void>;
  delete(roomCode: string): Promise<void>;
  listRoomCodes(): Promise<string[]>;
  close(): Promise<void>;
}

/**
 * Zero-infra in-memory store for local development and automated testing.
 */
export class InMemoryGameStore implements GameStore {
  readonly kind = 'memory' as const;
  private readonly rooms = new Map<string, GameState>();
  private readonly roomMeta = new Map<string, RoomSessionMeta>();

  async get(roomCode: string): Promise<GameState | null> {
    const normalized = roomCode.toUpperCase();
    const state = this.rooms.get(normalized);
    return state ? structuredClone(state) : null;
  }

  async set(roomCode: string, state: GameState, _ttlSeconds?: number): Promise<void> {
    const normalized = roomCode.toUpperCase();
    this.rooms.set(normalized, structuredClone(state));
  }

  async getMeta(roomCode: string): Promise<RoomSessionMeta | null> {
    const normalized = roomCode.toUpperCase();
    const meta = this.roomMeta.get(normalized);
    return meta ? structuredClone(meta) : null;
  }

  async setMeta(
    roomCode: string,
    meta: RoomSessionMeta,
    _ttlSeconds?: number,
  ): Promise<void> {
    const normalized = roomCode.toUpperCase();
    this.roomMeta.set(normalized, structuredClone(meta));
  }

  async delete(roomCode: string): Promise<void> {
    const normalized = roomCode.toUpperCase();
    this.rooms.delete(normalized);
    this.roomMeta.delete(normalized);
  }

  async listRoomCodes(): Promise<string[]> {
    return Array.from(this.rooms.keys());
  }

  async close(): Promise<void> {
    this.rooms.clear();
    this.roomMeta.clear();
  }
}

/**
 * Redis-backed store for horizontally scalable active room persistence.
 */
export class RedisGameStore implements GameStore {
  readonly kind = 'redis' as const;
  private readonly client: Redis;

  constructor(redisUrl: string, client?: Redis) {
    this.client =
      client ??
      new Redis(redisUrl, {
        maxRetriesPerRequest: 3,
        enableReadyCheck: true,
      });
  }

  private key(roomCode: string): string {
    return `${REDIS_KEY_PREFIX}${roomCode.toUpperCase()}`;
  }

  private metaKey(roomCode: string): string {
    return `${REDIS_META_KEY_PREFIX}${roomCode.toUpperCase()}`;
  }

  async get(roomCode: string): Promise<GameState | null> {
    const raw = await this.client.get(this.key(roomCode));
    if (!raw) return null;
    try {
      return JSON.parse(raw) as GameState;
    } catch {
      return null;
    }
  }

  async set(
    roomCode: string,
    state: GameState,
    ttlSeconds: number = ROOM_TTL_SECONDS,
  ): Promise<void> {
    await Promise.all([
      this.client.set(this.key(roomCode), JSON.stringify(state), 'EX', ttlSeconds),
      this.client.expire(this.metaKey(roomCode), ttlSeconds),
    ]);
  }

  async getMeta(roomCode: string): Promise<RoomSessionMeta | null> {
    const raw = await this.client.get(this.metaKey(roomCode));
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as Partial<RoomSessionMeta>;
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        typeof parsed.hostPlayerId !== 'string' ||
        !parsed.sessionTokens ||
        typeof parsed.sessionTokens !== 'object' ||
        Array.isArray(parsed.sessionTokens)
      ) {
        return null;
      }
      const sessionTokens: Record<string, string> = {};
      for (const [playerId, token] of Object.entries(parsed.sessionTokens)) {
        if (
          typeof token === 'string' &&
          playerId !== '__proto__' &&
          playerId !== 'constructor' &&
          playerId !== 'prototype'
        ) {
          sessionTokens[playerId] = token;
        }
      }
      const result: RoomSessionMeta = {
        hostPlayerId: parsed.hostPlayerId,
        sessionTokens,
        recordedMatch: Boolean(parsed.recordedMatch),
      };
      if (
        parsed.playerKeys &&
        typeof parsed.playerKeys === 'object' &&
        !Array.isArray(parsed.playerKeys)
      ) {
        const playerKeys: Record<string, string> = {};
        for (const [playerId, key] of Object.entries(parsed.playerKeys)) {
          if (
            typeof key === 'string' &&
            playerId !== '__proto__' &&
            playerId !== 'constructor' &&
            playerId !== 'prototype' &&
            key !== '__proto__' &&
            key !== 'constructor' &&
            key !== 'prototype'
          ) {
            playerKeys[playerId] = key;
          }
        }
        result.playerKeys = playerKeys;
      }
      if (
        parsed.replay &&
        typeof parsed.replay === 'object' &&
        !Array.isArray(parsed.replay) &&
        typeof parsed.replay.roomId === 'string' &&
        typeof parsed.replay.roomCode === 'string' &&
        typeof parsed.replay.seed === 'number' &&
        Array.isArray(parsed.replay.players) &&
        Array.isArray(parsed.replay.steps)
      ) {
        result.replay = parsed.replay;
      }
      return result;
    } catch {
      return null;
    }
  }

  async setMeta(
    roomCode: string,
    meta: RoomSessionMeta,
    ttlSeconds: number = ROOM_TTL_SECONDS,
  ): Promise<void> {
    await this.client.set(this.metaKey(roomCode), JSON.stringify(meta), 'EX', ttlSeconds);
  }

  async delete(roomCode: string): Promise<void> {
    await this.client.del(this.key(roomCode), this.metaKey(roomCode));
  }

  async listRoomCodes(): Promise<string[]> {
    const codes: string[] = [];
    let cursor = '0';
    do {
      const [nextCursor, keys] = await this.client.scan(
        cursor,
        'MATCH',
        `${REDIS_KEY_PREFIX}*`,
        'COUNT',
        100,
      );
      cursor = nextCursor;
      for (const k of keys) {
        codes.push(k.slice(REDIS_KEY_PREFIX.length));
      }
    } while (cursor !== '0');
    return codes;
  }

  async close(): Promise<void> {
    await this.client.quit();
  }
}

export function createGameStore(redisUrl?: string): GameStore {
  if (redisUrl) {
    return new RedisGameStore(redisUrl);
  }
  return new InMemoryGameStore();
}
