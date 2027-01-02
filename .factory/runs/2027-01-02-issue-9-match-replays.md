# Run Log: 2027-01-02-issue-9-match-replays

- **Status**: `COMPLETED`
- **Owner / Swarm**: Autonomous AI Software Factory (Metrópolis)
- **Branch / PR**: `factory/2027-01-02-issue-9-match-replays` -> `main` (PR #21)

## 1. Intake
- Source: GitHub Issue #9 (`[P2] Sistema de repetición de partidas (Replays) desde log de eventos`) & `.factory/BOARD.md`.
- Summary:
  - Persist the ordered action/seed replay log per completed match in `HistoryRepository` (both `InMemoryHistoryRepository` and `PostgresHistoryRepository`).
  - Expose `GET /api/matches/:id/replay` in `@metropolis/server` reconstructing step-by-step `GameState` frames via deterministic `@metropolis/engine`.
  - Add lightweight replay viewer controls (`Play` / `Pause` / `Step Back` / `Step Forward` / timeline scrubber) in `@metropolis/web`.

## 2. Triage
- Priority: `P2` (highest priority open `factory` issue; Phase 2 roadmap).
- Scope & Non-Goals:
  - Scope:
    - `@metropolis/shared`: Add `ReplayPlayerSeed`, `ReplayStep`, `MatchReplayLog`, `ReplayFrame`, `RecentMatchPlayer`, `RecentMatchSummary`, and `MatchReplayData` contracts.
    - `@metropolis/engine`: Make `PROPOSE_TRADE` IDs deterministic (`tr_${state.turnNumber}_${state.trades.length + 1}`), add pure `packages/engine/src/replay.ts` (`diceToRng`, `replayMatch`), and export from `packages/engine/src/index.ts`.
    - `@metropolis/server`:
      - Persist active `replay?: MatchReplayLog` in `RoomSessionMeta` (`GameStore` in-memory + Redis).
      - Record initial setup on `startGame` / `createPublicMatchRoom` and append ordered `ReplayStep`s on `executeAction`, `runBotStep`, auction expiry, and `forceTurnTimeout` in `RoomManager`.
      - Extend `HistoryRepository` (`schema.sql`, `FALLBACK_SCHEMA_SQL`, `InMemoryHistoryRepository`, `PostgresHistoryRepository`) with `match_replays` table, `saveMatchReplay`, `getMatchReplay`, `getMatchById`, and `hasReplay` in `getRecentMatches`.
      - Add `GET /api/matches/:id/replay` in `apps/server/src/app.ts` reconstructing frames via `replayMatch`.
    - `@metropolis/web`:
      - Add `fetchRecentMatches` & `fetchMatchReplay` in `apps/web/src/services/gameClient.ts`.
      - Add pure replay stepping helpers (`apps/web/src/utils/replayControls.ts`) + `node --test` unit tests (`apps/web/tests/replayControls.test.ts`).
      - Add lightweight `ReplayViewer.tsx` reusing `BoardCanvas` and `TileInspector` with play/pause/step/scrubber controls, plus entry points from `Lobby.tsx` ("Replays" list of finished matches) and `GameOverModal` (online matches).
  - Non-Goals: Client-side match editing, video/MP4 export, or modifying unfinished/in-lobby games to produce replays.
- Anti-Copyright Risk Check: Zero forbidden trademark terms (`ip-guard` enforced). Uses Metrópolis terminology (`CR`, `Auditoría Fiscal`, `Eventos de Mercado`, `Fondo Cívico`, `Módulos`, `Torres`).

## 3. Planning
- Exact files owned:
  - `packages/shared/src/types.ts`
  - `packages/engine/src/engine.ts`
  - `packages/engine/src/replay.ts` (new)
  - `packages/engine/src/index.ts`
  - `packages/engine/tests/replay.test.ts` (new)
  - `apps/server/src/store/gameStore.ts`
  - `apps/server/src/store/schema.sql`
  - `apps/server/src/store/historyRepo.ts`
  - `apps/server/src/rooms/roomManager.ts`
  - `apps/server/src/app.ts`
  - `apps/server/tests/server.test.ts`
  - `apps/web/package.json`
  - `apps/web/src/services/gameClient.ts`
  - `apps/web/src/utils/replayControls.ts` (new)
  - `apps/web/tests/replayControls.test.ts` (new)
  - `apps/web/src/components/ReplayViewer.tsx` (new)
  - `apps/web/src/components/Lobby.tsx`
  - `apps/web/src/components/Modals.tsx`
  - `apps/web/src/App.tsx`
  - `apps/web/src/styles.css`
  - `.factory/BOARD.md`
  - `.factory/LEARNINGS.md`
  - `.factory/runs/2027-01-02-issue-9-match-replays.md`
- Edge cases:
  - Mid-match disconnects/reconnects bump `state.version` in live play; `PROPOSE_TRADE` derives trade IDs from `turnNumber` and `trades.length` rather than `state.version` so trade accept/reject replays faithfully.
  - `RedisGameStore.getMeta` omits `replay` when absent so legacy metadata round-trips stay identical.
  - Rooms restarted mid-match preserve `RoomSessionMeta.replay` in `GameStore` (`InMemoryGameStore` + `RedisGameStore`).
  - `GET /api/matches/:id/replay` validates `:id` and returns `404 REPLAY_NOT_FOUND` cleanly when missing or when a match has no replay log.
  - `InMemoryHistoryRepository` caps stored matches at `maxStored = 200` and prunes evicted replays to prevent unbounded memory growth.
  - `ReplayViewer` clamps step indices safely on single-frame or empty replays and cleans up autoplay timers on pause/unmount/end-of-replay.
- Acceptance criteria (Gherkin / Technical):
  - Any finished match played via `RoomManager` persists its ordered `MatchReplayLog` in `HistoryRepository` and replays deterministically via `GET /api/matches/:id/replay` to the exact final standings, balances, and property ownership.
  - `apps/web` exposes lightweight play/pause/step/scrubber controls to inspect every frame on `BoardCanvas`.
  - `npm run factory:check` passes (and `npm test --workspace=@metropolis/web` passes locally).
- Verification commands:
  - `npm run factory:check`
  - `npm test --workspace=@metropolis/web`

## 4. Building
- Summary of changes:
  - `@metropolis/shared`: Added `ReplayPlayerSeed`, `ReplayStep`, `MatchReplayLog`, `ReplayFrame`, `MatchReplayData`, `RecentMatchPlayer`, and `RecentMatchSummary` types.
  - `@metropolis/engine`: Updated `PROPOSE_TRADE` in `engine.ts` to use deterministic `tr_${state.turnNumber}_${state.trades.length + 1}` IDs; created `packages/engine/src/replay.ts` (`diceToRng`, `replayMatch`) with zero DOM/network/DB dependencies; added unit tests in `packages/engine/tests/replay.test.ts`.
  - `@metropolis/server`:
    - Added optional `replay?: MatchReplayLog` to `RoomSessionMeta` (`gameStore.ts`) with safe Redis JSON parsing (omitted when absent).
    - Extended `schema.sql` and `historyRepo.ts` (`InMemoryHistoryRepository` + `PostgresHistoryRepository`) with `match_replays`, `saveMatchReplay`, `getMatchReplay`, `getMatchById`, and `hasReplay` on `getRecentMatches`.
    - Updated `RoomManager` to initialize `roomMeta.replay` in `createPublicMatchRoom` & `startGame`, record ordered `ReplayStep`s (including `dice` outcomes) in `executeAction`, `runBotStep`, auction expiry, and `forceTurnTimeout`, and persist the replay on `game_over`.
    - Exposed `GET /api/matches/:id/replay` in `app.ts` reconstructing step-by-step frames via `replayMatch`.
    - Added integration test in `apps/server/tests/server.test.ts` covering live match actions, mid-match reconnect + trade, `hasReplay` in `/api/matches/recent`, exact final state reconstruction via `GET /api/matches/:id/replay`, and `404` for missing replays.
  - `@metropolis/web`:
    - Added `fetchRecentMatches` & `fetchMatchReplay` in `gameClient.ts`.
    - Added pure `replayControls.ts` utilities + `node --test` unit tests in `apps/web/tests/replayControls.test.ts`.
    - Built lightweight `ReplayViewer.tsx` reusing `BoardCanvas` and `TileInspector` with play/pause, step back/forward, reset, `1x`/`2x` speed, and timeline scrubber controls.
    - Wired "Replays" drawer in `Lobby.tsx`, "Ver Replay" button in `GameOverModal` (`Modals.tsx`), error/viewer routing in `App.tsx`, and minimal styles in `styles.css`.
- Verification output:
  - `npm run factory:check`: PASS (exit 0; `ip-guard` PASS — zero forbidden trademark/nomenclature terms found; offline sandbox notice for `node_modules` — full `build`, `typecheck`, `test` gates execute in GitHub Actions CI upon PR submission).
  - `npm test --workspace=@metropolis/web`: PASS (`10` passed, `0` failed across `boardGeometry.test.ts`, `timeFormat.test.ts`, and `replayControls.test.ts`).

## 5A. Technical Independent Review (`reviewer-5a`)
- Verdict: `APPROVED`
- Findings:
  - Round 1 (`CHANGES_REQUESTED`): Flagged impure `setPlaying(false)` inside `setStepIndex` state updater in `ReplayViewer.tsx` (React `<StrictMode>` hazard) and empty `.catch(() => {})` / stale `replayError` propagation between `Lobby.tsx` and `App.tsx`.
  - Round 2 (`APPROVED`): Verified pure `setStepIndex` updater + dedicated `useEffect` stop condition in `ReplayViewer.tsx`, split `openReplayFromLobby` / `openReplayFromGameOver` with clean `replayError` reset in `App.tsx`, and confirmed `npm run factory:check` PASS and `npm test --workspace=@metropolis/web` (`10/10` PASS). Authoritative server, pure deterministic engine, Redis/Postgres fallback safety, and anti-copyright compliance verified.

## 5B. Final Product & Anti-Bloat Gatekeeper (`gatekeeper-5b`)
- Verdict: `MERGE_APPROVED`
- Rationale:
  - End-to-end deterministic match replay delivery for Issue #9: ordered `MatchReplayLog` persistence across `GameStore` (memory/Redis) and `HistoryRepository` (memory/PostgreSQL `match_replays`), authoritative `GET /api/matches/:id/replay` reconstructing frames via pure `@metropolis/engine`, deterministic trade IDs across mid-match reconnects, and lightweight `ReplayViewer` controls (play/pause/step/speed/scrubber) reusing `BoardCanvas` and `TileInspector`.
  - Zero new npm dependencies, zero bloat/dead code, and 100% Metrópolis anti-copyright compliance.
  - Full GitHub Actions CI (`Verify (IP Guard, Typecheck, Test, Build)`, `SonarCloud Code Analysis`, `GitGuardian Security Checks`) green on PR #21.

## 6. Done
- Outcome & follow-ups:
  - PR [#21](https://github.com/MiguelGonzalezAlvarez/metropolis/pull/21) (`Closes #9`) verified (`5A: APPROVED`, `5B: MERGE_APPROVED`, CI green) and queued for squash-merge into `main`.
