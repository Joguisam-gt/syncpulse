# SyncPulse

[![CI](https://github.com/mrDesing502/syncpulse/actions/workflows/ci.yml/badge.svg?branch=dev)](https://github.com/mrDesing502/syncpulse/actions/workflows/ci.yml)
[![Licencia: MIT](https://img.shields.io/badge/licencia-MIT-blue.svg)](LICENSE)

Check-in **offline-first** para congresos y carreras.

- **Problema:** en la hora pico de entrada la red colapsa y las puertas dejan de validar boletos.
- **Solución:** cada puerta valida el QR firmado y registra el acceso **sin conexión**, y luego sincroniza **lotes**.
- **Garantía:** el backend es **idempotente** (reintentar nunca duplica) y **resuelve conflictos** de forma determinista (el mismo QR en dos puertas offline).

## Cómo funciona

```mermaid
flowchart LR
  P["Puerta offline<br/>(verifica QR Ed25519)"] --> I[("IndexedDB<br/>log solo-anexar")]
  I --> L["Lote<br/>Idempotency-Key = batchId"]
  L -->|"al volver la red"| S["POST /api/v1/sync/scans"]
  S --> R{"Resolución<br/>HLC + desfase"}
  R -->|"ACCEPTED / REPLAY<br/>DUPLICATE_LOST / REJECTED"| P
  R -->|"FLAGGED"| C["Conflictos"]
  C --> V["Supervisor<br/>POST /conflicts/:id/resolve"]
```

Las decisiones de diseño están en [ADR 0001 — Offline-first con log de escaneos](docs/adr/0001-offline-first-log-de-escaneos.md).

## Escenarios

Cada escenario será un test automático y un comando del simulador.

| #   | Escenario                  | Qué pasa                                                      | Resultado esperado                         |
| --- | -------------------------- | ------------------------------------------------------------- | ------------------------------------------ |
| 1   | Congreso médico 7:45–8:30  | 2 000 asistentes, 4 puertas, Wi-Fi caído 40 min, lotes de 200 | 0 duplicados, 0 pérdidas                   |
| 2   | QR compartido por WhatsApp | Puerta A 8:02:10 y C 8:02:40, ambas offline                   | A `ACCEPTED`, C `FLAGGED`                  |
| 3   | Respuesta perdida          | La puerta reintenta el mismo lote 3 veces                     | Misma respuesta, sin duplicar              |
| 4   | Reloj desfasado            | Tablet 5 min atrasada                                         | La corrección HLC/desfase evita que gane   |
| 5   | Reembolso de último minuto | Boleto revocado tras descargar el manifiesto                  | `FLAGGED` (revocado tarde)                 |
| 6   | Carrera 10K sin cobertura  | Puntos km 0, km 5 y meta; llega a meta sin pasar por km 5     | `FLAGGED`; tiempos ordenados por HLC       |
| 7   | Taller con aforo 100       | Dos puertas admiten 108 personas                              | Sobreaforo detectado y quién entró tras él |
| 8   | Tablet robada              | Dispositivo revocado                                          | Lotes posteriores → `401`                  |

## Estructura del monorepo

| Paquete           | Qué es                                                   |
| ----------------- | -------------------------------------------------------- |
| `packages/shared` | Contrato cliente/servidor: tipos y esquemas Zod (Fase 1) |
| `apps/server`     | API Express 5 + TypeScript + PostgreSQL                  |
| `apps/simulator`  | CLI que reproduce los escenarios (esqueleto; Fase 5)     |
| `docs/`           | Plan por fases y decisiones de arquitectura (ADR)        |

## Cómo correrlo

Requisitos: Node ≥ 22 y Docker.

```bash
npm install
cp .env.example .env      # Postgres en localhost:5433
npm run db:up             # PostgreSQL 16 en Docker
npm run dev               # http://localhost:3000/health
```

Comprobaciones (las mismas que corre el CI):

```bash
npm run lint && npm run typecheck && npm test
```

El test con BD real de `/health` solo corre si hay `DATABASE_URL` (en `.env` o en el entorno); si no, se omite.

## Roadmap

| Fase | Qué construye                                                     | Estado       |
| ---- | ----------------------------------------------------------------- | ------------ |
| 0    | Base del monorepo, `/health`, lint, tests                         | ✅ Hecha     |
| 1    | Contrato compartido (Zod), firma QR Ed25519, HLC                  | ⏳ Siguiente |
| 2    | Modelo de datos (Drizzle), emparejado de dispositivos, manifiesto | Pendiente    |
| 3    | Sync idempotente (`POST /sync/scans`)                             | Pendiente    |
| 4    | Resolución de conflictos y políticas por evento                   | Pendiente    |
| 5    | Simulador de escenarios y estadísticas                            | Pendiente    |
| —    | Frontend React + IndexedDB + Service Worker                       | Después      |

Detalle y tareas: [`docs/PLAN.md`](docs/PLAN.md).

## Contribuir

Gitflow `main` → `dev` → `feature/*`, Conventional Commits y PR con CI en verde: ver [CONTRIBUTING.md](CONTRIBUTING.md).

## Licencia

[MIT](LICENSE) © 2026 Jose Guillermo Rodriguez Samcam
