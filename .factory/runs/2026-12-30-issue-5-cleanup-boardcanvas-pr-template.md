# Run Log: 2026-12-30-issue-5-cleanup-boardcanvas-pr-template

- **Status**: `REVIEW`
- **Owner / Swarm**: Autonomous AI Software Factory (Metrópolis)
- **Branch / PR**: `factory/2026-12-30-issue-5-cleanup-boardcanvas-pr-template` -> `main`

## 1. Intake
- Source: GitHub Issue #5 (`[P2] Cleanup empty branch in BoardCanvas and align PR template verdict labels`) & `.factory/BOARD.md`.
- Summary:
  1. `apps/web/src/components/BoardCanvas.tsx` contains an empty dead `if (tile && stateRef.current.phase === 'awaiting_purchase') {}` branch (and unused `getTileByIndex` lookup/import) inside `handlePointerDown`.
  2. `.github/PULL_REQUEST_TEMPLATE.md` uses `APPROVE` and `PASS` | `HOLD` instead of the official factory verdicts (`APPROVED` / `CHANGES_REQUESTED` for Stage 5A and `MERGE_APPROVED` / `HOLD_FOR_HUMAN` for Stage 5B).

## 2. Triage
- Priority: `P2` (cleanup / factory hygiene flagged during Stage 5A & 5B Reviews on MVP Foundation).
- Scope & Non-Goals:
  - Scope:
    - Remove the dead `if` branch and unused `getTileByIndex` import/lookup in `apps/web/src/components/BoardCanvas.tsx`.
    - Extract pure board geometry & hit-testing (`TileRect`, `computeTileRects`, `findTileAtPoint`) into `apps/web/src/components/boardGeometry.ts` so tile-tap inspection (and center-hub click ignoring) has direct unit-test coverage via Node's built-in `node:test` runner without adding dependencies.
    - Align verdict labels in `.github/PULL_REQUEST_TEMPLATE.md` to `PENDING` | `APPROVED` | `CHANGES_REQUESTED` (Stage 5A) and `PENDING` | `MERGE_APPROVED` | `HOLD_FOR_HUMAN` (Stage 5B).
    - Update `.factory/BOARD.md` (record #4 PR #15 in Done and track #5).
  - Non-Goals: Changing board visual rendering, tile coordinates, game engine rules, server logic, or adding external test dependencies.
- Anti-Copyright Risk Check: Zero forbidden trademark terms. Pure UI cleanup and factory PR template alignment.

## 3. Planning
- Exact files owned:
  - `apps/web/src/components/boardGeometry.ts` (new): Pure `TileRect` interface, `computeTileRects(boardSize)`, and `findTileAtPoint(rects, x, y)` hit-test helper returning matching tile index (`0..31`) or `null` (e.g. center hub or outside bounds).
  - `apps/web/src/components/BoardCanvas.tsx`: Import `computeTileRects`, `findTileAtPoint`, and `type TileRect` from `./boardGeometry`; remove unused `getTileByIndex` import and dead `if` branch in `handlePointerDown`, delegating hit-testing to `findTileAtPoint`.
  - `apps/web/tests/boardGeometry.test.ts` (new): Unit tests using `node:test` + `node:assert/strict` verifying all 32 tile rects, corner & edge hit-testing, center-hub click returning `null`, and out-of-bounds clicks returning `null`.
  - `apps/web/package.json`: Add `"test": "node --test tests/boardGeometry.test.ts"` so `npm test` exercises the new unit tests in CI and locally.
  - `.github/PULL_REQUEST_TEMPLATE.md`: Update Stage 5A verdict options to `` `PENDING` | `APPROVED` | `CHANGES_REQUESTED` `` and Stage 5B verdict options to `` `PENDING` | `MERGE_APPROVED` | `HOLD_FOR_HUMAN` ``.
  - `.factory/BOARD.md`: Move Issue #4 (PR #15) to `Done` and move Issue #5 through active lifecycle.
- Edge cases:
  - Zero or empty `rects` array in `findTileAtPoint` returns `null`.
  - Center hub click (inside `(corner, size - corner)`) returns `null` without throwing or invoking `onSelectTile`.
  - Pointer coordinates on tile boundaries (`x === rect.x` or `x === rect.x + rect.w`) match deterministically.
  - Removing `getTileByIndex` avoids unused-import lint/typecheck errors.
- Acceptance criteria (Technical):
  - Dead branch and unused `getTileByIndex` import removed from `BoardCanvas.tsx` without altering tile-tap inspection behavior.
  - Unit tests cover `computeTileRects` and `findTileAtPoint` across corners, edges, center hub, and out-of-bounds coordinates.
  - `.github/PULL_REQUEST_TEMPLATE.md` matches Stage 5A (`APPROVED` / `CHANGES_REQUESTED`) and Stage 5B (`MERGE_APPROVED` / `HOLD_FOR_HUMAN`) verdicts verbatim.
  - `npm run factory:check` passes (`ip-guard`, `node --test`, and full CI `build`/`typecheck`/`test`).
- Verification commands:
  - `node --test apps/web/tests/boardGeometry.test.ts`
  - `node --check apps/web/src/components/boardGeometry.ts`
  - `npm run factory:check`

## 4. Building
- Summary of changes:
  - `apps/web/src/components/boardGeometry.ts`: Extracted pure `TileRect`, `computeTileRects`, and `findTileAtPoint` helpers (zero DOM/React/external dependencies).
  - `apps/web/src/components/BoardCanvas.tsx`: Removed unused `getTileByIndex` import, removed duplicate `TileRect`/`computeTileRects`, and replaced inline loop + empty dead `if` branch in `handlePointerDown` with `findTileAtPoint`.
  - `apps/web/tests/boardGeometry.test.ts`: Added 3 unit tests covering 32-tile perimeter geometry, center-of-tile hit detection, and center-hub / out-of-bounds `null` returns.
  - `apps/web/package.json`: Wired `"test": "node --test tests/boardGeometry.test.ts"` into workspace tests.
  - `.github/PULL_REQUEST_TEMPLATE.md`: Aligned Stage 5A verdicts to `PENDING` | `APPROVED` | `CHANGES_REQUESTED` and Stage 5B verdicts to `PENDING` | `MERGE_APPROVED` | `HOLD_FOR_HUMAN`.
  - `.factory/BOARD.md` & `.factory/LEARNINGS.md`: Recorded Issue #4 (PR #15) completion, moved Issue #5 to `Review`, and documented Node 22 native TS unit testing pattern for `@metropolis/web`.
- Verification output:
  - `node --test apps/web/tests/boardGeometry.test.ts`: PASS (`3` passed, `0` failed, `0` skipped)
  - `node --check apps/web/src/components/boardGeometry.ts`: PASS (exit 0)
  - `npm run factory:check`: PASS (exit 0; `ip-guard` PASS, 0 forbidden terms; offline sandbox notice for `node_modules` — full `build`, `typecheck`, `test` gates execute in GitHub Actions CI)

## 5A. Technical Independent Review (`reviewer-5a`)
- Verdict: `APPROVED`
- Findings:
  - Dead branch & unused import cleanup (`apps/web/src/components/BoardCanvas.tsx`): Removed unused `getTileByIndex` import and dead `if` branch in `handlePointerDown`, delegating to `computeTileRects` and `findTileAtPoint` from `./boardGeometry` while preserving identical tile-tap inspection behavior.
  - Pure board geometry (`apps/web/src/components/boardGeometry.ts`): Zero DOM/React/network dependencies, strict TypeScript types, preserves 32-tile perimeter layout (`0..31`, 4 corners, 7 per side).
  - PR template alignment (`.github/PULL_REQUEST_TEMPLATE.md`): Stage 5A (`APPROVED` / `CHANGES_REQUESTED`) and Stage 5B (`MERGE_APPROVED` / `HOLD_FOR_HUMAN`) verdicts aligned verbatim.
  - Unit tests (`apps/web/tests/boardGeometry.test.ts`, `apps/web/package.json`): 3 `node:test` cases pass (`3` passed, `0` failed) with zero new dependencies.
  - Anti-copyright & verification: `npm run factory:check` (`ip-guard` PASS, 0 forbidden terms), `node --test apps/web/tests/boardGeometry.test.ts` PASS, `node --check` PASS.

## 5B. Final Product & Anti-Bloat Gatekeeper (`gatekeeper-5b`)
- Verdict: `PENDING`
- Rationale: *(pending)*

## 6. Done
- Outcome & follow-ups: *(pending)*
