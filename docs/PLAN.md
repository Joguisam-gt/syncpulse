# SyncPulse — Plan

## Objetivo

En congresos y carreras la señal colapsa justo en la hora pico de entrada. SyncPulse permite que cada puerta valide y registre accesos **sin conexión** y luego sincronice **lotes** con un backend **idempotente** que **resuelve conflictos** (mismo QR en dos puertas offline). Primero backend + simulador de escenarios; frontend después.

## Ideas clave del diseño

1. QR firmado (Ed25519): `ticketId`, `eventId`, `zona` + firma; verificación offline con clave pública.
2. Manifiesto incremental `GET /events/:id/manifest?since=cursor` (válidos/revocados).
3. Escaneos solo-anexar: `scanId` (UUID v7 del dispositivo), `deviceId`, `gateId`, `ticketId`, `scannedAt`, `hlc`.
4. Idempotencia: por lote (`Idempotency-Key = batchId`, respuesta guardada) y por escaneo (`scanId` PK).
5. Conflictos deterministas: gana menor `hlc` corregido por desfase. Resultados: `ACCEPTED`, `REPLAY`, `DUPLICATE_LOST`, `REJECTED`, `FLAGGED` (crea conflicto para supervisor).
6. Políticas por evento: entrada única, entrada/salida, checkpoints ordenados, aforo por sala.
7. Dispositivos con token revocable.

## Endpoints (v1)

`POST /api/v1/devices/pair` · `GET /api/v1/events/:id/manifest?since=` · `POST /api/v1/sync/scans` · `GET /api/v1/events/:id/conflicts` · `POST /api/v1/conflicts/:id/resolve` · `GET /api/v1/events/:id/stats` · `GET /health`

## Escenarios (cada uno = test + comando del simulador)

1. **Congreso médico 7:45–8:30**: 2 000 asistentes, 4 puertas, Wi-Fi caído 40 min, lotes de 200 → 0 duplicados, 0 pérdidas.
2. **QR compartido por WhatsApp**: Puerta A 8:02:10 y C 8:02:40 offline → A gana, C `FLAGGED`.
3. **Respuesta perdida**: la puerta reintenta 3 veces → misma respuesta, sin duplicar.
4. **Reloj desfasado**: tablet 5 min atrasada → la corrección por desfase/HLC evita que gane injustamente.
5. **Reembolso de último minuto**: revocado tras descargar manifiesto → `FLAGGED` (revocado tarde).
6. **Carrera 10K sin cobertura**: km 0, 5 y meta; meta sin km 5 → `FLAGGED`; tiempos ordenados por HLC.
7. **Taller aforo 100**: dos puertas admiten 108 → sobreaforo y quién entró tras el límite.
8. **Tablet robada**: dispositivo revocado → lotes posteriores 401.

## Flujo de trabajo (Gitflow)

- `main` ← `dev` ← `feature/*` | `fix/*` | `chore/*`. Toda rama sale de `dev` y vuelve a `dev` por PR; `dev` pasa a `main` por PR al cerrar un bloque estable, con tag `v0.x.0`.
- `main` y `dev` protegidas: solo PR con CI en verde (`.github/workflows/ci.yml`: lint, typecheck, test con Postgres).
- Ramas nombradas por lo que construyen; Conventional Commits en español, sin atribución a herramientas. Detalle en `CONTRIBUTING.md`.
- Rama sugerida por fase pendiente:

| Fase                    | Rama                                                                 |
| ----------------------- | -------------------------------------------------------------------- |
| 1 — Contrato            | `feature/contrato-compartido` (Zod, HLC), `feature/firma-qr`         |
| 2 — Modelo/manifiesto   | `feature/modelo-datos`, `feature/manifiesto`                         |
| 3 — Sync                | `feature/sync-idempotente`                                           |
| 4 — Conflictos          | `feature/resolucion-conflictos`                                      |
| 5 — Simulador           | `feature/simulador`                                                  |
| 6 — Backend para la web | `feature/manifiesto-puerta` (el frontend va en `syncpulse_frontend`) |

### Flujo de trabajo — tareas

- [x] `CLAUDE.md` fuera del repo (`.gitignore` + amend del commit inicial); `.env` nunca commiteado
- [x] Ramas `dev` (desde `main`) y `chore/flujo-de-trabajo` (desde `dev`)
- [x] CI GitHub Actions (Node 22, Postgres 16 como servicio) + plantilla de PR
- [x] `CONTRIBUTING.md`, `LICENSE` (MIT), ADR 0001, README con diagrama, escenarios y roadmap
- [x] Crear repo remoto (`mrDesing502/syncpulse`, renombrado a `mrDesing502/syncpulse_backend` el 2026-12-14), push de `main`/`dev`, proteger ramas; cambiar `OWNER` en el badge del README; PR `chore/flujo-de-trabajo` → `dev`

## Fases

### Fase 0 — Base

- [x] Repo git propio en `~/Desktop/syncpulse` (rama `main`)
- [x] Monorepo npm workspaces: `packages/shared`, `apps/server`, `apps/simulator` (esqueleto)
- [x] `tsconfig.base.json` estricto + tsconfig por paquete con project references
- [x] ESLint flat (typescript-eslint strictTypeChecked) + Prettier
- [x] `docker-compose.yml` Postgres 16 (puerto host 5433) + `.env.example` + `.gitignore`
- [x] Servidor Express 5: `createApp`, helmet, `express.json({ limit: "1mb" })`, 404 y errores en JSON
- [x] `GET /health` con `SELECT 1` → 200 `db:"up"` / 503 `db:"down"`
- [x] `packages/shared` exporta `API_VERSION = "v1"`
- [x] Vitest + Supertest: tests con BD simulada + test con BD real (se omite sin `DATABASE_URL`)
- [x] Scripts raíz `dev`, `build`, `test`, `lint`, `typecheck`, `db:up`
- [x] README, `CLAUDE.md` (local, no versionado), este plan

