# Run Log: 2026-12-28-issue-2-persist-room-session-meta

- **Status**: `IN_PROGRESS`
- **Owner / Swarm**: Autonomous AI Software Factory (Metrópolis)
- **Branch / PR**: `factory/2026-12-28-issue-2-persist-room-session-meta` -> `main`

## 1. Intake
- Source: GitHub Issue #2 (`[P1] Persist RoomSessionMeta (sessionTokens, hostPlayerId) to Redis`) & `.factory/BOARD.md`.
- Summary: `RoomManager` keeps `RoomSessionMeta` (`hostPlayerId`, `sessionTokens`, `recordedMatch`) only in an in-memory `Map`, so players lose reconnect tokens and host ownership is lost if a room is reloaded after a server restart or handled across Redis-backed state.

## 2. Triage
- Priority: `P1` (High priority — hardening / correctness)
- Scope & Non-Goals:
  - Scope:
    - Export `RoomSessionMeta` using JSON-serializable `Record<string, string>` for `sessionTokens` in `apps/server/src/store/gameStore.ts`.
    - Extend `GameStore` (`InMemoryGameStore` and `RedisGameStore`) with `getMeta(roomCode)` and `setMeta(roomCode, meta, ttlSeconds?)`, deleting metadata on `delete(roomCode)`, keeping Redis key prefix `metropolis:room_meta:` distinct from `metropolis:room:` so `listRoomCodes()` is unaffected, and keeping the 24h TTL (`ROOM_TTL_SECONDS`) aligned.
    - Update `RoomManager` (`apps/server/src/rooms/roomManager.ts`) to hydrate `RoomSessionMeta` from `GameStore` on cache miss and persist mutations (`createRoom`, `joinRoom`, `kickPlayer`, `leaveRoom`, `recordMatchIfNeeded`).
    - Add unit and integration tests in `apps/server/tests/server.test.ts` covering `InMemoryGameStore` metadata save/reload/delete isolation, `RedisGameStore` key/TTL/serialization behavior via an injected mock client, and server restart reconnect + host ownership survival.
  - Non-Goals: Multi-node Socket.IO pub/sub adapter, ELO/matchmaking, or client UI changes.
- Anti-Copyright Risk Check: Zero forbidden trademark terms. Pure session-persistence hardening.

## 3. Planning
- Exact files owned:
  - `apps/server/src/store/gameStore.ts`: Define `RoomSessionMeta`, add `getMeta` / `setMeta` to `GameStore`, implement in `InMemoryGameStore` and `RedisGameStore` (with optional injected `Redis` client parameter for deterministic unit testing and `expire` sync on `set`), and delete both keys on `delete`.
  - `apps/server/src/rooms/roomManager.ts`: Use `RoomSessionMeta` from `gameStore.ts`, add `loadMeta` / `getOrCreateMeta` async helpers, hydrate cache on miss (`getRoomSummary`, `joinRoom`, `addBot`, `kickPlayer`, `leaveRoom`, `startGame`, `reconnectPlayer`, `handleDisconnect`, `persistAndBroadcast`, `recordMatchIfNeeded`), and persist meta changes to `store`.
  - `apps/server/tests/server.test.ts`: Add unit tests for `InMemoryGameStore` & `RedisGameStore` meta persistence/TTL/deletion and integration test simulating a server restart where a player reconnects (`game:reconnect` and `room:join` with `sessionToken`) and host ownership survives.
- Edge cases:
  - `JSON.parse` on corrupted/invalid Redis meta payload returns `null` safely and filters unsafe prototype keys (`__proto__`, `constructor`, `prototype`).
  - `RedisGameStore.listRoomCodes()` scans `metropolis:room:*`, which does not match `metropolis:room_meta:*`.
  - Direct `store.set(roomCode, state)` (e.g. in tests or turn updates) refreshes TTL of `metropolis:room_meta:<CODE>` without overwriting `RoomSessionMeta`.
  - `leaveRoom` deleting an empty room deletes both state and metadata from `store` and local cache.
  - `safeTokenCompare` continues to guard all token comparisons in constant time.
