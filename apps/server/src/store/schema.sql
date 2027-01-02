-- Metrópolis PostgreSQL Schema (users, matches, match_players)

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
