import {
  MATCHMAKING_MAX_PLAYERS,
  MATCHMAKING_MIN_PLAYERS,
  type MatchmakingQueueStatus,
} from '@metropolis/shared';

export interface QueuedPlayerInput {
  socketId: string;
  playerName: string;
  playerKey?: string;
  targetPlayers?: number;
  token?: string;
  color?: string;
}

export interface QueuedPlayer {
  socketId: string;
  playerName: string;
  playerKey: string;
  targetPlayers: number;
  token?: string;
  color?: string;
  joinedAt: number;
}

export interface QueueStatusNotification {
  socketId: string;
  status: MatchmakingQueueStatus;
}

export interface EnqueueResult {
  matched: QueuedPlayer[] | null;
  targetPlayers: number;
  status: MatchmakingQueueStatus;
  notifications: QueueStatusNotification[];
}

export function clampMatchmakingTargetPlayers(targetPlayers?: number): number {
  if (typeof targetPlayers !== 'number' || !Number.isFinite(targetPlayers)) {
    return MATCHMAKING_MIN_PLAYERS;
  }
  return Math.max(
    MATCHMAKING_MIN_PLAYERS,
    Math.min(MATCHMAKING_MAX_PLAYERS, Math.round(targetPlayers)),
  );
}

export function normalizePlayerKey(rawKey: string | undefined, playerName: string): string {
  const trimmedKey = typeof rawKey === 'string' ? rawKey.trim().slice(0, 64) : '';
  if (
    trimmedKey.length > 0 &&
    trimmedKey !== '__proto__' &&
    trimmedKey !== 'constructor' &&
    trimmedKey !== 'prototype'
  ) {
    return trimmedKey;
  }
  const cleanName = playerName.trim().slice(0, 24).toLowerCase() || 'jugador';
  return `name:${cleanName}`;
}

/**
 * In-memory public matchmaking queue grouped by target player count (2..4, Fast mode).
 * Pairs players FIFO as soon as a bucket reaches its target player count.
 */
export class MatchmakingQueue {
  private readonly buckets = new Map<number, QueuedPlayer[]>();

  private getBucket(targetPlayers: number): QueuedPlayer[] {
    let bucket = this.buckets.get(targetPlayers);
    if (!bucket) {
      bucket = [];
      this.buckets.set(targetPlayers, bucket);
    }
    return bucket;
  }

  private buildNotificationsForBucket(targetPlayers: number): QueueStatusNotification[] {
    const bucket = this.buckets.get(targetPlayers) ?? [];
    const queueSize = bucket.length;
    return bucket.map((entry, idx) => ({
      socketId: entry.socketId,
      status: {
        queued: true,
        position: idx + 1,
        queueSize,
        targetPlayers,
        fastMode: true,
      },
    }));
  }

  private removeExisting(socketId: string, playerKey: string): number[] {
    const touchedBuckets: number[] = [];
    for (const [target, bucket] of this.buckets.entries()) {
      const before = bucket.length;
      const filtered = bucket.filter(
        (entry) => entry.socketId !== socketId && entry.playerKey !== playerKey,
      );
      if (filtered.length !== before) {
        this.buckets.set(target, filtered);
        touchedBuckets.push(target);
      }
    }
    return touchedBuckets;
  }

  enqueue(input: QueuedPlayerInput, now = Date.now()): EnqueueResult {
    const rawName = typeof input.playerName === 'string' ? input.playerName : '';
    const cleanName = rawName.trim().slice(0, 24) || 'Jugador';
    const playerKey = normalizePlayerKey(input.playerKey, cleanName);
    const targetPlayers = clampMatchmakingTargetPlayers(input.targetPlayers);

    const touched = new Set(this.removeExisting(input.socketId, playerKey));
    const bucket = this.getBucket(targetPlayers);

    bucket.push({
      socketId: input.socketId,
      playerName: cleanName,
      playerKey,
      targetPlayers,
      token: input.token,
      color: input.color,
      joinedAt: now,
    });
    touched.add(targetPlayers);

    if (bucket.length >= targetPlayers) {
      const matched = bucket.splice(0, targetPlayers);
      const notifications: QueueStatusNotification[] = [];
      for (const bucketTarget of touched) {
        notifications.push(...this.buildNotificationsForBucket(bucketTarget));
      }
      return {
        matched,
        targetPlayers,
        status: {
          queued: false,
          position: 0,
          queueSize: bucket.length,
          targetPlayers,
          fastMode: true,
        },
        notifications,
      };
    }

    const notifications: QueueStatusNotification[] = [];
    for (const bucketTarget of touched) {
      notifications.push(...this.buildNotificationsForBucket(bucketTarget));
    }

    const position = bucket.findIndex((entry) => entry.socketId === input.socketId) + 1;
    return {
      matched: null,
      targetPlayers,
      status: {
        queued: true,
        position,
        queueSize: bucket.length,
        targetPlayers,
        fastMode: true,
      },
      notifications,
    };
  }

  removeBySocketId(socketId: string): {
    removed: boolean;
    notifications: QueueStatusNotification[];
  } {
    const notifications: QueueStatusNotification[] = [];
    let removed = false;

    for (const [target, bucket] of this.buckets.entries()) {
      const idx = bucket.findIndex((entry) => entry.socketId === socketId);
      if (idx >= 0) {
        bucket.splice(idx, 1);
        removed = true;
        notifications.push(...this.buildNotificationsForBucket(target));
      }
    }

    return { removed, notifications };
  }

  getQueueSize(targetPlayers?: number): number {
    if (typeof targetPlayers === 'number') {
      return this.buckets.get(clampMatchmakingTargetPlayers(targetPlayers))?.length ?? 0;
    }
    let total = 0;
    for (const bucket of this.buckets.values()) {
      total += bucket.length;
    }
    return total;
  }

  clear(): void {
    this.buckets.clear();
  }
}
