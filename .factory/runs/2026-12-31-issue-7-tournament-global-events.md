# Run Log: 2026-12-31-issue-7-tournament-global-events

- **Status**: `COMPLETED`
- **Owner / Swarm**: Autonomous AI Software Factory (Metrópolis)
- **Branch / PR**: `factory/2026-12-31-issue-7-tournament-global-events` -> `main` (PR #18)

## 1. Intake
- Source: GitHub Issue #7 (`[P2] Modo torneo con eliminación y eventos globales cada X rondas`) & `.factory/BOARD.md`.
- Summary:
  - Add configurable global market events every N rounds (boom, municipal rebate, transit surcharge, civic stimulus) deterministically in `@metropolis/engine`.
  - Support a pure headless bracket/elimination tournament state model (`@metropolis/engine`) plus in-match tournament elimination rounds.
  - Expose tournament & global-event toggles in `RoomConfig`, `RoomManager`, Lobby UI, and active-event feedback in the game HUD.

## 2. Triage
- Priority: `P2` (highest priority open `factory` issue; Phase 2 roadmap).
- Scope & Non-Goals:
  - Scope:
    - Shared types and legal-safe catalog constants in `@metropolis/shared` (`GlobalMarketEventType`, `GlobalMarketEventDefinition`, `ActiveGlobalEvent`, `TournamentState` / `TournamentRound` / `TournamentMatch`, `RoomConfig` extensions).
    - Deterministic global market event triggers every N rounds + rent multiplier integration (`rent.ts`) + in-match elimination checkpoint in `packages/engine/src/engine.ts`.
    - Pure headless bracket/elimination tournament state model (`packages/engine/src/tournament.ts`) with full unit tests (`packages/engine/tests/tournament.test.ts`).
    - Server `RoomManager.buildRoomConfig` sanitization and `RoomSummary` metadata propagation + integration test in `apps/server/tests/server.test.ts`.
    - Lobby config controls + waiting-room chips + HUD global-event / tournament badge in `apps/web`.
  - Non-Goals: Multi-room tournament lobby orchestration daemon, automated scheduled brackets, prizes/payments, or third-party dependencies.
- Anti-Copyright Risk Check: Zero forbidden trademark terms (`ip-guard` enforced). Uses Metrópolis terminology (`Auge Metropolitano`, `Reembolso Municipal`, `Sobrecargo de Transporte`, `Estímulo Cívico`, `Modo Torneo`, `CR`).

## 3. Planning
- Exact files owned:
  - `packages/shared/src/types.ts`: Add global market event types, `ActiveGlobalEvent`, tournament bracket types (`TournamentState`, `TournamentRound`, `TournamentMatch`, `TournamentParticipant`), `RoomConfig` optional fields (`globalEventsEveryRounds`, `tournamentMode`, `tournamentEliminationEveryRounds`), `GameState.activeGlobalEvent`, `GameEvent.type` extensions (`global_event_triggered`, `tournament_eliminated`), and `RoomSummary` fields.
  - `packages/shared/src/constants.ts`: Add `DEFAULT_GLOBAL_EVENTS_EVERY_ROUNDS`, `DEFAULT_TOURNAMENT_ELIMINATION_ROUNDS`, `GLOBAL_MARKET_EVENTS`, and defaults in `DEFAULT_ROOM_CONFIG` / `FAST_ROOM_CONFIG`.
  - `packages/engine/src/rent.ts`: Apply `state.activeGlobalEvent` multipliers (`rentMultiplier`, `transitRentMultiplier`) deterministically.
  - `packages/engine/src/tournament.ts` (new): Pure deterministic bracket tournament model (`createTournamentBracket`, `recordTournamentMatchResult`, `getTournamentRoomConfig`, `selectDeterministicGlobalEvent`).
  - `packages/engine/src/index.ts`: Export `./tournament.js`.
  - `packages/engine/src/engine.ts`: Initialize `activeGlobalEvent: null`, extract shared `forfeitPlayerAssets` helper, trigger global market events every N rounds and tournament elimination every K rounds deterministically on round wrap.
  - `packages/engine/tests/tournament.test.ts` (new): Unit tests for global events, rent modifiers, determinism, standard-mode non-interference, in-match elimination, and bracket progression (including byes).
  - `apps/server/src/rooms/roomManager.ts`: Sanitize `globalEventsEveryRounds`, `tournamentMode`, `tournamentEliminationEveryRounds` in `buildRoomConfig`, and expose flags in `buildSummary`.
  - `apps/server/tests/server.test.ts`: Integration test verifying `room:create` with tournament & global events configuration.
  - `apps/web/src/services/gameClient.ts`, `apps/web/src/components/Lobby.tsx`, `apps/web/src/components/Hud.tsx`, `apps/web/src/styles.css`: UI controls and HUD indicators.
  - `.factory/BOARD.md`: Move Issue #7 to `Building`.
- Edge cases:
  - Default games (`globalEventsEveryRounds: null`, `tournamentMode: false`) must behave identically to before.
  - If the lowest-net-worth player eliminated during round wrap happened to be `nextIndex`, `activePlayerIndex` must advance to the next non-bankrupt player so turns never stall on a bankrupt player.
  - Elimination reducing active players to 1 triggers `game_over` immediately and skips `maxRounds` override.
  - Tournament bracket handles 2..16 players including non-power-of-2 counts via deterministic bye advancement.
  - Server sanitizes invalid/negative/non-integer `globalEventsEveryRounds` or `tournamentEliminationEveryRounds` inputs from untrusted clients.
- Acceptance criteria (Gherkin / Technical):
  - Global events trigger deterministically every N rounds without breaking existing rules.
  - Bracket/elimination tournament state model supports multi-round progression and in-match elimination.
  - RoomConfig and Lobby UI expose toggles cleanly with zero horizontal overflow (`360px`–`4K`).
  - `npm run factory:check` passes.
- Verification commands:
  - `npm run ip-guard`
  - `node --test apps/web/tests/boardGeometry.test.ts`
  - `npm run factory:check`

## 4. Building
- Summary of changes:
  - `@metropolis/shared`: Added `GlobalMarketEventType`, `GlobalMarketEventDefinition`, `ActiveGlobalEvent`, and tournament bracket state types (`TournamentState`, `TournamentRound`, `TournamentMatch`, `TournamentParticipant`), extended `RoomConfig` (`globalEventsEveryRounds`, `tournamentMode`, `tournamentEliminationEveryRounds`), `GameState.activeGlobalEvent`, `GameEvent.type` (`global_event_triggered`, `tournament_eliminated`), and `RoomSummary`, plus `GLOBAL_MARKET_EVENTS` catalog and default constants (`DEFAULT_GLOBAL_EVENTS_EVERY_ROUNDS = 4`, `DEFAULT_TOURNAMENT_ELIMINATION_ROUNDS = 5`).
  - `@metropolis/engine`: Added pure headless `packages/engine/src/tournament.ts` (`selectDeterministicGlobalEvent`, `createTournamentBracket`, `recordTournamentMatchResult`, `getTournamentRoomConfig`), integrated `activeGlobalEvent` rent multipliers into `rent.ts`, added deterministic global market events and tournament elimination checkpoints on round wrap in `engine.ts` (sharing `forfeitPlayerAssets` helper with bankruptcy), and added unit tests in `packages/engine/tests/tournament.test.ts`.
  - `@metropolis/server`: Normalized and bounded `tournamentMode`, `globalEventsEveryRounds`, and `tournamentEliminationEveryRounds` in `RoomManager.buildRoomConfig`, exposed flags in `RoomSummary`, and added an integration test in `apps/server/tests/server.test.ts`.
  - `@metropolis/web`: Exposed `globalEventsEveryRounds` selector and `tournamentMode` toggle in `Lobby.tsx` + `gameClient.ts`, waiting-room chips, and active global event / tournament HUD indicators in `Hud.tsx` + `styles.css`.
- Verification output:
  - `npm run factory:check`: PASS (exit 0; `ip-guard` PASS — zero forbidden trademark/nomenclature terms found; offline sandbox notice for `node_modules` — full `build`, `typecheck`, `test` gates execute in GitHub Actions CI upon PR submission).
  - `node --test apps/web/tests/boardGeometry.test.ts`: PASS (`3` passed, `0` failed).
  - `node --check` on all modified/new `.ts` files: PASS (exit 0).

## 5A. Technical Independent Review (`reviewer-5a`)
- Verdict: `APPROVED`
- Findings:
  - Round 1 (`CHANGES_REQUESTED`): Caught missing `globalEventsEveryRounds` and `tournamentMode` fields on `CreateRoomParams` in `apps/web/src/services/gameClient.ts` (caused by concurrent file edit collision), plus non-blocking suggestions to guard `options.groupSize` with `Number.isFinite` in `tournament.ts` and preserve explicit `null` for `tournamentEliminationEveryRounds` in `engine.ts`.
  - Round 2 (`APPROVED`): All 3 items fixed and re-verified (`npm run factory:check` PASS, `boardGeometry.test.ts` 3/3 PASS, `node --check` PASS). Authoritative server, pure headless determinism, anti-copyright nomenclature, and edge-case coverage verified.

## 5B. Final Product & Anti-Bloat Gatekeeper (`gatekeeper-5b`)
- Verdict: `MERGE_APPROVED`
- Rationale:
  - Delivers full Issue #7 value: deterministic global market events every N rounds (`GLOBAL_MARKET_EVENTS`, `selectDeterministicGlobalEvent`, `calculateRent` multipliers), pure headless bracket/elimination tournament model (`createTournamentBracket`, `recordTournamentMatchResult`, `getTournamentRoomConfig`), in-match elimination checkpoints (`engine.ts` with shared `forfeitPlayerAssets`), server interval sanitization (`RoomManager`), and responsive Lobby/HUD controls (`apps/web`).
  - Zero new npm dependencies, zero bloat/dead code, and 100% Metrópolis anti-copyright compliance.
  - Full GitHub Actions CI (`Verify`, `SonarCloud`, `GitGuardian`) green and PR #18 mergeable cleanly.

## 6. Done
- Outcome & follow-ups:
  - PR [#18](https://github.com/MiguelGonzalezAlvarez/metropolis/pull/18) (`Closes #7`) verified (`5A: APPROVED`, `5B: MERGE_APPROVED`, CI green) and squash-merged into `main`.
