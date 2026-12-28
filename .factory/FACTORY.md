# Metrópolis — AI Software Factory

Operating model inspired by the [Mastra AI Software Factory](https://mastra.ai/articles/what-is-ai-software-factory) architecture.

## Core Principles
1. **Staged Automation**: Every task advances through explicit lifecycle stages with objective entry/exit gates.
2. **Context Follows the Task**: Requirements, design trade-offs, test outputs, and independent review findings are recorded in `.factory/runs/YYYY-MM-DD-<slug>.md` and linked to Pull Requests.
3. **Learning Infrastructure**: `.factory/LEARNINGS.md` preserves conventions, quirks, and lessons learned so future agent runs do not repeat mistakes.
4. **Independent Review Separation**: Authoring agents never self-approve. Stage 5A (`Independent PR Reviewer`) checks code, tests, security, and IP guard; Stage 5B (`Final Product & Anti-Bloat Gatekeeper`) verifies product alignment and zero bloat.

## Six Lifecycle Stages
```mermaid
flowchart LR
    I[1. Intake] --> T[2. Triage] --> P[3. Planning] --> B[4. Building] --> R[5. Review: 5A + 5B] --> D[6. Done]
```

## Swarm Roles (MVP Wave)
- **Coordinator**: Owns board state, architecture contracts, integration, and final delivery.
- **`engine-builder`**: `@metropolis/shared` & `@metropolis/engine` (deterministic 32-tile rules engine, bots, Gherkin DoD tests).
- **`server-builder`**: `@metropolis/server` (Socket.IO authoritative server, REST auth/health, Redis + PostgreSQL adapters with in-memory fallback, reconnect window).
- **`web-builder`**: `@metropolis/web` (React + Canvas 2D responsive board 360x640–4K, HUD, modals, PWA manifest/SW).
- **`mobile-ci-builder`**: Capacitor Android config, Docker Compose, GitHub Actions CI, verification harness, PR template.
- **`reviewer-5a`**: Independent technical, security, anti-copyright, and test reviewer.
- **`gatekeeper-5b`**: Final product & anti-bloat gatekeeper before push/merge.
