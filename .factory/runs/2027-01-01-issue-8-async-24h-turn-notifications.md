# Run Log: 2027-01-01-issue-8-async-24h-turn-notifications

- **Status**: `COMPLETED`
- **Owner / Swarm**: Autonomous AI Software Factory (Metrópolis)
- **Branch / PR**: `factory/2027-01-01-issue-8-async-24h-turn-notifications` -> `main` (PR #20)

## 1. Intake
- Source: GitHub Issue #8 (`[P2] Modo asíncrono con turnos de 24h y hooks de notificaciones Push`) & `.factory/BOARD.md`.
- Summary:
  - Support 24-hour async turns (`turnTimeoutMs = 86_400_000`) in room creation, configuration sanitization, and persisted timer deadlines across server restarts.
  - Provide a pluggable server-side `TurnNotificationHook` interface (Web Push / Capacitor FCM / Webhook ready) invoked when it becomes a human player's turn, with a zero-infra no-op fallback (`NoopTurnNotificationHook`) by default.
  - Expose 24h async mode cleanly in `@metropolis/web` Lobby and HUD timer formatting.

## 2. Triage
- Priority: `P2` (highest priority open `factory` issue; Phase 2 roadmap).
- Scope & Non-Goals:
  - Scope:
    - `@metropolis/shared`: `ASYNC_TURN_TIMEOUT_MS` (`86_400_000`), `ASYNC_ROOM_TTL_SECONDS` (`7 days`), `RoomConfig.asyncMode`, and `RoomSummary.asyncMode`.
    - `@metropolis/server`: `apps/server/src/notifications/turnNotifier.ts` (`TurnNotificationHook`, `TurnNotificationPayload`, `NoopTurnNotificationHook`, `WebhookTurnNotificationHook`, `createTurnNotificationHook`), `ServerConfig.pushWebhookUrl`, `CreateServerOptions.turnNotifier`, `RoomManager` async room config/TTL/disconnect handling, persisted deadline tick recovery, and turn-handoff notification triggers.
    - `@metropolis/web`: `asyncMode` option in `Lobby.tsx` & `gameClient.ts`, extended `StoredSession` TTL for async rooms, `formatRemainingTime` helper (`apps/web/src/utils/timeFormat.ts` + `node --test`), and `Hud.tsx` `ASYNC 24H` badge + formatted countdown.
  - Non-Goals: External VAPID/FCM credential provisioning, Firebase SDK bundling, or push subscription management UI.
- Anti-Copyright Risk Check: Zero forbidden trademark terms (`ip-guard` enforced). Uses Metrópolis terminology (`Modo Asíncrono`, `CR`, `Auditoría Fiscal / Detención`).

## 3. Planning
- Exact files owned:
  - `packages/shared/src/constants.ts`: Add `ASYNC_TURN_TIMEOUT_MS = 86_400_000` and `ASYNC_ROOM_TTL_SECONDS = 60 * 60 * 24 * 7`.
  - `packages/shared/src/types.ts`: Add `asyncMode?: boolean` on `RoomConfig` and `RoomSummary`.
  - `apps/server/src/notifications/turnNotifier.ts` (new): Pluggable `TurnNotificationHook` interface, `NoopTurnNotificationHook`, optional `WebhookTurnNotificationHook`, and `createTurnNotificationHook`.
  - `apps/server/src/config.ts`: Add optional `pushWebhookUrl?: string` on `ServerConfig` (`PUSH_WEBHOOK_URL`).
  - `apps/server/src/app.ts`: Accept optional `turnNotifier?: TurnNotificationHook` in `CreateServerOptions` and pass to `RoomManager`.
  - `apps/server/src/rooms/roomManager.ts`:
    - Sanitize `turnTimeoutMs` and `asyncMode` in `buildRoomConfig` and expose `asyncMode` in `buildSummary`.
    - Compute dynamic room/meta TTL (`getRoomTtlSeconds`) so async rooms survive >= 7 days in Redis.
    - Skip 120s disconnect bot takeover in async rooms (`isAsyncConfig(state)`), relying on persisted 24h `turnDeadlineAt` instead.
    - Track previous active player on state transitions and invoke `turnNotifier.notifyTurnStarted(...)` when it becomes a human player's turn (`game_started` and `turn_handoff`), guarding against hook errors.
    - Add re-entrancy guard (`ticking`) in `tickTimers()` and make `tickTimers()` cleanly testable across server restarts.
  - `apps/server/tests/server.test.ts`: Integration tests covering async 24h room creation, TTL persistence, disconnect behavior, restart deadline survival/enforcement, turn-handoff notification hook invocation, bot skip, hook error resilience, and `NoopTurnNotificationHook`.
  - `apps/web/src/services/gameClient.ts`: Support `asyncMode` in `CreateRoomParams`, `buildConfig`, and `StoredSession` TTL.
  - `apps/web/src/utils/timeFormat.ts` (new) + `apps/web/tests/timeFormat.test.ts` (new): Human-readable countdown formatting (`45s`, `12m 30s`, `23h 59m`) with `node --test` coverage.
  - `apps/web/src/components/Lobby.tsx`, `apps/web/src/components/Hud.tsx`, `apps/web/src/styles.css`: Async toggle in Lobby, waiting-room chip, and `ASYNC 24H` pill + formatted countdown in HUD.
  - `.factory/BOARD.md`: Move Issue #8 to `Building`.
- Edge cases:
  - Server restart in the middle of a 24h turn must preserve the original `turnDeadlineAt` (neither reset it to `now + 24h` nor drop it) and fire `forceTurnTimeout` on the first `tickTimers()` once `now >= turnDeadlineAt`.
  - In Redis, default `ROOM_TTL_SECONDS` (24h) would race with a 24h turn timeout; async rooms use `ASYNC_ROOM_TTL_SECONDS` (7 days) on both state and session metadata.
  - Bonus rolls on doubles keep the same active player and must NOT re-trigger a turn-handoff notification.
  - Bot turns and `game_over` transitions must NOT trigger turn notifications.
  - A failing/throwing custom `TurnNotificationHook` must NEVER break `startGame`, `executeAction`, or `tickTimers`.
  - Untrusted client `turnTimeoutMs` values (negative, `NaN`, `Infinity`, or > `ASYNC_TURN_TIMEOUT_MS`) are sanitized safely on the server.
- Acceptance criteria (Gherkin / Technical):
  - Rooms created with `asyncMode: true` or `turnTimeoutMs: 86_400_000` persist `turnDeadlineAt` ~24h ahead and survive server restarts cleanly via persisted deadlines.
  - `TurnNotificationHook.notifyTurnStarted` is called on game start and turn handoff to human players, with zero-infra `NoopTurnNotificationHook` fallback by default.
  - `npm run factory:check` passes.
- Verification commands:
  - `npm run factory:check`
  - `node --test apps/web/tests/boardGeometry.test.ts apps/web/tests/timeFormat.test.ts`

## 4. Building
- Summary of changes:
  - `@metropolis/shared`: Added `ASYNC_TURN_TIMEOUT_MS = 86_400_000`, `ASYNC_ROOM_TTL_SECONDS = 604_800` (7 days), and optional `asyncMode?: boolean` on `RoomConfig` and `RoomSummary`.
  - `@metropolis/server`:
    - Created `apps/server/src/notifications/turnNotifier.ts` with `TurnNotificationHook`, `TurnNotificationPayload`, `NoopTurnNotificationHook` (zero-infra default), `WebhookTurnNotificationHook` (optional `PUSH_WEBHOOK_URL` HTTP dispatch), and `createTurnNotificationHook`.
    - Wired `pushWebhookUrl` in `config.ts` and `turnNotifier` in `app.ts` + `RoomManager`.
    - Updated `RoomManager` to sanitize `turnTimeoutMs` and infer/apply `asyncMode`, apply 7-day TTL (`getRoomTtlSeconds`) to async room state & metadata, skip 120s disconnect bot takeover in async rooms, guard `tickTimers()` against re-entrancy and re-arm orphaned bot timers on restart, and invoke `turnNotifier.notifyTurnStarted(...)` on `game_started` and human `turn_handoff`.
    - Added integration tests in `apps/server/tests/server.test.ts` covering 24h async creation, TTL extension, disconnect handling, restart deadline persistence/expiration, notification hooks, bot skipping, and error isolation.
  - `@metropolis/web`:
    - Updated `gameClient.ts` (`CreateRoomParams.asyncMode`, `buildConfig`, extended `StoredSession` TTL to 24h for async rooms).
    - Added pure `formatRemainingTime` utility (`apps/web/src/utils/timeFormat.ts`) + `node:test` suite (`apps/web/tests/timeFormat.test.ts`).
    - Added async checkbox & waiting-room chip in `Lobby.tsx`, `24H ASYNC` pill + formatted countdown in `Hud.tsx`, and `.pill-async` / `.chip-async` / `.timer-text` styles in `styles.css`.
- Verification output:
  - `npm run factory:check`: PASS (exit 0; `ip-guard` PASS — zero forbidden trademark/nomenclature terms found; offline sandbox notice for `node_modules` — full `build`, `typecheck`, `test` gates execute in GitHub Actions CI upon PR submission).
  - `npm test --workspace=@metropolis/web`: PASS (`6` passed, `0` failed across `boardGeometry.test.ts` and `timeFormat.test.ts`).
  - `turnNotifier.ts` runtime smoke import (`NoopTurnNotificationHook` default): PASS.

## 5A. Technical Independent Review (`reviewer-5a`)
- Verdict: `APPROVED`
- Findings:
  - Round 1 (`CHANGES_REQUESTED`): Caught `StoredSession` async expiry (24h instead of 7-day `ASYNC_ROOM_TTL_SECONDS * 1000`) in `gameClient.ts`, fractional/sub-5s `turnTimeoutMs` sanitization and `{ asyncMode: true, turnTimeoutMs: 5000 }` spoofing gap in `RoomManager.buildRoomConfig`, plus suggestions to use `ASYNC_TURN_TIMEOUT_MS` in `Lobby.tsx` and add test coverage for sanitization, doubles bonus rolls, and `game_over` notification suppression.
  - Round 2 (`APPROVED`): All blocking findings and suggestions resolved and re-verified (`npm run factory:check` PASS, `npm test --workspace=@metropolis/web` 6/6 PASS). Authoritative server, security/sanitization, Redis TTL, restart deadline survival, and anti-copyright compliance verified.

## 5B. Final Product & Anti-Bloat Gatekeeper (`gatekeeper-5b`)
- Verdict: `MERGE_APPROVED`
- Rationale:
  - Cohesive Phase 2 delivery for Issue #8: `turnTimeoutMs = 86_400_000` (24h async mode), 7-day `ASYNC_ROOM_TTL_SECONDS` across Redis state/metadata and client `StoredSession`, safe disconnect handling without 120s bot takeover, restart-resilient `tickTimers()` deadline enforcement, pluggable `TurnNotificationHook` (`NoopTurnNotificationHook` fallback + optional `WebhookTurnNotificationHook`) with error isolation, and clean Lobby/HUD UI (`formatRemainingTime` + `24H ASYNC` badge).
  - Zero new npm dependencies, zero bloat/dead code, and 100% Metrópolis anti-copyright compliance.
  - Full GitHub Actions CI (`Verify`, `SonarCloud`, `GitGuardian`) green on PR #20.

## 6. Done
- Outcome & follow-ups:
  - PR [#20](https://github.com/MiguelGonzalezAlvarez/metropolis/pull/20) (`Closes #8`) verified (`5A: APPROVED`, `5B: MERGE_APPROVED`, CI green) and queued for squash-merge into `main`.
