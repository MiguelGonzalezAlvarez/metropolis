## Resumen / Summary

<!-- Describe brevemente el objetivo del cambio y qué problema resuelve. -->

## Factory Run Log

- Run log: `.factory/runs/YYYY-MM-DD-<slug>.md`
- Etapa actual: `Building` / `Review (5A + 5B)`

## Checklist Anti-Copyright (Blindaje Legal)

- [ ] No se han introducido marcas registradas ni nomenclatura prohibida en código, UI, cartas o assets.
- [ ] Se utiliza exclusivamente la nomenclatura oficial de Metrópolis (`Eventos de Mercado`, `Fondo Cívico`, `Auditoría Fiscal / Detención`, `Plaza Cívica`, `Nodos de Transporte`, `Módulos`, `Torres`, `CR`).
- [ ] `npm run ip-guard` pasa sin violaciones.

## Salida de Verificación (`npm run factory:check`)

```text
# Pega aquí el resumen de ./scripts/factory-check.sh --strict
```

- [ ] `ip-guard` PASS
- [ ] `typecheck` PASS
- [ ] `test` PASS
- [ ] `build` PASS

## Veredicto Stage 5A — Technical Review

- Estado: `PENDING` | `APPROVED` | `CHANGES_REQUESTED`
- Revisor: `@reviewer-5a`
- Notas de arquitectura, seguridad y pruebas:
  - <!-- Autoridad de servidor, determinismo del motor, cobertura de tests, manejo de errores -->

## Veredicto Stage 5B — Final Product & Anti-Bloat Gatekeeper

- Estado: `PENDING` | `MERGE_APPROVED` | `HOLD_FOR_HUMAN`
- Gatekeeper: `@gatekeeper-5b`
- Notas de alineación de producto y cero bloat:
  - <!-- Criterios de aceptación de docs/SPEC.md, presupuesto de tamaño/rendimiento, sin dependencias innecesarias -->
