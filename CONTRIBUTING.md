# Cómo contribuir

## Ramas (Gitflow ligero)

```
main ← dev ← feature/* | fix/* | chore/*
```

- `main`: versiones estables. Solo recibe PR desde `dev`; cada merge lleva un tag `v0.x.0`.
- `dev`: integración. Toda rama de trabajo sale de `dev` y vuelve a `dev` por PR.
- `main` y `dev` están protegidas: solo se entra por PR con el CI en verde.

Las ramas se nombran por lo que construyen, no por número de fase:

| Tipo        | Ejemplos                                                                                                                                                                          |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `feature/*` | `feature/contrato-compartido`, `feature/firma-qr`, `feature/modelo-datos`, `feature/manifiesto`, `feature/sync-idempotente`, `feature/resolucion-conflictos`, `feature/simulador` |
| `fix/*`     | `fix/<qué-arregla>`, p. ej. `fix/replay-con-lote-vacio`                                                                                                                           |
| `chore/*`   | `chore/<qué>`, p. ej. `chore/flujo-de-trabajo`                                                                                                                                    |

## Flujo

```bash
git switch dev && git pull
git switch -c feature/firma-qr
# ... commits ...
npm run lint && npm run typecheck && npm test
git push -u origin feature/firma-qr   # y abre un PR hacia dev
```

Release: PR `dev` → `main`, merge y `git tag v0.x.0 && git push --tags`.

## Commits

[Conventional Commits](https://www.conventionalcommits.org/es/) en español: `feat:`, `fix:`, `chore:`, `test:`, `docs:`, `refactor:`.

```
feat: verificación Ed25519 del QR
fix: REPLAY cuando el scanId ya existe
```

## Antes de abrir el PR

- `npm run lint`, `npm run typecheck` y `npm test` en verde (Postgres con `npm run db:up`).
- `docs/PLAN.md` actualizado.
- Rellena la plantilla del PR (qué construye y qué escenario cubre).
