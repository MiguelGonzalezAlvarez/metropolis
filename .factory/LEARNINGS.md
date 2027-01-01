# Metrópolis — Factory Learnings

Accumulated repository conventions, environment notes, and failure modes discovered during factory runs.

## Environment Notes (2026-12-28)
- Node.js `v22.23.5`, npm `12.2.2`, Java, Gradle, and Docker are installed in the dev VM.
- Using **npm workspaces** (`packages/*`, `apps/*`) keeps CI and Capacitor tooling straightforward without extra package manager bootstrapping.
- Swarm workers share the local workspace (`inherit` mode), so every parallel worker MUST have strictly disjoint directory ownership.

## Architecture Decisions
- **32-tile perimeter board**: 4 corners (`0, 8, 16, 24`) + 7 tiles per side = `32` tiles total, mapping cleanly onto a `9×9` CSS/Canvas grid for portrait mobile (`360×640`) through `4K`.
- **Anti-copyright guard**: `scripts/ip-guard.mjs` scans source files in `packages/` and `apps/` to block forbidden trademarks/terms automatically inside `factory:check` and GitHub Actions CI.
- **Zero-infra local testing**: `apps/server` uses Redis (`REDIS_URL`) and PostgreSQL (`DATABASE_URL`) adapters when present, and automatically falls back to in-memory implementations so tests and local previews run immediately with zero external services.
- **Currency**: Use `CR` (Créditos) everywhere instead of classic dollar bills.
- **Clean-checkout CI order**: Always run `npm run build` before `npm run typecheck` in CI and `scripts/factory-check.sh`, because `@metropolis/web` and `@metropolis/server` import declaration files from `@metropolis/shared/dist` and `@metropolis/engine/dist` (which do not exist on a fresh clone).
- **Offline sandbox resilience**: Devbox environments without open external internet block arbitrary npm registries; `scripts/factory-check.sh` detects absent `node_modules` and runs offline gates (`ip-guard`) locally while enforcing strict CI gates (`build`, `typecheck`, `test`) in GitHub Actions where `npm ci` runs.
- **Timing attack hardening**: `crypto.timingSafeEqual` throws `RangeError` if input buffers have unequal lengths. In `safeTokenCompare`, performing a self-comparison when buffer lengths differ preserves constant-time execution while safely returning `false`.
- **Redis session metadata persistence**: `RoomSessionMeta` uses a plain `Record<string, string>` for `sessionTokens` (since `Map` serializes to `{}` in JSON) and is stored under `metropolis:room_meta:<CODE>` rather than `metropolis:room:*` so `RedisGameStore.listRoomCodes()` `SCAN` results remain clean while sharing the same 24h TTL.
- **CORS & WebSocket origin hardening**: In Express `cors`, passing a single static string `origin` emits `Access-Control-Allow-Origin` unconditionally rather than validating the request `Origin`, and Socket.IO WebSocket upgrades bypass HTTP `cors` middleware unless `allowRequest` also inspects `req.headers.origin`. Use `createCorsOriginPolicy` (stripping trailing slashes without `new URL(...).origin` so `capacitor://localhost` is preserved) with callback validation and `allowRequest`.
- **Zero-dependency `@metropolis/web` unit tests**: Pure UI helpers (such as `apps/web/src/components/boardGeometry.ts`) can be unit-tested using Node 22's built-in `node --test` and native TypeScript type-stripping without adding `vitest`/`jsdom` dependencies to `apps/web`.
- **Optional `RoomSessionMeta` fields**: `RedisGameStore.getMeta` must omit optional fields (such as `playerKeys`) when absent in serialized JSON so legacy metadata round-trips preserve exact equality.
- **SonarCloud PR security gate**: Avoid `Math.random()` for client/session identifiers (`playerKey`); use `crypto.randomUUID()` / `crypto.getRandomValues()` so SonarCloud Security Rating stays `A`.
- **Nullable round-interval config semantics**: Optional `RoomConfig` interval fields (`globalEventsEveryRounds`, `tournamentEliminationEveryRounds`) distinguish `undefined` (apply mode default) from explicit `null` (disabled); both `createGameState` and `advanceTurn` must check `=== undefined` rather than `??` so explicit `null` is honored consistently across `@metropolis/engine` and `RoomManager`.
- **24h async room TTL & disconnect semantics**: Because default `ROOM_TTL_SECONDS` is 24h (86,400s), 24h async rooms (`turnTimeoutMs = 86_400_000`) must use an extended Redis TTL (`ASYNC_ROOM_TTL_SECONDS`, 7 days) on both state and metadata, skip the 120s disconnect bot-takeover timer (relying on persisted `turnDeadlineAt` instead), and persist `asyncMode` on client `StoredSession` so players can return hours later to resume.
