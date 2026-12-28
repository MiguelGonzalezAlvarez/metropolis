# Metrópolis

[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![CI](https://github.com/MiguelGonzalezAlvarez/metropolis/actions/workflows/ci.yml/badge.svg)](.github/workflows/ci.yml)
[![IP Guard](https://img.shields.io/badge/Legal_Shield-ip--guard-0ea5e9)](scripts/ip-guard.mjs)
[![AI Software Factory](https://img.shields.io/badge/Workflow-Mastra_AI_Software_Factory-7c3aed)](.factory/FACTORY.md)

**Metrópolis** es un juego de mesa de economía cívica y estrategia multijugador (Navegador Web / PWA y APK Android vía Capacitor), diseñado desde cero con **servidor autoritativo**, **motor determinista puro** y **blindaje anti-copyright** verificado automáticamente en CI.

---

## ¿Qué es Metrópolis?

Un tablero perimetral moderno y acelerado de **32 casillas** (`0..31`: 4 esquinas + 7 casillas por lado), pensado para partidas ágiles en móvil (`360×640`) y escritorio (`4K`), con subastas automáticas obligatorias si se rechaza una compra, soporte de bots IA, ventana de reconexión de `120 s` y liquidación/bancarrota sin bloqueos.

### Diseño original y nomenclatura blindada (32 casillas)

Las mecánicas clásicas de compra/alquiler/subasta no son registrables por derechos de autor. Metrópolis utiliza identidad visual, paleta urbana y terminología 100% propia, validada en cada build mediante `npm run ip-guard`:

| Concepto genérico a evitar | Término oficial en Metrópolis |
| --- | --- |
| Juego base | **Metrópolis** |
| Casillas de azar | **Eventos de Mercado** |
| Casillas comunitarias | **Fondo Cívico** |
| Detención | **Auditoría Fiscal / Detención** |
| Esquina neutra | **Plaza Cívica** |
| Red de tránsito | **Nodos de Transporte** |
| Mejoras nivel 1–4 | **Módulos** |
| Mejora máxima | **Torres** |
| Moneda | **Créditos (`CR`)** |

---

## Arquitectura y Stack Tecnológico

```mermaid
flowchart LR
    WEB["@metropolis/web<br/>React + Canvas 2D + PWA/Capacitor"] -->|Socket.IO / REST| SRV["@metropolis/server<br/>Servidor Autoritativo"]
    SRV <--> ENG["@metropolis/engine<br/>Motor Puro Determinista + Bots"]
    WEB --> SHD["@metropolis/shared<br/>Tipos, Contratos y Protocolo"]
    SRV --> SHD
    ENG --> SHD
    SRV -.->|Opcional: REDIS_URL| REDIS[("Redis 7")]
    SRV -.->|Opcional: DATABASE_URL| PG[("PostgreSQL 16")]
```

| Capa / Workspace | Tecnologías | Responsabilidad |
| --- | --- | --- |
| `packages/shared` | TypeScript | Contratos de dominio, tipos de estado, intenciones y eventos |
| `packages/engine` | TypeScript puro | Motor headless determinista (tablero de 32 casillas, reglas, subastas, bancarrota, bots IA) |
| `apps/server` | Node.js 22, Socket.IO, Redis, PostgreSQL | Servidor autoritativo, salas, validación anti-trampas, reconexión (`120 s`) y fallback en memoria |
| `apps/web` | React, Canvas 2D, Vite, PWA, Capacitor | Cliente responsive (`360×640` a `4K`), HUD, modales de subasta/negociación y empaquetado Android |

---

## Inicio Rápido

### Requisitos
- **Node.js** `>= 22.0.0` y **npm** `>= 10.0.0`
- **Docker** (opcional, solo si deseas levantar Redis y PostgreSQL reales)

### 1. Modo local zero-infra (sin servicios externos)

El servidor incluye repositorios en memoria como fallback automático cuando no se definen `REDIS_URL` ni `DATABASE_URL`:

```bash
npm install
npm run build
npm run dev:server
```

En otra terminal, inicia el cliente web:

```bash
npm run dev:web
```

### 2. Modo con Redis y PostgreSQL (Docker Compose)

```bash
docker compose up -d redis postgres
```

Configura las variables de entorno al iniciar `@metropolis/server`:

```bash
REDIS_URL=redis://localhost:6379 \
DATABASE_URL=postgresql://metropolis:metropolis@localhost:5432/metropolis \
npm run dev:server
```

---

## Pruebas y Verificación

Ejecuta el harness estricto completo de la factoría:

```bash
npm run factory:check
```

Este comando ejecuta `./scripts/factory-check.sh --strict` y valida los 4 gates obligatorios en secuencia:

| Gate | Comando | Propósito |
| --- | --- | --- |
| `ip-guard` | `npm run ip-guard` | Verifica cero términos prohibidos en `packages/` y `apps/` |
| `typecheck` | `npm run typecheck` | Verificación estricta de TypeScript en todos los workspaces |
| `test` | `npm test` | Suites de pruebas unitarias y de integración |
| `build` | `npm run build` | Compilación completa de `shared`, `engine`, `server` y `web` |

---

## Flujo AI Software Factory

Este repositorio sigue el modelo operativo de la **Mastra AI Software Factory**, donde el contexto y las decisiones acompañan a cada tarea:

```mermaid
flowchart LR
    I[1. Intake] --> T[2. Triage] --> P[3. Planning] --> B[4. Building] --> R["5. Review (5A + 5B)"] --> D[6. Done]
```

- **Stage 5A (Technical Review):** revisión independiente de código, seguridad, pruebas y `ip-guard`.
- **Stage 5B (Product & Anti-Bloat Gatekeeper):** verificación de criterios de aceptación y cero bloat.

Artefactos de la factoría:
- [`AGENTS.md`](AGENTS.md) — Reglas no negociables y comandos.
- [`.factory/FACTORY.md`](.factory/FACTORY.md) — Modelo operativo y roles.
- [`.factory/BOARD.md`](.factory/BOARD.md) — Tablero de tareas.
- [`.factory/LEARNINGS.md`](.factory/LEARNINGS.md) — Aprendizajes acumulados y decisiones.
- [`.factory/runs/`](.factory/runs/) — Logs de ejecución por tarea.

---

## Documentación

- [Especificación Ejecutiva y Técnica (`docs/SPEC.md`)](docs/SPEC.md)
- [Guía de Compilación Android / APK vía Capacitor (`docs/ANDROID_BUILD.md`)](docs/ANDROID_BUILD.md)
- [Plantilla de Pull Request (`.github/PULL_REQUEST_TEMPLATE.md`)](.github/PULL_REQUEST_TEMPLATE.md)
- [Workflow de Integración Continua (`.github/workflows/ci.yml`)](.github/workflows/ci.yml)
