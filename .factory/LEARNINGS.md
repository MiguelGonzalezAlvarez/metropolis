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