### Fase 1 — Contrato compartido

- [x] Añadir Zod a `packages/shared`
- [x] Esquema `ScanRecord` (scanId UUID v7, deviceId, gateId, ticketId, scannedAt, hlc) + tests
- [x] Esquema `SyncBatch` (batchId, deviceId, clock info, scans[]) + tests
- [x] Esquema `ScanResult` (scanId + `ACCEPTED|REPLAY|DUPLICATE_LOST|REJECTED|FLAGGED` + motivo) + tests
- [x] Esquema `Manifest` (tickets válidos/revocados + cursor) + tests
- [x] Formato del payload QR (`ticketId`, `eventId`, `zona`) y codificación
- [x] Firma y verificación Ed25519 del QR (node:crypto / WebCrypto) + tests (válido, alterado, clave errónea)
- [x] Utilidad HLC (tick/receive/compare) + tests
- [x] Middleware de validación Zod en el servidor (400 con detalles)

### Fase 2 — Modelo y manifiesto

- [x] Drizzle ORM + drizzle-kit configurados contra Postgres de Docker
- [x] Tablas `events`, `gates`, `devices`, `tickets`
- [x] Tablas `scans` (PK `scan_id`), `checkins` (UNIQUE por boleto/política), `conflicts`, `idempotency_keys`
- [x] Migraciones versionadas + script `db:migrate`
- [x] Seed reproducible (evento, puertas, dispositivos, boletos firmados) + script `db:seed`
- [x] `POST /api/v1/devices/pair` → token de dispositivo
- [x] Auth por token de dispositivo (middleware) + revocación
- [x] `GET /api/v1/events/:id/manifest?since=` con cursor incremental + tests
- [x] Helper de tests de integración (BD limpia por test/suite)

### Fase 3 — Sync idempotente

- [x] `POST /api/v1/sync/scans` valida `SyncBatch` y procesa en una transacción
- [x] Idempotencia por lote: `Idempotency-Key` guarda y devuelve la misma respuesta
- [x] Idempotencia por escaneo: `scanId` repetido → `REPLAY`
- [x] Validación de firma/zona/revocación → `REJECTED`
- [x] Test escenario 1 (congreso: 2 000 asistentes, 4 puertas, lotes de 200, 0 duplicados/pérdidas)
- [x] Test escenario 3 (respuesta perdida, 3 reintentos, respuesta idéntica)

### Fase 4 — Conflictos y políticas

- [x] Migración: `devices.clock_offset_ms/clock_synced_at`, `scans.clock_offset_ms/corrected_hlc`, `checkins.corrected_hlc`, `events.duplicate_window_s`, `gates.direction`, `conflicts.dedupe_key` (+ UNIQUE)
- [x] Medición de desfase del reloj por dispositivo en cada sync (`now` inyectable; |desfase| > 24 h → 400)
- [x] Motor puro `resolveTicket` / `resolveCapacity` (`src/conflicts/engine.ts`) + tests unitarios (orden de llegada no cambia el resultado)
- [x] Sync recalcula por boleto afectado (locks consultivos) y reescribe `checkins`, estados de `scans` y `conflicts`
- [x] Ganador único por boleto: menor HLC corregido (`ACCEPTED` / `DUPLICATE_LOST`)
- [x] `FLAGGED` + registro en `conflicts` (puertas distintas < N s, revocado tarde, fuera de orden, aforo)
- [x] Políticas por evento: entrada única, entrada/salida, checkpoints ordenados, aforo por sala
- [x] Esquemas shared `Conflict`, `ConflictList`, `ResolveConflictRequest`
- [x] `GET /api/v1/events/:id/conflicts` y `POST /api/v1/conflicts/:id/resolve` (auth `ADMIN_KEY`)
- [x] Tests escenarios 2, 4, 5, 6, 7 y 8 (+ escenarios 1 y 3 siguen en verde)

#### Diseño Fase 4

- **Desfase**: en cada lote `offsetMs = now() − deviceTime` (latencia ignorada; se asume constante desde el escaneo). Se guarda en `devices` (último) y en cada `scans.clock_offset_ms`. `createApp({ now? })` para tests. |offset| > 24 h → 400 `clock_skew_too_large`.
- **HLC corregido**: `formatHlc({ wallMs: max(0, hlc.wallMs + offsetMs), counter, nodeId })` → `corrected_hlc` (string ordenable). Todo orden de conflictos usa `corrected_hlc`; su `wallMs` es la «hora corregida».
- **Recalcular, no parchear**: por cada boleto válido tocado por el lote se cargan **todos** sus escaneos válidos y se recalcula de forma determinista (función pura): el resultado no depende del orden de llegada. Consecuencia aceptada: un escaneo que ya respondió `ACCEPTED` puede pasar a `DUPLICATE_LOST`/`FLAGGED` si llega tarde uno anterior; `REPLAY` devuelve el estado vigente.
- **Escaneos candidatos**: los que pasan la validación de Fase 3 (firma, puerta, boleto, zona). `REJECTED` nunca se recalcula. Revocado deja de ser `REJECTED`: se decide en el motor.
- **Reglas del motor por boleto** (escaneos ordenados por `corrected_hlc`):
  - Revocado y hora corregida ≥ `revoked_at` → `FLAGGED revoked_late` (no gana, conflicto). Antes de la revocación → cuenta como válido.
  - `single_entry` / `capacity`: el primero gana (`ACCEPTED`, checkin slot `entry`). Los siguientes: puerta distinta del ganador y diferencia < `duplicate_window_s` (def. 120) → `FLAGGED duplicate_gate` (conflicto con [ganador, este]); si no → `DUPLICATE_LOST`.
  - `entry_exit`: `gates.direction` (`in`|`out`, null = `in`); estado inicial fuera. `in` estando fuera → `ACCEPTED` slot `in:<n>`; `in` estando dentro → regla de duplicado anterior respecto a la última entrada; `out` estando dentro → `ACCEPTED` slot `out:<n>`; `out` estando fuera → `FLAGGED out_of_order`.
  - `checkpoints`: puerta sin `checkpoint_order` → `REJECTED not_checkpoint` (en validación). Por orden k el primero gana (slot `checkpoint:<k>`), los demás `DUPLICATE_LOST`. El ganador de k queda `FLAGGED out_of_order` (conserva checkin, su tiempo cuenta) si algún orden j<k del evento no tiene ganador o su ganador tiene `corrected_hlc` mayor.
  - `capacity` (además): por sala (`gate.zone ?? gate.id`, límite = menor `gates.capacity` no nulo de la sala) y global (`events.capacity`), checkins ordenados por `corrected_hlc`; posición > límite → `FLAGGED over_capacity` (conserva checkin: entró; conflicto por escaneo).
