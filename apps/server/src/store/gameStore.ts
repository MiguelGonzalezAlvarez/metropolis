import type { GameState } from '@metropolis/shared';
import { Redis } from 'ioredis';

export const ROOM_TTL_SECONDS = 60 * 60 * 24; // 24 hours
const REDIS_KEY_PREFIX = 'metropolis:room:';

export interface GameStore {
  readonly kind: 'memory' | 'redis';
  get(roomCode: string): Promise<GameState | null>;
  set(roomCode: string, state: GameState, ttlSeconds?: number): Promise<void>;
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

  async get(roomCode: string): Promise<GameState | null> {
    const normalized = roomCode.toUpperCase();
    const state = this.rooms.get(normalized);
    return state ? structuredClone(state) : null;
  }

  async set(roomCode: string, state: GameState): Promise<void> {
    const normalized = roomCode.toUpperCase();
    this.rooms.set(normalized, structuredClone(state));
  }

  async delete(roomCode: string): Promise<void> {
    this.rooms.delete(roomCode.toUpperCase());
  }

  async listRoomCodes(): Promise<string[]> {
    return Array.from(this.rooms.keys());
  }

  async close(): Promise<void> {
    this.rooms.clear();
  }
}

/**
 * Redis-backed store for horizontally scalable active room persistence.
 */
export class RedisGameStore implements GameStore {
  readonly kind = 'redis' as const;
  private readonly client: Redis;

  constructor(redisUrl: string) {
    this.client = new Redis(redisUrl, {
      maxRetriesPerRequest: 3,
      enableReadyCheck: true,
    });
  }

  private key(roomCode: string): string {
    return `${REDIS_KEY_PREFIX}${roomCode.toUpperCase()}`;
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
    await this.client.set(this.key(roomCode), JSON.stringify(state), 'EX', ttlSeconds);
  }

  async delete(roomCode: string): Promise<void> {
    await this.client.del(this.key(roomCode));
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
