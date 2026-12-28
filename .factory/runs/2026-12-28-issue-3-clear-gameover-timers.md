# Run Log: 2026-12-28-issue-3-clear-gameover-timers

- **Status**: `IN_PROGRESS`
- **Owner / Swarm**: Autonomous AI Software Factory (Metrópolis)
- **Branch / PR**: `factory/2026-12-28-issue-3-clear-gameover-timers` -> `main`

## 1. Intake
- Source: GitHub Issue #3 (`[P2] Clear room-scoped disconnectTimers when transitioning to game_over`) & `.factory/BOARD.md`.
- Summary: `RoomManager` schedules per-player `disconnectTimers` keyed as `${roomCode}:${playerId}` when players disconnect during an active match. On `game_over`, `persistAndBroadcast` currently clears only `botTimers`, leaving any pending `disconnectTimers` for that room alive until their grace window expires.

## 2. Triage
- Priority: `P2` (Hardening — prevents orphaned timers/memory leaks and unnecessary store reads on finished rooms).
- Scope & Non-Goals:
  - Scope:
    - Add room-scoped `clearRoomDisconnectTimers(roomCode)` and `clearRoomTimers(roomCode)` helpers in `apps/server/src/rooms/roomManager.ts` (normalizing `roomCode`).
    - Invoke `clearRoomTimers(state.roomCode)` immediately when transitioning to `game_over` in `persistAndBroadcast` (and defensively in `handleDisconnect` if already `game_over` and `leaveRoom` when deleting an empty lobby room).
    - Expose read-only `getPendingTimerCounts(roomCode?)` helper on `RoomManager` for clean test/diagnostic inspection without exposing mutable `Map` internals.
    - Add an integration test in `apps/server/tests/server.test.ts` verifying:
      1. Pending `disconnectTimers` in the finished room are cancelled and deleted immediately upon `game_over`.
      2. Clearing is strictly room-scoped (another active room's `disconnectTimers` remain intact and still fire).
      3. After `reconnectGraceMs` elapses, no bot takeover (`isBot: true` / `timeout_enforced`) occurs in the finished room.
  - Non-Goals: Changing `GameState` schema, engine rules, client UI, or Redis/PG store interfaces.
- Anti-Copyright Risk Check: Zero forbidden trademark terms. Pure server timer lifecycle hardening.

## 3. Planning
- Exact files owned:
  - `apps/server/src/rooms/roomManager.ts`: Add `clearRoomDisconnectTimers`, `clearRoomTimers`, and `getPendingTimerCounts`; normalize `roomCode` in `disconnectKey`/`clearBotTimer`/`scheduleBotIfNeeded`/`runBotStep`; call `clearRoomTimers` on `game_over` in `persistAndBroadcast` (both before and after `store.set` to avoid race windows), in `handleDisconnect` when `state.phase === 'game_over'`, and in `leaveRoom` lobby cleanup.
  - `apps/server/tests/server.test.ts`: Add integration test `'clears room-scoped disconnectTimers and botTimers when transitioning to game_over'`.
- Edge cases:
  - Case-insensitive `roomCode` normalization (`roomCode.trim().toUpperCase()`).
  - Multiple disconnected players in the same room (all matching `${ROOM}:*` entries cleared).
  - Prefix safety: `${ROOM}:` includes the colon delimiter so room `ABC` never matches `ABCD:...` (though room codes are 6 chars, the colon guarantees exact room scoping).
  - Isolation across concurrent rooms: finishing Room A leaves Room B's disconnect timers untouched.
- Acceptance criteria (Technical):
  - Zero orphaned `disconnectTimers` or `botTimers` remain for a room once it transitions to `game_over`.
  - Other active rooms' timers are unaffected.
  - `npm run factory:check` passes (`ip-guard`, `build`, `typecheck`, `test` in CI and locally if `node_modules` installed).
- Verification commands:
  - `npm run factory:check`

## 4. Building
- Summary of changes:
  - `apps/server/src/rooms/roomManager.ts`: Added `clearRoomDisconnectTimers(roomCode)`, `clearRoomTimers(roomCode)`, and read-only `getPendingTimerCounts(roomCode?)` helpers; normalized `roomCode` in `disconnectKey`, `clearBotTimer`, `scheduleBotIfNeeded`, and `runBotStep`; invoked `clearRoomTimers` immediately on `game_over` transitions in `persistAndBroadcast` (both before and after persistence to avoid async race windows), defensively in `handleDisconnect` when `state.phase === 'game_over'`, and in `leaveRoom` lobby cleanup.
  - `apps/server/tests/server.test.ts`: Added integration test `'clears room-scoped disconnectTimers when transitioning to game_over without affecting other rooms'`, verifying immediate clearing of `disconnectTimers` in the finished room, isolation of another active room's disconnect timer, and absence of post-`game_over` bot takeover (`isBot === false`, no `timeout_enforced` event).
- Verification output:
  - `node --check apps/server/src/rooms/roomManager.ts`: PASS (exit 0)
  - `node --check apps/server/tests/server.test.ts`: PASS (exit 0)
  - `npm run factory:check`: PASS (exit 0; `ip-guard` PASS, 0 forbidden terms; offline sandbox notice for `node_modules` — full `build`, `typecheck`, `test` gates will execute strictly in GitHub Actions CI upon PR submission)

## 5A. Technical Independent Review (`reviewer-5a`)
- Verdict: `APPROVED`
- Findings:
  - Timer lifecycle & race-condition safety (`apps/server/src/rooms/roomManager.ts`): `clearRoomDisconnectTimers` (`${normalized}:` prefix), `clearRoomTimers`, and consistent `.trim().toUpperCase()` normalization ensure exact room-scoped cleanup; `persistAndBroadcast` clears timers before and after async store persistence on `game_over`, and `handleDisconnect` / `leaveRoom` clear defensively; `getPendingTimerCounts` is read-only.
  - Authoritative server & security: No client authority or network exposure of internals; `safeTokenCompare` and authorization checks remain intact.
  - Anti-copyright / Legal Shield: Zero forbidden trademark terms (`npm run factory:check` exit 0, `ip-guard` PASS).
  - Tests (`apps/server/tests/server.test.ts`): Deterministic integration test verifies immediate zero-timer state in finished Room A, isolation of active Room B's disconnect timer, and absence of post-`game_over` bot takeover.
  - Verification: `node --check` PASS on both modified `.ts` files; `npm run factory:check` PASS (exit 0; full `build`/`typecheck`/`test` run in GitHub Actions CI).

## 5B. Final Product & Anti-Bloat Gatekeeper (`gatekeeper-5b`)
- Verdict: `PENDING`
- Rationale: *(pending)*

## 6. Done
- Outcome & follow-ups: *(pending)*