- **Escritura**: por boleto afectado se borran y reinsertan sus `checkins`, se actualizan los `scans.status/reason` que cambien. Conflictos con `dedupe_key` (`<kind>:<ticketId>:<scanIds ordenados>`): se borran los `open` del ámbito que ya no se deriven, se insertan los nuevos `ON CONFLICT DO NOTHING`; los `resolved` no se tocan ni se recrean.
- **Concurrencia**: tras el lock del lote, `pg_advisory_xact_lock` por boleto (`hashtextextended(eventId||':'||ticketId)`) en orden ascendente; en política `capacity` un único lock por evento en su lugar.
- **Supervisor**: `ADMIN_KEY` (env, `createApp({ adminKey })`), `Authorization: Bearer <ADMIN_KEY>` con comparación en tiempo constante; sin clave → 503 `admin_disabled`, mala → 401. `GET /events/:id/conflicts?status=open|resolved|all` (def. `open`) devuelve conflictos con sus escaneos (`scanId, gateId, deviceId, scannedAt, correctedHlc, status`). `POST /conflicts/:id/resolve` `{ decision: "approve"|"deny", note? }` → 200 con el conflicto; 404 si no existe; 409 `already_resolved`. Resolver solo registra la decisión (`resolution` jsonb + `resolved_at`); no cambia checkins.
- **Escenario 8**: dispositivo revocado → 401 en lotes posteriores (ya lo da `deviceAuth`; solo test).

### Fase 5 — Simulador y reporte

- [x] Esquema shared `EventStats` + tests
- [x] `GET /api/v1/events/:id/stats` (auth `ADMIN_KEY`; ingresos por puerta/minuto, pendientes) + tests
- [x] `apps/server` expone una API de librería (`src/lib.ts`, export `development` → `src/`) para el simulador
- [x] Simulador: fixtures flexibles, mundo en proceso (BD `<db>_demo`, reloj virtual, HTTP real en puerto 0), dispositivo virtual con cola offline, lotes, HLC y caos
- [x] CLI `npm run sim -- --gates --attendees --offline --batch --chaos drop-response,clock-skew --seed`
- [x] Escenarios 1–8 como `npm run demo -- <nombre>|all|--list` con reporte final y expectativas (salida ≠ 0 si falla alguna)
- [x] Test `apps/simulator/test/demo.test.ts`: los 8 escenarios (tamaño reducido) en verde contra la BD de tests
- [x] Colección y entorno de Postman (`postman/`) + script que genera el entorno con QR válidos
- [x] README: sección «Demo» con los comandos

#### Diseño Fase 5

- **Stats** (`GET /api/v1/events/:id/stats`, auth `ADMIN_KEY` igual que conflictos; evento desconocido → 404 `event_not_found`). Esquema `EventStatsSchema` en `packages/shared/src/stats.ts`:
  `{ eventId, policy, generatedAt, tickets: { total, valid, revoked, admitted, pending }, scans: { total, byStatus: Record<ScanStatus, number> }, checkins: number, conflicts: { open, resolved, byKind: Record<ConflictKind, number> }, capacity: { event: number|null, inside: number|null }, gates: [{ gateId, name, direction, accepted, flagged, duplicateLost, rejected, perMinute: [{ minute (ISO, inicio del minuto), count }] }], devices: [{ deviceId, gateId, revoked, lastSyncAt|null, clockOffsetMs|null }] }`.
  `admitted` = boletos distintos con ≥1 checkin; `pending` = boletos no revocados sin checkin. `perMinute` cuenta checkins de la puerta por minuto de **hora corregida** (`wallMs` de `checkins.corrected_hlc`), orden ascendente, sin minutos vacíos. `inside` solo en `entry_exit` (entradas − salidas), si no `null`. Todos los contadores salen de SQL agregado (sin cargar filas por escaneo).
