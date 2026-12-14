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

Cada escenario es un test automático y un comando del simulador (`npm run demo -- <nombre>`).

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
| `packages/shared` | Contrato cliente/servidor: tipos y esquemas Zod, QR, HLC |
| `apps/server`     | API Express 5 + TypeScript + PostgreSQL                  |
| `apps/simulator`  | Simulador: escenarios 1–8 y congreso parametrizable      |
| `postman/`        | Colección v2.1 y entorno para la demo manual             |
| `docs/`           | Plan por fases y decisiones de arquitectura (ADR)        |

## Cómo correrlo

Requisitos: Node ≥ 22 y Docker.

```bash
npm install
cp .env.example .env      # Postgres en localhost:5433
npm run db:up             # PostgreSQL 16 en Docker
npm run dev               # http://localhost:3000/health
```

Variables opcionales de `.env`: `WEB_ORIGIN` (p. ej. `http://localhost:5173`) activa CORS solo para ese origen (incluye preflight; expone `Idempotent-Replay`); sin ella no se emite ninguna cabecera CORS.

Comprobaciones (las mismas que corre el CI):

```bash
npm run lint && npm run typecheck && npm test
```

El test con BD real de `/health` solo corre si hay `DATABASE_URL` (en `.env` o en el entorno); si no, se omite.

## Demo

El simulador levanta el servidor **en proceso** contra una BD propia (`<db>_demo`, o `DEMO_DATABASE_URL`), con reloj virtual y HTTP real: es reproducible y no toca la BD de desarrollo. Necesita `npm run db:up` y `.env`.

```bash
npm run demo -- --list                 # los 8 escenarios
npm run demo -- congreso               # escenario 1 (2 000 asistentes, 4 puertas, 40 min offline)
npm run demo -- carrera                # escenario 6 (km 0, km 5 y meta; FLAGGED fuera de orden)
npm run demo -- all                    # los 8, con resumen; salida ≠ 0 si falla una expectativa
npm run demo -- taller --attendees 60 --capacity 50 --chaos drop-response

# Congreso parametrizable con caos (respuestas perdidas y relojes desfasados ±10 min)
npm run sim -- --gates 4 --attendees 2000 --offline 40 --batch 200 \
  --chaos drop-response,clock-skew --seed 1
```

Escenarios: `congreso`, `whatsapp`, `respuesta-perdida`, `reloj`, `reembolso`, `carrera`, `taller`, `tablet-robada`. Cada informe muestra escaneos enviados/aceptados/flagged/perdidos, reintentos e `Idempotent-Replay`, conflictos, ingresos por puerta y minuto (de `GET /events/:id/stats`) y expectativas ✓/✗; `--json` lo imprime en JSON. Los tests (`npm test`) corren los 8 escenarios en tamaño reducido contra la BD `_test`.

### Postman

Con el servidor en marcha (`npm run dev`, `ADMIN_KEY` y `PAIRING_KEY` en `.env`):

```bash
npm run postman:env    # siembra la BD de desarrollo y escribe postman/SyncPulse.local.postman_environment.json
```

Importa en Postman `postman/SyncPulse.postman_collection.json` y el entorno local (ignorado por git; `postman/SyncPulse.postman_environment.json` es la plantilla sin secretos) y ejecuta la colección en orden: salud, pareo, manifiesto, sync, **mismo lote repetido** (`Idempotent-Replay: true`), QR compartido en dos puertas, conflictos, resolución y estadísticas.

## Roadmap

| Fase | Qué construye                                                     | Estado   |
| ---- | ----------------------------------------------------------------- | -------- |
| 0    | Base del monorepo, `/health`, lint, tests                         | ✅ Hecha |
| 1    | Contrato compartido (Zod), firma QR Ed25519, HLC                  | ✅ Hecha |
| 2    | Modelo de datos (Drizzle), emparejado de dispositivos, manifiesto | ✅ Hecha |
| 3    | Sync idempotente (`POST /sync/scans`)                             | ✅ Hecha |
| 4    | Resolución de conflictos y políticas por evento                   | ✅ Hecha |
| 5    | Simulador de escenarios y estadísticas                            | ✅ Hecha |
| —    | Frontend React + IndexedDB + Service Worker                       | Después  |

Detalle y tareas: [`docs/PLAN.md`](docs/PLAN.md).

## Contribuir

Gitflow `main` → `dev` → `feature/*`, Conventional Commits y PR con CI en verde: ver [CONTRIBUTING.md](CONTRIBUTING.md).

## Licencia

[MIT](LICENSE) © 2026 Jose Guillermo Rodriguez Samcam