- Acceptance criteria (Technical):
  - Reconnect tokens and host ownership survive room cache reload from store.
  - Tests cover save/reload lifecycle in `InMemoryGameStore`, `RedisGameStore` key/TTL contract, and Socket.IO reconnect after server restart.
  - `npm run factory:check` passes (and GitHub Actions CI passes `ip-guard`, `build`, `typecheck`, `test`).
- Verification commands:
  - `node --check apps/server/src/store/gameStore.ts`
  - `node --check apps/server/src/rooms/roomManager.ts`
  - `node --check apps/server/tests/server.test.ts`
  - `npm run factory:check`

## 4. Building
- Summary of changes:
  - `apps/server/src/store/gameStore.ts`: Exported `RoomSessionMeta` (`hostPlayerId`, `sessionTokens: Record<string, string>`, `recordedMatch`). Extended `GameStore` with `getMeta` and `setMeta`. Implemented in `InMemoryGameStore` (cloned in-memory map, cleaned up on `delete`/`close`) and `RedisGameStore` (stored under `metropolis:room_meta:<CODE>` with `ROOM_TTL_SECONDS`, refreshed via `expire` on `set`, deleted alongside state on `delete`, safe JSON parsing filtering prototype-pollution keys, optional injected `Redis` client for unit testing).
  - `apps/server/src/rooms/roomManager.ts`: Replaced local `Map`-based `RoomSessionMeta` with store-backed hydration (`loadMeta` / `getOrCreateMeta`) and persisted mutations across `createRoom`, `joinRoom`, `kickPlayer`, `leaveRoom`, and `recordMatchIfNeeded`, plus hydrated cache in `getRoomSummary`, `addBot`, `startGame`, `reconnectPlayer`, `handleDisconnect`, and `persistAndBroadcast`.
  - `apps/server/tests/server.test.ts`: Added unit tests for `InMemoryGameStore` meta persistence/clone isolation/deletion, `RedisGameStore` key prefix/TTL/expire/corruption/deletion checks with a mock Redis client, and an integration test verifying reconnect (`game:reconnect` & `room:join` with `sessionToken`) and host ownership survival across simulated server restarts.
- Verification output:
  - `node --check apps/server/src/store/gameStore.ts`: PASS (exit 0)
  - `node --check apps/server/src/rooms/roomManager.ts`: PASS (exit 0)
  - `node --check apps/server/tests/server.test.ts`: PASS (exit 0)
  - `npm run factory:check`: PASS (`ip-guard` PASS, 0 forbidden terms; offline sandbox notice for `node_modules` — full `build`, `typecheck`, `test` gates will execute in GitHub Actions CI)

## 5A. Technical Independent Review (`reviewer-5a`)
- Verdict: `APPROVED`
- Findings:
  - Store & Redis contract (`apps/server/src/store/gameStore.ts`): `RoomSessionMeta` uses JSON-safe `Record<string, string>`, `InMemoryGameStore` isolates via `structuredClone` and cleans up on `delete`/`close`, and `RedisGameStore` persists under `metropolis:room_meta:<CODE>` with 24h TTL (`EX` + `expire` sync on `set`), dual-key deletion, `listRoomCodes()` isolation, and prototype-safe JSON parsing.
  - Hydration & persistence (`apps/server/src/rooms/roomManager.ts`): `loadMeta`/`getOrCreateMeta` hydrate on cache miss; mutations persist via `store.setMeta`; `reconnectPlayer` fails closed (`UNAUTHORIZED`) when metadata is missing.
  - Security & TS strictness: `safeTokenCompare` remains intact, host authorization preserved, zero forbidden IP terms (`npm run factory:check` exit 0, `node --check` exit 0).
  - Tests (`apps/server/tests/server.test.ts`): Covers `InMemoryGameStore`, `RedisGameStore` (mock client), and multi-restart Socket.IO reconnect & host ownership survival.

## 5B. Final Product & Anti-Bloat Gatekeeper (`gatekeeper-5b`)
- Verdict: `PENDING`
- Rationale: *(pending)*

## 6. Done
- Outcome & follow-ups: *(pending)*