- **Librería del servidor**: `apps/server/src/lib.ts` reexporta `createApp`, `createDb`, `createPool`, `runMigrations`, `schema`, `hashToken`, `seedTicketId`…; `apps/server/package.json` gana `exports` (`development` → `src/lib.ts`, `default` → `dist/lib.js`) y una ruta exportada a la carpeta `drizzle/` (o una función `migrationsFolder()`). El simulador depende de `@syncpulse/server` y referencia su tsconfig.
- **Mundo en proceso** (`apps/simulator/src/world.ts`): BD `DEMO_DATABASE_URL` o `<DATABASE_URL>_demo` (se crea y migra si falta; TRUNCATE al empezar cada escenario). `createApp({ db, orm, adminKey, now })` con **reloj virtual** (`now = () => new Date(virtualMs)`) y `listen(0)`: el simulador habla HTTP real con `fetch`. Así cada ejecución es reproducible y no pisa la BD de desarrollo.
- **Fixtures** (`fixtures.ts`): crean evento (política, aforo, ventana), N puertas (`gate-1..N`, zona, `direction`, `checkpoint_order`, `capacity`), un dispositivo por puerta (token aleatorio, se guarda el hash) y M boletos firmados con un par Ed25519 efímero. No reutilizan `seedDatabase` (IDs fijos, 3 puertas).
- **Dispositivo virtual** (`device.ts`): reloj local = virtual − `skewMs`; HLC con `tick` de shared; cola local de escaneos; ventanas offline `[desde, hasta)`; sincroniza cuando hay red en lotes de `batchSize` (`Idempotency-Key = batchId`). Caos `drop-response`: el servidor procesa pero el dispositivo «pierde» la respuesta con probabilidad p y reintenta el mismo lote (hasta 3) → debe recibir respuesta idéntica con `Idempotent-Replay: true`. Caos `clock-skew`: desfase aleatorio por dispositivo (±10 min) salvo el que fije el escenario.
- **Motor de simulación**: eventos discretos ordenados por tiempo virtual (llegadas de asistentes por puerta con PRNG `mulberry32(seed)`, intentos de sync cada `syncEveryS`, fin de offline). Sin `setTimeout` real.
- **Reporte** (`report.ts`): totales enviados/aceptados/flagged/perdidos/rechazados, reintentos y replays, conflictos por tipo, ingresos por puerta/minuto (desde `/stats`) y lista de **expectativas** ✓/✗. Invariantes en todo run: 0 escaneos perdidos (todo `scanId` enviado aparece en la respuesta y en `scans`), 0 admisiones dobles (`admitted` ≤ boletos y un checkin por boleto/slot), reintentos idénticos. `--json` imprime el reporte como JSON. Código de salida 1 si falla una expectativa.
- **Escenarios** (`scenarios/*.ts`, cada uno `{ name, description, defaults, run(world) → expectations }`): `congreso` (1), `whatsapp` (2), `respuesta-perdida` (3), `reloj` (4), `reembolso` (5), `carrera` (6), `taller` (7), `tablet-robada` (8). Parámetros de tamaño sobreescribibles (`--attendees`, `--gates`…); el test los corre reducidos.
- **CLI** con `node:util parseArgs`: `npm run sim -- [opciones]` (congreso genérico parametrizable) y `npm run demo -- <escenario>|all|--list`.
- **Postman**: `postman/SyncPulse.postman_collection.json` (v2.1) con health, pair, manifest, sync, sync repetido (mismo `Idempotency-Key` → `Idempotent-Replay`), conflicts, resolve y stats, con tests de estado; `scanId` UUID v7 generado en pre-request. `npm run postman:env` escribe `postman/SyncPulse.local.postman_environment.json` (ignorado en git) con `baseUrl`, token de seed, `adminKey` y QR válidos del seed; se versiona una plantilla sin secretos.

### Fase 6 — Frontend: PWA de puerta + panel de supervisor

> **Decisión (2026-12-14):** el frontend vive en un repo aparte (`mrDesing502/syncpulse_frontend`, por crear), igual que en los otros proyectos del usuario (`X_Backend` / `X_frontend`). Este repo es `syncpulse_backend` y solo hace el bloque 6.0. Los bloques 6.1–6.4 quedan aquí como diseño de referencia para el repo de frontend; donde dicen `apps/web` o «en el monorepo», leer «en el repo de frontend». Pendiente: cómo consume el frontend `@syncpulse/shared` (paquete publicado en GitHub Packages, submódulo/copia generada o `npm install` desde git); decidirlo al crear ese repo.

Objetivo: una puerta real en el navegador (móvil/tablet) que parea, descarga el manifiesto, escanea y valida **sin red**, encola y sincroniza lotes idempotentes; y un panel de supervisor con stats en vivo y resolución de conflictos. Todo usando `packages/shared` (esquemas, `verifyQr`, HLC).

