# AGENTS.md — Metrópolis AI Software Factory

This repository is developed and maintained following the **Mastra AI Software Factory** approach:
- **Staged automation**: `Intake -> Triage -> Planning -> Building -> Review (Stage 5A + 5B) -> Done`
- **Context follows the task**: Decisions, plans, verification logs, and review verdicts live in `.factory/runs/` and Pull Requests.
- **Learning infrastructure**: Always read `.factory/LEARNINGS.md` before starting work and record new insights or failure modes.

## Non-Negotiable Architecture Rules
1. **Authoritative Server**: The client NEVER computes dice rolls, balances, rents, auctions, or rule validations. Clients send typed intents (`ROLL_DICE`, `BUY_PROPERTY`, `PLACE_BID`, etc.); the server validates and emits authoritative state snapshots/deltas.
2. **Pure Headless Engine**: `@metropolis/engine` has zero network, DOM, or database dependencies. It is 100% deterministic when given an injected RNG seed/provider.
3. **Legal Shield / Anti-Copyright**: Forbidden terms must never appear in code, UI copy, card text, tile names, or assets. Run `npm run ip-guard` to verify.
4. **32-Tile Board**: Perimeter of 32 tiles (`0..31`), 4 corners (`0, 8, 16, 24`), 7 tiles per side.
5. **Graceful Local Fallbacks**: Redis and PostgreSQL adapters must be used when configured via `REDIS_URL` / `DATABASE_URL`, with safe in-memory fallback repositories for zero-infra local dev and automated testing.

## Original Nomenclature Mapping
| Forbidden Term | Official Metrópolis Term |
| --- | --- |
| Monopoly | Metrópolis |
| Suerte / Chance | Eventos de Mercado |
| Caja de Comunidad / Community Chest | Fondo Cívico |
| Cárcel / Jail | Auditoría Fiscal / Detención |
| Parking Gratuito / Free Parking | Plaza Cívica |
| Estaciones / Railroad | Nodos de Transporte |
| Casas / Houses | Módulos |
| Hoteles / Hotels | Torres |

## Commands
- `npm run build` — Build all workspaces (`shared`, `engine`, `server`, `web`)
- `npm run typecheck` — Strict TypeScript check across all workspaces
- `npm test` — Run unit & integration test suites
- `npm run ip-guard` — Verify zero forbidden IP terms in source code
- `npm run factory:check` — Full strict verification harness (`./scripts/factory-check.sh --strict`)
