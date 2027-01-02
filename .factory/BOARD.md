# Metrópolis — Factory Work Board

## Intake
- `[P3]` Tienda cosmética (skins de tablero, fichas, dados) y poderes asimétricos por personaje (Phase 3)
- `[P3]` Chat de voz/texto completo con moderación y sistema de amigos (Phase 3)

## Triage
*(empty)*

## Planning
*(empty)*

## Building
*(empty)*

## Review
*(empty)*

## Done
- `[P2]` #9 **Sistema de repetición de partidas (Replays) desde log de eventos** — Ordered `MatchReplayLog` persistence across `GameStore` (`InMemoryGameStore` + `RedisGameStore`) and `HistoryRepository` (`InMemoryHistoryRepository` + `PostgresHistoryRepository` `match_replays` table), pure deterministic `replayMatch` (`@metropolis/engine`) with reconnect-safe trade IDs, authoritative `GET /api/matches/:id/replay`, and lightweight `ReplayViewer` controls (`Play`/`Pause`/`Step`/`1x–2x`/scrubber) accessible from Lobby and `GameOverModal`. Run log: [2027-01-02-issue-9-match-replays.md](runs/2027-01-02-issue-9-match-replays.md) (PR [#21](https://github.com/MiguelGonzalezAlvarez/metropolis/pull/21), `5A: APPROVED`, `5B: MERGE_APPROVED`)
- `[P2]` #8 **Modo asíncrono con turnos de 24h y hooks de notificaciones Push** — Supports `turnTimeoutMs = 86_400_000` (24h async mode), 7-day `ASYNC_ROOM_TTL_SECONDS` across Redis state/metadata and client `StoredSession`, restart-safe persisted `turnDeadlineAt` enforcement, pluggable `TurnNotificationHook` (`NoopTurnNotificationHook` zero-infra default + `WebhookTurnNotificationHook`) triggered on human game start and turn handoff, and Lobby/HUD async UI (`formatRemainingTime`). Run log: [2027-01-01-issue-8-async-24h-turn-notifications.md](runs/2027-01-01-issue-8-async-24h-turn-notifications.md) (PR [#20](https://github.com/MiguelGonzalezAlvarez/metropolis/pull/20), `5A: APPROVED`, `5B: MERGE_APPROVED`)
- `[P2]` #7 **Modo torneo con eliminación y eventos globales cada X rondas** — Deterministic global market events every N rounds (`GLOBAL_MARKET_EVENTS`, `selectDeterministicGlobalEvent`, `calculateRent` multipliers), pure headless bracket/elimination tournament model (`createTournamentBracket`, `recordTournamentMatchResult`, `getTournamentRoomConfig`), in-match elimination checkpoints (`@metropolis/engine`), sanitized room config (`@metropolis/server`), and Lobby/HUD controls (`@metropolis/web`). Run log: [2026-12-31-issue-7-tournament-global-events.md](runs/2026-12-31-issue-7-tournament-global-events.md) (PR [#18](https://github.com/MiguelGonzalezAlvarez/metropolis/pull/18), `5A: APPROVED`, `5B: MERGE_APPROVED`)
- `[P2]` #6 **Matchmaking público con sistema de ELO / Ranking** — Deterministic multi-player Elo (`@metropolis/engine`), 2–4 player Fast-mode public matchmaking queue with auto-start (`@metropolis/server`), PostgreSQL + in-memory rating persistence (`GET /api/leaderboard`), and minimal Lobby matchmaking + Ranking ELO view (`@metropolis/web`). Run log: [2026-12-30-issue-6-public-matchmaking-elo.md](runs/2026-12-30-issue-6-public-matchmaking-elo.md) (PR [#17](https://github.com/MiguelGonzalezAlvarez/metropolis/pull/17), `5A: APPROVED`, `5B: MERGE_APPROVED`)
- `[P2]` #5 **Cleanup empty branch in BoardCanvas and align PR template verdict labels** — Removed dead branch/unused import in `BoardCanvas.tsx`, extracted pure `boardGeometry.ts` with `node:test` coverage, and aligned PR template verdict labels. Run log: [2026-12-30-issue-5-cleanup-boardcanvas-pr-template.md](runs/2026-12-30-issue-5-cleanup-boardcanvas-pr-template.md) (PR [#16](https://github.com/MiguelGonzalezAlvarez/metropolis/pull/16), `5A: APPROVED`, `5B: MERGE_APPROVED`)
- `[P2]` #4 **Pin CORS_ORIGIN to explicit allowlist in production when `credentials: true`** — Enforces explicit origin allowlists across Express `cors` and Socket.IO `allowRequest` in production. Run log: [2026-12-29-issue-4-pin-cors-origin.md](runs/2026-12-29-issue-4-pin-cors-origin.md) (PR [#15](https://github.com/MiguelGonzalezAlvarez/metropolis/pull/15), `5A: APPROVED`, `5B: MERGE_APPROVED`)
- `[P2]` #3 **Clear room-scoped `disconnectTimers` when transitioning to `game_over`** — Clears room-scoped `disconnectTimers` and `botTimers` immediately on `game_over` and lobby cleanup. Run log: [2026-12-28-issue-3-clear-gameover-timers.md](runs/2026-12-28-issue-3-clear-gameover-timers.md) (PR [#14](https://github.com/MiguelGonzalezAlvarez/metropolis/pull/14), `5A: APPROVED`, `5B: MERGE_APPROVED`)
- `[P1]` #2 **Persist `RoomSessionMeta` (`sessionTokens`, `hostPlayerId`) to Redis** — Persists room host ownership and session tokens via `GameStore` (`InMemoryGameStore` + `RedisGameStore`) across restarts. Run log: [2026-12-28-issue-2-persist-room-session-meta.md](runs/2026-12-28-issue-2-persist-room-session-meta.md) (PR [#13](https://github.com/MiguelGonzalezAlvarez/metropolis/pull/13), `5A: APPROVED`, `5B: MERGE_APPROVED`)
- `[P1]` #1 **Use crypto.timingSafeEqual for session token comparison** — Hardens session token authentication against side-channel timing analysis attacks in `RoomManager`. Run log: [2026-12-28-issue-1-timing-safe-token.md](runs/2026-12-28-issue-1-timing-safe-token.md) (PR [#12](https://github.com/MiguelGonzalezAlvarez/metropolis/pull/12), `5A: APPROVED`, `5B: MERGE_APPROVED`)
- `[P0]` **MVP Foundation** — Monorepo, 32-tile legal-safe shared domain, deterministic authoritative engine + AI bots, realtime Socket.IO server (Redis/PG adapters + fallbacks), responsive React/Canvas PWA client (`336 KB` dist), Capacitor Android wrapper, Docker Compose, CI, and strict verification harness. Run log: [2026-12-28-mvp-foundation.md](runs/2026-12-28-mvp-foundation.md) (`5A: APPROVED`, `5B: MERGE_APPROVED`)

## Rejected
*(none yet)*
