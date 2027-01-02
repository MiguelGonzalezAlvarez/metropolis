import { readFileSync } from 'node:fs';
import type { LeaderboardEntry, MatchReplayLog } from '@metropolis/shared';
import pg from 'pg';

const { Pool } = pg;

export interface GuestUserRecord {
  userId: string;
  displayName: string;
  provider: 'guest';
  tokenHash?: string;
}

export interface MatchPlayerRecord {
  playerId: string;
  displayName: string;
  isBot: boolean;
  finalBalance: number;
  finalNetWorth: number;
  isBankrupt: boolean;
  bankruptOrder: number | null;
  placement: number;
}

export interface MatchResultRecord {
  matchId: string;
  roomCode: string;
  winnerId: string | null;
  winReason: 'last_standing' | 'max_rounds' | null;
  rounds: number;
  turns: number;
  fastMode: boolean;
  startedAt: number;
  endedAt: number;
  players: MatchPlayerRecord[];
  hasReplay?: boolean;
}

export interface HistoryRepository {
  readonly kind: 'memory' | 'postgres';
  upsertGuestUser(user: GuestUserRecord): Promise<void>;
  recordMatchResult(match: MatchResultRecord): Promise<void>;
  getRecentMatches(limit?: number): Promise<MatchResultRecord[]>;
  getMatchById(matchId: string): Promise<MatchResultRecord | null>;
  saveMatchReplay(matchId: string, replay: MatchReplayLog): Promise<void>;
  getMatchReplay(matchId: string): Promise<MatchReplayLog | null>;
  getPlayerRatings(playerKeys: string[]): Promise<Record<string, LeaderboardEntry>>;
  upsertPlayerRatings(entries: LeaderboardEntry[]): Promise<void>;
  getLeaderboard(limit?: number): Promise<LeaderboardEntry[]>;
  close(): Promise<void>;
}

const FALLBACK_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'guest',
  token_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  room_code TEXT NOT NULL,
  winner_id TEXT,
  win_reason TEXT,
  rounds INTEGER NOT NULL,
  turns INTEGER NOT NULL,
  fast_mode BOOLEAN NOT NULL DEFAULT FALSE,
  started_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS match_players (
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  player_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  is_bot BOOLEAN NOT NULL DEFAULT FALSE,
  final_balance INTEGER NOT NULL,
  final_net_worth INTEGER NOT NULL,
  is_bankrupt BOOLEAN NOT NULL DEFAULT FALSE,
  bankrupt_order INTEGER,
  placement INTEGER NOT NULL,
  PRIMARY KEY (match_id, player_id)
);