**6.0 — Backend: lo que la puerta necesita** (`feature/manifiesto-puerta`, apilada sobre `feature/simulador` hasta que se fusione el PR #9)

- [x] `uuidv7()` en shared con `globalThis.crypto.getRandomValues` (Node y navegador) + tests; el simulador y el helper de tests del servidor lo reutilizan
- [x] `ManifestSchema` gana `publicKey` (clave Ed25519 cruda base64url), `policy` y `gate` (`{ gateId, zone|null, direction } | null`, la puerta del dispositivo autenticado); servidor, simulador y colección de Postman al día + tests
- [x] CORS opcional en el servidor (`WEB_ORIGIN`; sin variable, sin CORS) para servir la web desde otro origen; en desarrollo se usa el proxy de Vite

**6.1 — Base de `apps/web`** (`feature/web-puerta`)

- [ ] Workspace `@syncpulse/web`: Vite 8 + React 19 + TS estricto + Tailwind v4; proxy `/api` → `http://localhost:3000`; `npm run web` en la raíz
- [ ] Integración en el monorepo: referencia en `tsconfig.json`, ESLint (react-hooks), Vitest (`apps/web/test`, entorno `jsdom` solo para web) y CI en verde
- [ ] Rutas `/puerta` y `/supervisor` (React Router) con layout mínimo

**6.2 — Puerta offline** (`feature/web-puerta`)

- [ ] Dexie (`db.ts`): `device` (fila única: deviceId, eventId, gateId, token, publicKey, policy, gate, cursor, hlc), `tickets` (ticketId PK, zona, status), `scans` (scanId PK, record, veredicto local, estado `pending|sending|synced`, resultado del servidor), `batches` (batchId PK, scanIds, cuerpo exacto, intentos) + tests con `fake-indexeddb`
- [ ] Pantalla de pareo: URL base, `pairingKey`, `eventId`, `gateId`, nombre → guarda token en Dexie (nunca en localStorage); botón «desparear» borra todo
- [ ] Manifiesto: descarga incremental con `since=cursor` al parear, al volver la red y cada 60 s; aplica altas/revocaciones en `tickets`
- [ ] Validación local pura (`verdict.ts`): `verifyQr` → firma/evento; boleto desconocido, revocado, otra zona (si `gate.zone`), ya escaneado en esta puerta → veredicto `OK | YA_ESCANEADO | REVOCADO | QR_INVALIDO | OTRA_ZONA | DESCONOCIDO` + tests
- [ ] Escaneo: cámara con `BarcodeDetector` nativo y respaldo `@zxing/browser` (carga diferida) + campo manual «pegar QR» (demo y tests); pantalla completa verde/ámbar/rojo con sonido/vibración; todo escaneo se guarda (también los rechazados localmente, el servidor decide)
- [ ] `ScanRecord` con `uuidv7()`, `scannedAt` local y HLC (`tick` de shared, persistido en `device`)
- [ ] Sync (`sync.ts`): con red, arma lotes ≤ 200 de `pending`, **persiste el lote antes de enviarlo** (mismo `batchId` y cuerpo en cada reintento, para no provocar 422), `Idempotency-Key = batchId`, reintento con backoff ante error de red/5xx, aplica `results` a `scans`; 401 → «dispositivo revocado» y detiene el sync + tests con `fetch` simulado (incluye respuesta perdida → reintento → `Idempotent-Replay`)
- [ ] Barra de estado: online/offline, pendientes, último sync, contador de `FLAGGED`/`DUPLICATE_LOST` devueltos por el servidor
- [ ] Service Worker (`vite-plugin-pwa` si es compatible con Vite 8; si no, SW propio que precachea el build): la app abre sin red; la API nunca se cachea (los datos viven en Dexie); manifest PWA instalable

**6.3 — Panel de supervisor** (`feature/web-supervisor`, desde `dev` con el PR #9 fusionado)

- [ ] Acceso con `ADMIN_KEY` + `eventId` (en `sessionStorage`); 401 vuelve al acceso
- [ ] Stats con sondeo cada 5 s (`EventStatsSchema`): KPIs (admitidos, pendientes, flagged, conflictos abiertos, dentro/aforo), tabla por puerta, ingresos por minuto (barras SVG propias, sin librería), dispositivos con último sync y desfase de reloj
- [ ] Conflictos abiertos: lista con tipo y escaneos implicados (puerta, hora corregida, HLC) y acciones aprobar/denegar con nota (`ResolveConflictRequestSchema`)
- [ ] Tests de componentes clave (Testing Library) con respuestas de los esquemas de shared

**6.4 — Cierre**

- [ ] E2E Playwright: servidor + seed reales; parear `gate-a`, cortar red (`context.setOffline`), escanear 3 QR del seed (uno repetido), volver a la red → 2 `ACCEPTED`, 1 duplicado local; el panel muestra 2 admitidos
- [ ] README: sección «Frontend» (cómo abrir puerta y supervisor, usar QR del seed con `npm run postman:env`) y captura; `docs/PLAN.md` al día

#### Diseño Fase 6

- **Fuente de verdad**: el servidor decide (`ACCEPTED`/`FLAGGED`…); el veredicto local solo sirve para dejar pasar o no en el momento. Un veredicto local `OK` puede volver como `DUPLICATE_LOST`/`FLAGGED` (otra puerta offline ganó): se muestra en la barra de estado, no se «revierte» la entrada.
- **Sin duplicar lógica**: esquemas, `verifyQr`, `importQrPublicKey`, `tick`/`formatHlc`, `MAX_SCANS_PER_BATCH` salen de `@syncpulse/shared`; la web consume `src/` por la condición `development` en Vite.
- **Secretos**: token de dispositivo solo en IndexedDB; `ADMIN_KEY` solo en `sessionStorage`; nada en `localStorage` ni en la URL.
- **Fuera de alcance**: servir `apps/web/dist` desde Express, i18n, multi-evento por dispositivo, códigos de pareo por evento.

### Después

- [ ] Servir la web desde el servidor en producción (o despliegue estático) y tag `v0.6.0`

### Endurecimiento de seguridad (2026-12-14)

Rama `fix/endurecimiento-seguridad`, un commit por hallazgo de la auditoría.

- [x] (media) Claves y fuerza bruta: con `NODE_ENV=production` el servidor no arranca si `ADMIN_KEY`/`PAIRING_KEY` miden < 32 caracteres o contienen `change-me` (`src/config.ts`, `productionSecretErrors`; vacía = función desactivada, se permite). `express-rate-limit` en pareo y rutas de supervisor: 10 respuestas 401 por IP en 15 min → 429 `too_many_attempts` (un solo contador por IP para pareo + supervisor). `TRUST_PROXY` → `trust proxy` (desactivado por defecto; `parseTrustProxy`).
- [x] (media) `db:seed` aborta con `NODE_ENV=production` salvo `ALLOW_SEED=1` (`seedBlockedReason`).
- [x] (media) Hora del escaneo acotada: `scannedAt` o `wallMs` del HLC fuera de [`deviceTime` − 7 d, `deviceTime` + 5 min] → `REJECTED bad_time` (primera comprobación; el resto del lote sigue). `correctHlc` acota a [0, `MAX_HLC_WALL_MS`] (exportado desde shared). Los motivos de rechazo son strings libres (no hay enum en shared), así que no hubo tipo que ampliar.
- [x] (baja) DoS: 60 lotes/min por dispositivo autenticado en `POST /sync/scans` → 429 `rate_limited` con `Retry-After`. Pool con `statement_timeout` 10 s, `lock_timeout` 5 s, `idle_in_transaction_session_timeout` 15 s (`createPool(url, timeouts?)`). El `lock_timeout` también corta la espera del lock consultivo del lote: se mapea a 503 `busy` + `Retry-After` (igual que `statement_timeout`) y el dispositivo reintenta el lote idempotente. Migraciones sin `statement_timeout`.
- [x] (baja) Manejador de errores con códigos fijos: `invalid_json`, `payload_too_large` (413), `bad_request` (otros 4xx), `internal_error` (5xx).

Notas: límites inyectables con `createApp({ rateLimits: { auth, sync } })` (`false` desactiva); los tests y el simulador (reloj virtual) los desactivan. Pendiente: el almacén de límites es en memoria (por proceso); con varias réplicas haría falta un store compartido (p. ej. Redis).

## Verificación global

- `docker compose up -d && npm test` → un test por escenario (1–8) en verde.
- `npm run demo -- congreso` y `npm run demo -- carrera` → 0 duplicados y conflictos esperados.
- Reenviar el mismo lote con `curl` dos veces → respuesta idéntica, check-ins sin cambio.

## Decisiones y notas

- **Puerto 5433** en el host: 5432 lo ocupa un Postgres local del equipo.
- **Node 26 / TypeScript 6.0 / ESLint 10 / Vitest 5 / Express 5.3**; `engines` pide Node ≥ 22.
- `@syncpulse/shared` usa la condición de export `development` → `src/` (tsx, Vitest, `customConditions` de tsc) y `dist/` en producción; no hace falta compilar shared para desarrollar.
- `typecheck` = `tsc -b` (emite `dist/` incremental) + `tsc -p apps/server/test` (los tests no son proyecto compuesto).
- `/health` devuelve además `api: "v1"`. El servidor recibe la BD por inyección (`createApp({ db })`).
- `esbuild` tiene un postinstall pendiente de aprobar (`npm approve-scripts`); tsx funciona igual con el binario opcional.
- **HLC como string ordenable**: `wallMs(13)-counter(6)-nodeId` (nodeId `[A-Za-z0-9_-]{1,64}`); el orden lexicográfico coincide con `compare`. Funciones puras (`tick`, `receive`) con reloj inyectado; el contador desborda con `RangeError` en 999999.
- **Lote**: máximo 500 escaneos (`MAX_SCANS_PER_BATCH`), todos con el `deviceId` del lote; `scanId` exige UUID v7, `batchId` UUID cualquiera. `reason` obligatorio en `REJECTED`/`FLAGGED`.
- **Validación**: `validateBody` reemplaza `req.body` por el valor parseado; `validateQuery` lo deja en `res.locals.query` (en Express 5 `req.query` es de solo lectura), se lee con `parsedQuery(schema, res)`. Error 400 `{ error: "validation_error", details: [{ path, message }] }`.
- **QR**: `SP1.<payload>.<firma>`; payload = base64url del JSON `{ v: 1, ticketId, eventId, zona }` (objeto estricto); firma Ed25519 (WebCrypto, sirve en Node y navegador) sobre los bytes ASCII de `SP1.<payload>`, así no hay que canonicalizar JSON. `verifyQr` comprueba la firma antes de parsear y devuelve `malformed | bad_signature | invalid_payload | wrong_event` (con `expectedEventId`). Clave pública cruda base64url (para puertas); privada PKCS#8 base64url (solo servidor, por env en Fase 2).
- **Esquema (Fase 2)**: `apps/server/src/schema.ts`; migraciones en `apps/server/drizzle/` (`db:generate`, `db:migrate` con migrador programático + tsx). IDs de evento/puerta/dispositivo/boleto son `text` (los esquemas de shared los definen como strings). Enums de Postgres: `scan_status` importa `SCAN_STATUSES` de shared; `event_policy` y `conflict_kind` viven en `schema.ts`.
- **Cursor del manifiesto**: `tickets.updated_seq` (bigint) consume la secuencia `tickets_seq` vía trigger en INSERT/UPDATE (migración 0001); `since=cursor` filtra `updated_seq > cursor`. Caveat: con transacciones concurrentes el orden de commit puede diferir del de secuencia; mitigar en el manifiesto (margen/relectura) si hace falta.
- **`checkins` UNIQUE(event_id, ticket_id, slot)**: `slot` lo calcula la política (`entry`, `checkpoint:<orden>`, `in:<n>`); así un boleto solo tiene un ganador por hueco. `scan_id` también único en `checkins`.
- **Dispositivos**: `devices.token_hash` = SHA-256 hex del token (único); el token en claro nunca se guarda. `scans.ticket_id` sin FK (se registran QRs desconocidos); `conflicts.scan_ids` es `uuid[]` sin FK.
- `typecheck` incluye `apps/server/tsconfig.tools.json` (drizzle.config.ts y scripts/); CI ejecuta `npm run db:migrate` antes de los tests.
- **Helper de tests** (`apps/server/test/helpers/db.ts` + `test/global-setup.ts`): los tests de integración usan una BD aparte `<nombre>_test` (o `TEST_DATABASE_URL`), creada y migrada una vez por `globalSetup`, para no borrar datos de desarrollo; `createTestContext()` da `orm`, `app`, `reset()` (TRUNCATE + reinicio de `tickets_seq`) y `close()`. `fileParallelism: false` (BD compartida). Se omiten con `describe.skipIf(!hasDb)`.
- **Seed** (`src/seed.ts`, `npm run db:seed`): IDs fijos (`evt-congreso-2026`, `gate-a/b/c`, `dev-a/b/c`, `dev-stolen` revocado, `tkt-0001..0050`, el último revocado, cada 5.º `vip`); idempotente (`ON CONFLICT DO NOTHING` en boletos para no mover `updated_seq`; actualiza la clave pública del evento). Clave Ed25519 de `QR_PRIVATE_KEY`+`QR_PUBLIC_KEY` (ambas o ninguna); si faltan, genera un par efímero y lo imprime. Tokens de dispositivo del seed: `seed-token-<deviceId>` (solo desarrollo, públicos a propósito).
- **Pareo**: `POST /api/v1/devices/pair` exige `pairingKey` (body, comparación en tiempo constante) igual a `PAIRING_KEY` del servidor (clave global de admin; sin ella 503 `pairing_disabled`; mala 401). Pendiente futuro: código por evento (requiere columna nueva). Token = 32 bytes aleatorios base64url (43 chars), se devuelve una vez (201); solo se guarda SHA-256 hex. Esquemas `PairRequest/PairResponse/ManifestQuery` en shared. `createApp({ db, orm?, pairingKey? })`: las rutas `/api/v1` solo se montan con `orm`.
- **Auth** (`src/auth.ts`): `Authorization: Bearer <token>`, búsqueda por hash; 401 si falta, es inválido o `revoked_at` no es null. El dispositivo queda en `res.locals.device`.
- **Manifiesto**: `since` opcional (entero como texto, `^\d{1,18}$`), `cursor` = `since ?? "0"`, `nextCursor` = mayor `updated_seq` devuelto o el mismo cursor; sin paginación (aceptable al tamaño de un evento). Dispositivo de otro evento → 403.
- **Sync (Fase 3, diseño)**: la rama `feature/sync-idempotente` sale apilada sobre `feature/manifiesto` (PR #6 abierto); rebasar a `dev` cuando se fusione.
  - `ScanRecord` gana `qr` (texto `SP1.…`, máx. 1024) para que el servidor revalide la firma; el `ticketId` del escaneo debe coincidir con el del payload.
  - `POST /api/v1/sync/scans`: `deviceAuth` + `validateBody(SyncBatchSchema)`; `batch.deviceId` ≠ dispositivo autenticado → 403. Cabecera `Idempotency-Key` obligatoria e igual a `batchId` (si no, 400 `idempotency_key_mismatch`).
  - Una transacción por lote con `pg_advisory_xact_lock(hashtextextended(batchId, 0))`: si `idempotency_keys` ya tiene el `batchId` → mismo `requestHash` (SHA-256 del JSON parseado) devuelve la respuesta guardada (200, cabecera `Idempotent-Replay: true`); otro hash → 422 `idempotency_key_reused`; clave de otro dispositivo → 403.
  - Por escaneo, en orden: `scanId` ya existe → `REPLAY` (`reason` = estado original, sin reinsertar). Si no: QR mal formado/firma mala/otro evento/ticketId distinto → `REJECTED` (`bad_qr:<motivo>`); puerta inexistente o de otro evento, o distinta de `device.gateId` si el dispositivo tiene puerta → `REJECTED` (`wrong_gate`); boleto desconocido → `REJECTED` (`unknown_ticket`); `gate.zone` no nula y ≠ `ticket.zona` → `REJECTED` (`wrong_zone`); boleto revocado → `REJECTED` (`revoked`; Fase 4 lo afina a `FLAGGED` revocado tarde). Válido → `INSERT checkins … ON CONFLICT (event_id, ticket_id, slot) DO NOTHING` con slot `entry`: insertado → `ACCEPTED`, si no → `DUPLICATE_LOST` (primero en llegar gana; Fase 4 pasa a menor HLC corregido). Todo escaneo se guarda en `scans` con su estado.
  - La clave pública del evento se importa una vez por lote (sin caché global por ahora).
  - **Implementado (Fase 3)**: `src/sync.ts` (`createSyncRouter`, montado en `routes.ts`). Desviaciones menores: (a) escaneo con puerta inexistente (`wrong_gate`) no cabe en `scans` por la FK: se guarda con la puerta del dispositivo si la tiene y, si no, solo queda en la respuesta del lote; (b) `REPLAY` dentro del mismo lote también cubre un `scanId` repetido (su `reason` es el estado del primero); (c) un `DUPLICATE_LOST` queda en `scans` como `DUPLICATE_LOST` (se inserta `ACCEPTED` y se actualiza al perder el `ON CONFLICT`); (d) `Idempotency-Key` ausente → 400 `idempotency_key_required`, distinta de `batchId` → 400 `idempotency_key_mismatch`; (e) `seedDatabase` gana `vipEvery` (0 = sin vip) y `revokeLast`; (f) helper `test/helpers/uuid.ts` (UUID v7 con node:crypto). Los tests de escenario 1 y 3 viven en `test/sync.test.ts`.
- **Conflictos (Fase 4) implementado**: migración `0002_gifted_forge.sql` (backfill a mano de `corrected_hlc` = `hlc` y `dedupe_key`; enum `gate_direction`). Motor puro en `src/conflicts/engine.ts` (`resolveTicket`, `resolveCapacity`, `resolve`; desempate `(correctedHlc, scanId)`); rutas de supervisor en `src/conflicts/routes.ts`; esquemas en `packages/shared/src/conflict.ts` (`CONFLICT_KINDS` ahora vive en shared y `schema.ts` lo importa; `drizzle-kit` lee shared desde `dist/`: ejecutar `npx tsc -b packages/shared` antes de `db:generate`). Desviaciones y detalles:
  - `now` es `() => Date` (en `createApp`/`createApiRouter`); se usa para el desfase y `resolved_at`. El test-helper `createTestContext({ now })` y `ctx.makeApp(over)` permiten reloj fijo y app sin `adminKey`. Los tests de Fase 3 usan el reloj `clock` del propio test (si no, el desfase respecto a su reloj falso superaría 24 h).
  - El control de desfase (|offset| > 24 h → 400 `clock_skew_too_large`) ocurre dentro de la transacción tras mirar `idempotency_keys`: un reintento de un lote ya aplicado no falla aunque pase más de un día.
  - Nueva razón `REJECTED not_checkpoint` solo en política `checkpoints` (puerta sin `checkpoint_order`). `REJECTED revoked` desaparece: ahora `FLAGGED revoked_late`.
  - El motor con `capacity` recarga todos los escaneos no rechazados del evento en cada lote (O(evento)); aceptable al tamaño actual, optimizar si hace falta. Checkins y conflictos se reescriben solo para boletos cuyo conjunto deseado difiere del almacenado.
  - `FLAGGED` guarda como `reason` el tipo de conflicto (`duplicate_gate`, `revoked_late`, `out_of_order`, `over_capacity`). Slots de `entry_exit`: `in:<n>` / `out:<n>` (n = ordinal de ese sentido).
  - Rutas: id de conflicto no UUID → 404; `GET .../conflicts` sobre evento desconocido → lista vacía. Seed gana `policy`, `eventCapacity`, `duplicateWindowS`; IDs sin cambios. Tests de escenario con `test/helpers/scenario.ts`; escenarios 2, 4, 5, 6, 7, 8 en `test/scenarios.test.ts`, rutas en `test/conflicts.test.ts`, motor en `test/engine.test.ts`.
- **Simulador (Fase 5) implementado**:
  - `GET /events/:id/stats` en `apps/server/src/stats.ts` (esquema en `packages/shared/src/stats.ts`); `EVENT_POLICIES` pasó de `schema.ts` a `packages/shared/src/policy.ts` (el esquema lo reexporta). `gates[].direction` es `in|out|null` (null = entrada, tal cual está en la BD). `byStatus` incluye `REPLAY` (siempre 0: nunca se guarda).
  - `apps/server/src/lib.ts` (export `development` → `src/lib.ts`, `default` → `dist/lib.js`) reexporta `createApp`, `createDb`, `createPool`, `runMigrations`, `migrationsFolder()`, `schema`, `hashToken` y el seed (lo usa `postman:env`). El simulador depende de `@syncpulse/server`; `typecheck` añade `apps/simulator/test`.
  - Simulador en `apps/simulator/src`: `world.ts` (BD `DEMO_DATABASE_URL` o `<db>_demo`, creada y migrada si falta; `reset()` también devuelve el reloj a las 7:00), `fixtures.ts`, `device.ts`, `scheduler.ts` (montículo de eventos discretos), `scenarios/*`, `report.ts`, `cli.ts`, `sim.ts`, `demo.ts`. `npm run sim` = congreso parametrizable; `npm run demo -- <nombre>|all|--list`. Sobrescrituras: `--gates --attendees --offline --batch --chaos --seed --sync-every --capacity --json`.
  - Desviaciones: (a) «respuesta idéntica» se compara por **contenido** (JSON con claves ordenadas), no por bytes: `idempotency_keys.response` es `jsonb` y Postgres reordena las claves (p. ej. `reason` antes de `status`). (b) Los dispositivos virtuales no descargan el manifiesto (solo el escenario 5 lo hace); no verifican el QR offline (el servidor revalida cada firma). (c) La revocación de dispositivos/boletos en los escenarios 5 y 8 se hace con `UPDATE` directo (no hay endpoint de revocación todavía). (d) Los escenarios corren con tamaños propios (`defaults`) y el test los reduce (`congreso` 120×3 puertas, `carrera` 12, `taller` 24/aforo 20, `respuesta-perdida` 12/lote 5); con `--chaos clock-skew` el escenario 4 conserva su desfase fijo de 5 min. (e) Invariantes en todo informe: 0 perdidos (entregados con 200 que falten en la respuesta o en `scans`), 0 admisiones dobles, reintentos idénticos con `Idempotent-Replay`, ningún `REPLAY` guardado; los lotes que reciben 401 (escenario 8) no cuentan como entregados.
  - Postman: `postman/SyncPulse.postman_collection.json` (v2.1) + plantilla `SyncPulse.postman_environment.json`; `npm run postman:env` siembra la BD de desarrollo y escribe `postman/SyncPulse.local.postman_environment.json` (ignorado por git) con tokens `seed-token-dev-a/b`, `ADMIN_KEY`/`PAIRING_KEY` del `.env` y QR del seed (`tkt-0001`, `tkt-0002`, revocado `tkt-0050`); con `--template` regenera la plantilla. Los asserts de la colección toleran ejecuciones repetidas (los boletos del seed no se reinician). Verificado contra el servidor real con un arnés propio (sin Postman CLI): estados HTTP y reintento idempotente OK.
  - CI ejecuta además `npm run demo -- all`.
- PR #9 (`feature/simulador` → `dev`) abierto el 2026-12-14; pendiente de revisión y fusión por el usuario.
- **Fase 6.0**: `uuidv7(ms?)` en shared (`src/uuid.ts`, solo `globalThis.crypto`); el helper de tests del servidor lo reexporta. El `uuidv7(ms, rng)` del simulador NO se sustituyó: usa el PRNG con semilla (reproducibilidad). `ManifestSchema` gana `publicKey`, `policy`, `gate` (`ManifestGateSchema`; `direction` null en BD → `"in"`); la ruta responde 404 si el evento no existe. CORS: middleware propio en `app.ts` (un solo origen, `Vary: Origin`, preflight 204; métodos GET/POST/OPTIONS), sin dependencia nueva; `WEB_ORIGIN` en `.env.example` y README.
- **Despliegue en Vercel (`feature/despliegue-vercel`)**: `api/index.ts` exporta la app (pool a nivel de módulo) creada con `createAppFromEnv(env)` (`apps/server/src/bootstrap.ts`, también usada por `index.ts`; valida `productionSecretErrors`, `DATABASE_URL`, `DB_POOL_MAX`). `vercel.json`: `npm run build`, `outputDirectory: public` (vacío + `.gitkeep`, Vercel lo exige) y rewrite `/(.*)` → `/api`. `DB_POOL_MAX` (def. 10; 1-3 en Vercel). Con host Neon `-pooler` no se envían `statement_timeout`/`lock_timeout`/`idle_in_transaction_session_timeout` como parámetros de arranque (override `DB_SESSION_TIMEOUTS=on|off`). `typecheck` incluye `api/`. Migraciones aparte: `DATABASE_URL=... npm run db:migrate`.
  - [ ] Pendiente (no hecho aquí): `vercel link`/despliegue real, verificar que Vercel conserva la ruta original tras el rewrite, probar contra Neon real (pooled y directa), y decidir si con el pooler hay que fijar los timeouts por `SET` por transacción.
