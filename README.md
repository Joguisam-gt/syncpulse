# SyncPulse

Plataforma de check-in **offline-first** para congresos y carreras: cada puerta (tablet/teléfono) valida y registra accesos sin conexión y luego sincroniza lotes con un backend **idempotente** que **resuelve conflictos** (p. ej., el mismo QR escaneado en dos puertas offline).

## Estructura

| Paquete           | Qué es                                          |
| ----------------- | ----------------------------------------------- |
| `packages/shared` | Tipos y (desde Fase 1) esquemas Zod compartidos |
| `apps/server`     | API Express 5 + TypeScript + PostgreSQL         |
| `apps/simulator`  | CLI de escenarios (esqueleto; Fase 5)           |

## Arranque

Requisitos: Node ≥ 22, Docker.

```bash
npm install
cp .env.example .env      # Postgres en localhost:5433
npm run db:up             # PostgreSQL 16 en Docker
npm run dev               # http://localhost:3000/health
```

## Comandos

`npm run dev` · `build` · `typecheck` · `lint` · `format` · `test` · `db:up` · `db:down`

El test con BD real de `/health` solo corre si hay `DATABASE_URL` (en `.env` o el entorno); si no, se omite.

Plan y estado: [`docs/PLAN.md`](docs/PLAN.md).