CREATE TABLE IF NOT EXISTS player_ratings (
  player_key TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  elo INTEGER NOT NULL DEFAULT 1200,
  matches_played INTEGER NOT NULL DEFAULT 0,
  wins INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS match_replays (
  match_id TEXT PRIMARY KEY REFERENCES matches(id) ON DELETE CASCADE,
  room_code TEXT NOT NULL,
  replay_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_matches_ended_at ON matches (ended_at DESC);
CREATE INDEX IF NOT EXISTS idx_matches_room_code ON matches (room_code);
CREATE INDEX IF NOT EXISTS idx_match_players_player_id ON match_players (player_id);
CREATE INDEX IF NOT EXISTS idx_player_ratings_elo ON player_ratings (elo DESC, wins DESC);
`;

function loadSchemaSql(): string {
  try {
    return readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  } catch {
    return FALLBACK_SCHEMA_SQL;
  }
}

/**
 * Zero-infra in-memory repository used when DATABASE_URL is not configured.
 */
export class InMemoryHistoryRepository implements HistoryRepository {
  readonly kind = 'memory' as const;
  private readonly users = new Map<string, GuestUserRecord>();
  private readonly matches: MatchResultRecord[] = [];
  private readonly replays = new Map<string, MatchReplayLog>();
  private readonly ratings = new Map<string, LeaderboardEntry>();
  private readonly maxStored = 200;

  async upsertGuestUser(user: GuestUserRecord): Promise<void> {
    this.users.set(user.userId, { ...user });
  }

  async recordMatchResult(match: MatchResultRecord): Promise<void> {
    const existingIdx = this.matches.findIndex((m) => m.matchId === match.matchId);
    const copy = structuredClone(match);
    if (existingIdx >= 0) {
      this.matches[existingIdx] = copy;
    } else {
      this.matches.unshift(copy);
      if (this.matches.length > this.maxStored) {
        const evicted = this.matches.splice(this.maxStored);
        for (const removed of evicted) {
          this.replays.delete(removed.matchId);
        }
      }
    }
  }

  async getRecentMatches(limit = 20): Promise<MatchResultRecord[]> {
    const safeLimit = Math.max(1, Math.min(100, limit));
    return this.matches.slice(0, safeLimit).map((m) => ({
      ...structuredClone(m),
      hasReplay: this.replays.has(m.matchId),
    }));
  }

  async getMatchById(matchId: string): Promise<MatchResultRecord | null> {
    const found = this.matches.find((m) => m.matchId === matchId);
    if (!found) return null;
    return {
      ...structuredClone(found),
      hasReplay: this.replays.has(found.matchId),
    };
  }

  async saveMatchReplay(matchId: string, replay: MatchReplayLog): Promise<void> {
    this.replays.set(matchId, structuredClone(replay));
  }

  async getMatchReplay(matchId: string): Promise<MatchReplayLog | null> {
    const replay = this.replays.get(matchId);
    return replay ? structuredClone(replay) : null;
  }

  async getPlayerRatings(playerKeys: string[]): Promise<Record<string, LeaderboardEntry>> {
    const out: Record<string, LeaderboardEntry> = {};
    for (const key of playerKeys) {
      const entry = this.ratings.get(key);
      if (entry) {
        out[key] = { ...entry };
      }
    }
    return out;
  }

  async upsertPlayerRatings(entries: LeaderboardEntry[]): Promise<void> {
    for (const entry of entries) {
      this.ratings.set(entry.playerKey, { ...entry });
    }
  }

  async getLeaderboard(limit = 20): Promise<LeaderboardEntry[]> {
    const safeLimit = Math.max(1, Math.min(100, limit));
    return Array.from(this.ratings.values())
      .sort((a, b) => {
        if (b.elo !== a.elo) return b.elo - a.elo;
        if (b.wins !== a.wins) return b.wins - a.wins;
        if (b.matchesPlayed !== a.matchesPlayed) return b.matchesPlayed - a.matchesPlayed;
        return a.displayName.localeCompare(b.displayName);
      })
      .slice(0, safeLimit)
      .map((entry) => ({ ...entry }));
  }

  async close(): Promise<void> {
    this.users.clear();
    this.matches.length = 0;
    this.replays.clear();
    this.ratings.clear();
  }
}

/**
 * PostgreSQL repository with graceful automatic schema initialization.
 */
export class PostgresHistoryRepository implements HistoryRepository {
  readonly kind = 'postgres' as const;
  private readonly pool: pg.Pool;
  private initPromise: Promise<void> | null = null;

  constructor(databaseUrl: string) {
    this.pool = new Pool({ connectionString: databaseUrl });
  }

  private async ensureInitialized(): Promise<void> {
    if (!this.initPromise) {
      const sql = loadSchemaSql();
      this.initPromise = this.pool
        .query(sql)
        .then(() => undefined)
        .catch((err) => {
          this.initPromise = null;
          throw err;
        });
    }
    await this.initPromise;
  }

  async upsertGuestUser(user: GuestUserRecord): Promise<void> {
    await this.ensureInitialized();
    await this.pool.query(
      `
      INSERT INTO users (id, display_name, provider, token_hash, updated_at)
      VALUES ($1, $2, $3, $4, NOW())
      ON CONFLICT (id) DO UPDATE SET
        display_name = EXCLUDED.display_name,
        token_hash = COALESCE(EXCLUDED.token_hash, users.token_hash),
        updated_at = NOW()
      `,
      [user.userId, user.displayName, user.provider, user.tokenHash ?? null],
    );
  }

  async recordMatchResult(match: MatchResultRecord): Promise<void> {
    await this.ensureInitialized();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `
        INSERT INTO matches (id, room_code, winner_id, win_reason, rounds, turns, fast_mode, started_at, ended_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, to_timestamp($8 / 1000.0), to_timestamp($9 / 1000.0))
        ON CONFLICT (id) DO UPDATE SET
          winner_id = EXCLUDED.winner_id,
          win_reason = EXCLUDED.win_reason,
          rounds = EXCLUDED.rounds,
          turns = EXCLUDED.turns,
          ended_at = EXCLUDED.ended_at
        `,
        [
          match.matchId,
          match.roomCode,
          match.winnerId,
          match.winReason,
          match.rounds,
          match.turns,
          match.fastMode,
          match.startedAt,
          match.endedAt,
        ],
      );

      for (const p of match.players) {
        await client.query(
          `
          INSERT INTO match_players (
            match_id, player_id, display_name, is_bot, final_balance,
            final_net_worth, is_bankrupt, bankrupt_order, placement
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
          ON CONFLICT (match_id, player_id) DO UPDATE SET
            final_balance = EXCLUDED.final_balance,
            final_net_worth = EXCLUDED.final_net_worth,
            is_bankrupt = EXCLUDED.is_bankrupt,
            bankrupt_order = EXCLUDED.bankrupt_order,
            placement = EXCLUDED.placement
          `,
          [
            match.matchId,
            p.playerId,
            p.displayName,
            p.isBot,
            p.finalBalance,
            p.finalNetWorth,
            p.isBankrupt,
            p.bankruptOrder,
            p.placement,
          ],
        );
      }

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async getRecentMatches(limit = 20): Promise<MatchResultRecord[]> {
    await this.ensureInitialized();
    const safeLimit = Math.max(1, Math.min(100, limit));
    const matchesRes = await this.pool.query(
      `
      SELECT
        m.id,
        m.room_code,
        m.winner_id,
        m.win_reason,
        m.rounds,
        m.turns,
        m.fast_mode,
        EXTRACT(EPOCH FROM m.started_at) * 1000 AS started_at_ms,
        EXTRACT(EPOCH FROM m.ended_at) * 1000 AS ended_at_ms,
        EXISTS (SELECT 1 FROM match_replays mr WHERE mr.match_id = m.id) AS has_replay
      FROM matches m
      ORDER BY m.ended_at DESC
      LIMIT $1
      `,
      [safeLimit],
    );

    if (matchesRes.rows.length === 0) return [];

    const matchIds = matchesRes.rows.map((r) => String(r.id));
    const playersRes = await this.pool.query(
      `
      SELECT
        match_id,
        player_id,
        display_name,
        is_bot,
        final_balance,
        final_net_worth,
        is_bankrupt,
        bankrupt_order,
        placement
      FROM match_players
      WHERE match_id = ANY($1::text[])
      ORDER BY placement ASC
      `,
      [matchIds],
    );

    const playersByMatch = new Map<string, MatchPlayerRecord[]>();
    for (const row of playersRes.rows) {
      const mId = String(row.match_id);
      const list = playersByMatch.get(mId) ?? [];
      list.push({
        playerId: String(row.player_id),
        displayName: String(row.display_name),
        isBot: Boolean(row.is_bot),
        finalBalance: Number(row.final_balance),
        finalNetWorth: Number(row.final_net_worth),
        isBankrupt: Boolean(row.is_bankrupt),
        bankruptOrder: row.bankrupt_order === null ? null : Number(row.bankrupt_order),
        placement: Number(row.placement),
      });
      playersByMatch.set(mId, list);
    }

    return matchesRes.rows.map((row) => ({
      matchId: String(row.id),
      roomCode: String(row.room_code),
      winnerId: row.winner_id ? String(row.winner_id) : null,
      winReason: (row.win_reason as 'last_standing' | 'max_rounds' | null) ?? null,
      rounds: Number(row.rounds),
      turns: Number(row.turns),
      fastMode: Boolean(row.fast_mode),
      startedAt: Math.round(Number(row.started_at_ms)),
      endedAt: Math.round(Number(row.ended_at_ms)),
      players: playersByMatch.get(String(row.id)) ?? [],
      hasReplay: Boolean(row.has_replay),
    }));
  }

  async getMatchById(matchId: string): Promise<MatchResultRecord | null> {
    await this.ensureInitialized();
    const matchesRes = await this.pool.query(
      `
      SELECT
        m.id,
        m.room_code,
        m.winner_id,
        m.win_reason,
        m.rounds,
        m.turns,
        m.fast_mode,
        EXTRACT(EPOCH FROM m.started_at) * 1000 AS started_at_ms,
        EXTRACT(EPOCH FROM m.ended_at) * 1000 AS ended_at_ms,
        EXISTS (SELECT 1 FROM match_replays mr WHERE mr.match_id = m.id) AS has_replay
      FROM matches m
      WHERE m.id = $1
      LIMIT 1
      `,
      [matchId],
    );

    const row = matchesRes.rows[0];
    if (!row) return null;

    const playersRes = await this.pool.query(
      `
      SELECT
        player_id,
        display_name,
        is_bot,
        final_balance,
        final_net_worth,
        is_bankrupt,
        bankrupt_order,
        placement
      FROM match_players
      WHERE match_id = $1
      ORDER BY placement ASC
      `,
      [matchId],
    );

    return {
      matchId: String(row.id),
      roomCode: String(row.room_code),
      winnerId: row.winner_id ? String(row.winner_id) : null,
      winReason: (row.win_reason as 'last_standing' | 'max_rounds' | null) ?? null,
      rounds: Number(row.rounds),
      turns: Number(row.turns),
      fastMode: Boolean(row.fast_mode),
      startedAt: Math.round(Number(row.started_at_ms)),
      endedAt: Math.round(Number(row.ended_at_ms)),
      players: playersRes.rows.map((p) => ({
        playerId: String(p.player_id),
        displayName: String(p.display_name),
        isBot: Boolean(p.is_bot),
        finalBalance: Number(p.final_balance),
        finalNetWorth: Number(p.final_net_worth),
        isBankrupt: Boolean(p.is_bankrupt),
        bankruptOrder: p.bankrupt_order === null ? null : Number(p.bankrupt_order),
        placement: Number(p.placement),
      })),
      hasReplay: Boolean(row.has_replay),
    };
  }

  async saveMatchReplay(matchId: string, replay: MatchReplayLog): Promise<void> {
    await this.ensureInitialized();
    await this.pool.query(
      `
      INSERT INTO match_replays (match_id, room_code, replay_json)
      VALUES ($1, $2, $3::jsonb)
      ON CONFLICT (match_id) DO UPDATE SET
        replay_json = EXCLUDED.replay_json
      `,
      [matchId, replay.roomCode, JSON.stringify(replay)],
    );
  }

  async getMatchReplay(matchId: string): Promise<MatchReplayLog | null> {
    await this.ensureInitialized();
    const res = await this.pool.query(
      `
      SELECT replay_json
      FROM match_replays
      WHERE match_id = $1
      LIMIT 1
      `,
      [matchId],
    );
    const row = res.rows[0];
    if (!row || !row.replay_json) return null;
    if (typeof row.replay_json === 'string') {
      try {
        return JSON.parse(row.replay_json) as MatchReplayLog;
      } catch {
        return null;
      }
    }
    return row.replay_json as MatchReplayLog;
  }

  async getPlayerRatings(playerKeys: string[]): Promise<Record<string, LeaderboardEntry>> {
    if (playerKeys.length === 0) return {};
    await this.ensureInitialized();
    const res = await this.pool.query(
      `
      SELECT
        player_key,
        display_name,
        elo,
        matches_played,
        wins,
        EXTRACT(EPOCH FROM updated_at) * 1000 AS updated_at_ms
      FROM player_ratings
      WHERE player_key = ANY($1::text[])
      `,
      [playerKeys],
    );

    const out: Record<string, LeaderboardEntry> = {};
    for (const row of res.rows) {
      const playerKey = String(row.player_key);
      out[playerKey] = {
        playerKey,
        displayName: String(row.display_name),
        elo: Number(row.elo),
        matchesPlayed: Number(row.matches_played),
        wins: Number(row.wins),
        updatedAt: Math.round(Number(row.updated_at_ms)),
      };
    }
    return out;
  }

  async upsertPlayerRatings(entries: LeaderboardEntry[]): Promise<void> {
    if (entries.length === 0) return;
    await this.ensureInitialized();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      for (const entry of entries) {
        await client.query(
          `
          INSERT INTO player_ratings (player_key, display_name, elo, matches_played, wins, updated_at)
          VALUES ($1, $2, $3, $4, $5, to_timestamp($6 / 1000.0))
          ON CONFLICT (player_key) DO UPDATE SET
            display_name = EXCLUDED.display_name,
            elo = EXCLUDED.elo,
            matches_played = EXCLUDED.matches_played,
            wins = EXCLUDED.wins,
            updated_at = EXCLUDED.updated_at
          `,
          [
            entry.playerKey,
            entry.displayName,
            entry.elo,
            entry.matchesPlayed,
            entry.wins,
            entry.updatedAt,
          ],
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async getLeaderboard(limit = 20): Promise<LeaderboardEntry[]> {
    await this.ensureInitialized();
    const safeLimit = Math.max(1, Math.min(100, limit));
    const res = await this.pool.query(
      `
      SELECT
        player_key,
        display_name,
        elo,
        matches_played,
        wins,
        EXTRACT(EPOCH FROM updated_at) * 1000 AS updated_at_ms
      FROM player_ratings
      ORDER BY elo DESC, wins DESC, matches_played DESC, display_name ASC
      LIMIT $1
      `,
      [safeLimit],
    );

    return res.rows.map((row) => ({
      playerKey: String(row.player_key),
      displayName: String(row.display_name),
      elo: Number(row.elo),
      matchesPlayed: Number(row.matches_played),
      wins: Number(row.wins),
      updatedAt: Math.round(Number(row.updated_at_ms)),
    }));
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

export function createHistoryRepository(databaseUrl?: string): HistoryRepository {
  if (databaseUrl) {
    return new PostgresHistoryRepository(databaseUrl);
  }
  return new InMemoryHistoryRepository();
}
