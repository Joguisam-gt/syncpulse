# SyncPulse Backend - API de check-in offline-first para eventos

[![CI](https://github.com/mrDesing502/syncpulse_backend/actions/workflows/ci.yml/badge.svg?branch=dev)](https://github.com/mrDesing502/syncpulse_backend/actions/workflows/ci.yml)

Backend de **SyncPulse**, un sistema de check-in **offline-first** para congresos y carreras. En la hora pico de entrada la red colapsa y las puertas dejan de validar boletos; aquí cada puerta valida el QR firmado y registra el acceso **sin conexión**, y luego sincroniza **lotes** con esta API. Está construida con **Express 5, TypeScript y PostgreSQL**: el servidor es **idempotente** (reintentar un lote nunca duplica) y **resuelve conflictos** de forma determinista (por ejemplo, el mismo QR en dos puertas offline). Incluye un simulador que reproduce ocho escenarios reales y una colección de Postman para la demo manual.

> **Repositorios del proyecto**
>
> | Repositorio             | Descripción                                                                                       | Enlace                                            |
> | ----------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
> | **Backend** (este repo) | API Express, modelo de datos, contrato compartido, simulador de escenarios y colección de Postman | https://github.com/mrDesing502/syncpulse_backend  |
> | **Frontend**            | Aplicación web de puerta (PWA offline) y panel de supervisor                                      | https://github.com/mrDesing502/syncPulse_frontend |

![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-43853D?style=for-the-badge&logo=node.js&logoColor=white)
![Express](https://img.shields.io/badge/Express-000000?style=for-the-badge&logo=express&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)
![Drizzle](https://img.shields.io/badge/Drizzle_ORM-C5F74F?style=for-the-badge&logo=drizzle&logoColor=black)
![Zod](https://img.shields.io/badge/Zod-3E67B1?style=for-the-badge&logo=zod&logoColor=white)
![Vitest](https://img.shields.io/badge/Vitest-6E9F18?style=for-the-badge&logo=vitest&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-2496ED?style=for-the-badge&logo=docker&logoColor=white)
![Postman](https://img.shields.io/badge/Postman-FF6C37?style=for-the-badge&logo=postman&logoColor=white)
![GitHub Actions](https://img.shields.io/badge/GitHub_Actions-2088FF?style=for-the-badge&logo=githubactions&logoColor=white)
![Git](https://img.shields.io/badge/Git-F05032?style=for-the-badge&logo=git&logoColor=white)
![GitHub](https://img.shields.io/badge/GitHub-181717?style=for-the-badge&logo=github&logoColor=white)

---

## Tecnologías utilizadas

Este proyecto fue desarrollado utilizando las siguientes tecnologías:

- **Lenguaje principal:** TypeScript 6 en modo estricto (módulos ES)
- **Entorno de ejecución:** Node.js 22 o superior, con monorepo de **npm workspaces**
- **Framework web:** Express 5, con `helmet` para las cabeceras de seguridad
- **Base de datos:** PostgreSQL 16 (en Docker, puerto host 5433), con **Drizzle ORM** y migraciones versionadas
- **Validación y contrato compartido:** Zod, en el paquete `packages/shared` (tipos y esquemas cliente/servidor, QR firmado Ed25519 y reloj lógico híbrido HLC)
- **Seguridad:** tokens de dispositivo revocables (solo se guarda su SHA-256), claves de pareo y de supervisor comparadas en tiempo constante, firma Ed25519 del QR
- **Pruebas:** Vitest y Supertest
- **Calidad de código:** ESLint (typescript-eslint `strictTypeChecked`) y Prettier
- **Contenedores:** Docker Compose para PostgreSQL
- **Pruebas manuales:** Postman (colección v2.1 y entorno)
- **Integración continua:** GitHub Actions (`.github/workflows/ci.yml`)
- **Control de versiones:** Git y GitHub

---

# Cómo montar el proyecto

## Requisitos previos

Antes de instalar y ejecutar el proyecto, asegúrate de tener instaladas las siguientes herramientas:

- [Git](https://git-scm.com/)
- [Node.js](https://nodejs.org/) (versión 22 o superior)
- [Docker](https://www.docker.com/) (levanta PostgreSQL 16 con `docker compose`)

Puedes comprobar las versiones instaladas con los siguientes comandos:

```bash
git --version
node --version
npm --version
docker --version
```

## 1. Clonar el repositorio

```bash
git clone https://github.com/mrDesing502/syncpulse_backend.git
```

## 2. Entrar a la carpeta del proyecto

```bash
cd syncpulse_backend
```

## 3. Instalar las dependencias

```bash
npm install
```

## 4. Configurar las variables de entorno

Copia la plantilla y ajusta los valores en tu propio archivo `.env` (ignorado por Git; **nunca lo subas al repositorio**):

```bash
cp .env.example .env
```

| Variable                           | Para qué sirve                                                                                                                                                               | De dónde sacarla                                                                                                                                      |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                     | Conexión a PostgreSQL                                                                                                                                                        | La plantilla ya apunta al Postgres de Docker en `localhost:5433`                                                                                      |
| `PORT`                             | Puerto del servidor (por defecto `3000`)                                                                                                                                     | Elige el que prefieras                                                                                                                                |
| `PAIRING_KEY`                      | Clave de pareo: quien la conozca puede registrar dispositivos (`POST /api/v1/devices/pair`). Sin ella el pareo responde `503`                                                | Define una propia; cambia el valor de ejemplo. Con `NODE_ENV=production` el servidor no arranca si mide menos de 32 caracteres o contiene `change-me` |
| `ADMIN_KEY`                        | Clave de supervisor: protege conflictos y estadísticas (`Authorization: Bearer <ADMIN_KEY>`). Sin ella esas rutas responden `503`                                            | Define una propia; cambia el valor de ejemplo. Con `NODE_ENV=production` el servidor no arranca si mide menos de 32 caracteres o contiene `change-me` |
| `WEB_ORIGIN`                       | Origen de la web (p. ej. `http://localhost:5173`) para activar CORS solo para ese origen. Sin ella no se emite ninguna cabecera CORS                                         | Opcional; la URL donde se sirva el frontend                                                                                                           |
| `DB_POOL_MAX`                      | Tamaño máximo del pool de conexiones (por defecto `10`). En Vercel conviene `1`-`3`                                                                                          | Opcional                                                                                                                                              |
| `DB_SESSION_TIMEOUTS`              | `on`/`off`: enviar `statement_timeout` y otros límites como parámetros de conexión. Por defecto `on`, salvo con el pooler de Neon (host `-pooler`)                           | Opcional                                                                                                                                              |
| `TRUST_PROXY`                      | Valor de `trust proxy` de Express: de dónde sale la IP del cliente para el límite de intentos. Sin definir (o `false`) se usa la IP del socket y se ignora `X-Forwarded-For` | Opcional; solo detrás de un proxy inverso: número de saltos (`1`) o sus IPs/subredes (`loopback, 10.0.0.0/8`)                                         |
| `ALLOW_SEED`                       | Con `NODE_ENV=production`, `npm run db:seed` aborta salvo `ALLOW_SEED=1` (el seed crea dispositivos con tokens públicos)                                                     | No la definas en producción; úsala solo si de verdad quieres sembrar esa base                                                                         |
| `QR_PUBLIC_KEY` y `QR_PRIVATE_KEY` | Par Ed25519 del QR (ambas o ninguna)                                                                                                                                         | Opcional; si faltan, `npm run db:seed` genera un par efímero e imprime las líneas para pegarlas                                                       |

> **Importante:** no subas claves reales ni el par Ed25519 de un evento real al repositorio.

## 5. Configurar la base de datos

Levanta PostgreSQL 16 en Docker (expuesto en el puerto `5433` del equipo; requiere Docker en ejecución):

```bash
npm run db:up
```

Aplica las migraciones y carga los datos de desarrollo (un evento de ejemplo con puertas, dispositivos y boletos firmados):

```bash
npm run db:migrate
npm run db:seed
```

> **Nota:** el seed crea dispositivos de desarrollo con token `seed-token-<deviceId>` (`dev-a`, `dev-b`, `dev-c`); es **solo para desarrollo local**. Con `NODE_ENV=production`, `npm run db:seed` se niega a correr salvo que se defina `ALLOW_SEED=1`.

Para detener la base de datos:

```bash
npm run db:down
```

## 6. Ejecutar el proyecto

```bash
npm run dev
```

El servidor queda en `http://localhost:3000` (comprueba `http://localhost:3000/health`). Para validar el proyecto con las mismas comprobaciones que corre el CI:

```bash
npm run lint && npm run typecheck && npm test
```

> **Nota:** el test con base de datos real de `/health` solo corre si hay `DATABASE_URL` (en `.env` o en el entorno); si no, se omite.

## Despliegue en Vercel (función serverless + Neon)

La API se despliega como una sola función de Node (`api/index.ts`, que exporta la app de Express). `vercel.json` reescribe todas las rutas (`/(.*)`) a `/api`, así que `/health` y `/api/v1/...` llegan a Express con su ruta original. `outputDirectory` apunta a `public/` (vacío, con `.gitkeep`) porque Vercel exige una carpeta de salida aunque no haya sitio estático.

1. Crea una base en [Neon](https://neon.tech) y copia su cadena de conexión.
2. Aplica las migraciones desde tu equipo (no corren en la función):

   ```bash
   DATABASE_URL='postgres://…neon.tech/…?sslmode=require' npm run db:migrate
   ```

3. En el proyecto de Vercel define `DATABASE_URL`, `PAIRING_KEY`, `ADMIN_KEY` (≥ 32 caracteres), `NODE_ENV=production`, `WEB_ORIGIN`, `TRUST_PROXY=1` y `DB_POOL_MAX=2`. El build usa `npm run build` (`tsc -b`).

> Con la cadena _pooled_ de Neon (`-pooler`) los límites `statement_timeout`/`lock_timeout` no se envían como parámetros de conexión (PgBouncer puede rechazarlos); se pueden forzar con `DB_SESSION_TIMEOUTS=on` si tu conexión lo admite.

---

# Estructura del proyecto

```text
syncpulse_backend/
├── .github/
│   ├── workflows/
│   │   └── ci.yml                       # CI: lint, typecheck, migraciones, tests y demo
│   └── pull_request_template.md         # Plantilla de Pull Request
├── apps/
│   ├── server/                          # API Express 5 + PostgreSQL
│   │   ├── drizzle/                     # Migraciones SQL generadas por Drizzle
│   │   ├── scripts/                     # migrate.ts y seed.ts
│   │   ├── src/
│   │   │   ├── conflicts/               # Motor de resolución y rutas de supervisor
│   │   │   ├── app.ts                   # createApp(deps): middlewares, /health y rutas
│   │   │   ├── auth.ts                  # Autenticación de dispositivo y de supervisor
│   │   │   ├── routes.ts                # Pareo y manifiesto
│   │   │   ├── sync.ts                  # POST /sync/scans (lotes idempotentes)
│   │   │   ├── stats.ts                 # GET /events/:id/stats
│   │   │   ├── schema.ts                # Esquema Drizzle de la base de datos
│   │   │   └── seed.ts                  # Datos de desarrollo
│   │   └── test/                        # Pruebas Vitest + Supertest
│   └── simulator/                       # Simulador: escenarios 1–8 y congreso parametrizable
│       ├── src/scenarios/               # Un archivo por escenario
│       └── test/
├── packages/
│   └── shared/                          # Contrato cliente/servidor
│       ├── src/                         # Esquemas Zod, QR Ed25519, HLC, UUID v7
│       └── test/
├── postman/
│   ├── SyncPulse.postman_collection.json
│   └── SyncPulse.postman_environment.json   # Plantilla sin secretos
├── docs/
│   ├── adr/                             # Decisiones de arquitectura
│   │   └── 0001-offline-first-log-de-escaneos.md
│   └── PLAN.md                          # Plan por fases, decisiones y pendientes
├── .env.example                         # Plantilla de variables de entorno
├── CONTRIBUTING.md                      # Guía de contribución
├── LICENSE                              # MIT
├── docker-compose.yml                   # PostgreSQL 16 (puerto host 5433)
├── eslint.config.js
├── package.json                         # Workspaces, scripts y dependencias
├── package-lock.json
├── tsconfig.base.json
├── tsconfig.json
├── vitest.config.ts
└── README.md                            # Documentación principal del proyecto
```

## Descripción de carpetas importantes

| Carpeta                | Descripción                                                                                                  |
| ---------------------- | ------------------------------------------------------------------------------------------------------------ |
| `apps/server/`         | API Express 5: pareo de dispositivos, manifiesto, sync idempotente, conflictos y estadísticas.               |
| `apps/server/drizzle/` | Migraciones versionadas del esquema de PostgreSQL.                                                           |
| `apps/simulator/`      | Simulador con reloj virtual y HTTP real: los 8 escenarios y un congreso parametrizable con caos.             |
| `packages/shared/`     | Tipos y esquemas Zod compartidos, verificación del QR y reloj lógico híbrido. Nunca se duplican en las apps. |
| `postman/`             | Colección v2.1 y plantilla de entorno para la demo manual.                                                   |
| `docs/`                | Plan por fases y decisiones de arquitectura (ADR).                                                           |
| `.github/workflows/`   | Pipeline de integración continua que corre en cada Pull Request y push a `dev` y `main`.                     |

---

# Documentación del proyecto

## Descripción general

SyncPulse Backend recibe los escaneos que las puertas registraron sin conexión y decide, de forma determinista, quién entró y qué requiere revisión. Cada puerta descarga un manifiesto con los boletos válidos y revocados y la clave pública del evento, verifica el QR sin red, guarda los accesos en un log solo-anexar y, al volver la red, los envía por lotes. El servidor garantiza que reintentar un lote nunca duplica y que dos puertas offline con el mismo QR producen un resultado reproducible. Las decisiones de diseño están en [ADR 0001 — Offline-first con log de escaneos](docs/adr/0001-offline-first-log-de-escaneos.md).

## Objetivo general

Proveer un backend idempotente y determinista que sincronice los accesos registrados offline por varias puertas, sin duplicados ni pérdidas, y que deje a un supervisor los casos que no se pueden decidir automáticamente.

## Objetivos específicos

- Garantizar la idempotencia por lote (`Idempotency-Key = batchId`) y por escaneo (`scanId`).
- Resolver conflictos de forma determinista: gana el menor HLC corregido por el desfase del reloj del dispositivo, sin depender del orden de llegada.
- Aplicar políticas de acceso por evento: entrada única, entrada/salida, checkpoints ordenados y aforo por sala.
- Autenticar dispositivos con tokens revocables y proteger las rutas de supervisor con una clave.
- Verificar cada escenario real con un test automático y un comando del simulador.

## Funcionalidades

- **Pareo de dispositivos:** un dispositivo se registra con la clave de pareo y recibe un token (se devuelve una sola vez; en la base solo se guarda su SHA-256).
- **Manifiesto incremental:** boletos válidos y revocados desde un cursor, más la clave pública Ed25519, la política del evento y la puerta del dispositivo.
- **Sync idempotente de lotes:** `POST /api/v1/sync/scans` con `Idempotency-Key`; reintentar el mismo lote devuelve la misma respuesta con la cabecera `Idempotent-Replay: true`.
- **Resolución de conflictos:** el motor recalcula todos los escaneos válidos de cada boleto tocado por el lote y crea conflictos para el supervisor cuando corresponde.
- **Panel de supervisor (API):** listar conflictos por evento y resolverlos con `approve` o `deny`.
- **Estadísticas:** boletos, escaneos por estado, ingresos por puerta y minuto, conflictos, aforo y estado de los dispositivos.
- **CORS opcional:** activo solo para el origen indicado en `WEB_ORIGIN`.
- **Simulador y Postman:** los 8 escenarios y un congreso parametrizable para demostrar el comportamiento sin hardware.

## Usuarios del sistema

| Actor                        | Cómo se autentica                                                    | Qué puede hacer                                                    |
| ---------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Dispositivo de puerta        | Token `Authorization: Bearer <token>` obtenido al parear (revocable) | Descargar el manifiesto de su evento y enviar lotes de escaneos.   |
| Supervisor                   | `Authorization: Bearer <ADMIN_KEY>`                                  | Consultar y resolver conflictos y ver las estadísticas del evento. |
| Administrador del despliegue | `PAIRING_KEY` en el cuerpo de la petición de pareo                   | Registrar dispositivos nuevos.                                     |

## Flujo principal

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

1. La puerta se registra con `POST /api/v1/devices/pair` y recibe su token.
2. Descarga el manifiesto con `GET /api/v1/events/:id/manifest` y valida los QR sin conexión.
3. Registra cada acceso en un log local solo-anexar (la persistencia en el dispositivo es responsabilidad del frontend).
4. Al volver la red envía lotes con `POST /api/v1/sync/scans`; el servidor responde un resultado por escaneo.
5. Los casos dudosos quedan como conflictos que el supervisor consulta y resuelve.

## Arquitectura

![Arquitectura de SyncPulse Backend](docs/arquitectura.svg)

Fuente editable del diagrama: [`docs/arquitectura.html`](docs/arquitectura.html).

- **API Express 5 con inyección de dependencias:** `createApp(deps)` permite testear con Supertest sin levantar un puerto.
- **Monorepo con npm workspaces:** `apps/server`, `apps/simulator` y `packages/shared`.
- **Contrato compartido:** los tipos y esquemas Zod viven en `packages/shared` y se reutilizan en el servidor, el simulador y el futuro frontend.
- **Motor de conflictos puro:** `src/conflicts/engine.ts` recalcula de forma determinista (desempate por HLC corregido y `scanId`), de modo que el resultado no depende del orden de llegada.
- **Transacción por lote:** cada lote se procesa con un candado consultivo por `batchId` y su respuesta se guarda para los reintentos.
- **Migraciones versionadas** con Drizzle y un migrador programático.

## Modelo de datos

La base de datos tiene 8 tablas, definidas en `apps/server/src/schema.ts`:

| Tabla              | Descripción                                                                                                   | Restricciones clave                                                      |
| ------------------ | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `events`           | Evento: política de acceso, aforo, ventana de duplicados y clave pública Ed25519 (la privada nunca se guarda) | `policy` en `single_entry`, `entry_exit`, `checkpoints` o `capacity`     |
| `gates`            | Puertas del evento: zona, orden de checkpoint, aforo y sentido                                                | Pertenecen a un evento                                                   |
| `devices`          | Dispositivos pareados y su desfase de reloj                                                                   | `token_hash` único (SHA-256); `revoked_at` para revocar                  |
| `tickets`          | Boletos del evento y su revocación                                                                            | Cursor monótono `updated_seq` para el manifiesto incremental             |
| `scans`            | Registro solo-anexar de todo escaneo recibido, con su estado                                                  | `scan_id` es PK: idempotencia por escaneo                                |
| `checkins`         | Ingresos ganadores                                                                                            | `UNIQUE (event_id, ticket_id, slot)`: un solo ganador por boleto y hueco |
| `conflicts`        | Conflictos para el supervisor, con su resolución                                                              | `dedupe_key` único: el recálculo es idempotente                          |
| `idempotency_keys` | Respuesta guardada por `batchId`                                                                              | Misma clave con otro cuerpo es un error `422`                            |

## Reglas de negocio

**Resultado de cada escaneo**

| Resultado        | Cuándo ocurre                                                                                                                                                                                              |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ACCEPTED`       | Primer escaneo válido del boleto (gana el menor HLC corregido)                                                                                                                                             |
| `REPLAY`         | El `scanId` ya existe: se devuelve el estado vigente sin reinsertar                                                                                                                                        |
| `DUPLICATE_LOST` | Escaneo válido que perdió frente a otro anterior                                                                                                                                                           |
| `REJECTED`       | Hora del escaneo fuera de rango (`bad_time`), QR mal formado o de firma inválida, otro evento, puerta incorrecta, boleto desconocido, zona incorrecta o puerta sin checkpoint en la política `checkpoints` |
| `FLAGGED`        | Requiere revisión del supervisor y crea un conflicto: `duplicate_gate`, `revoked_late`, `out_of_order` u `over_capacity`                                                                                   |

**Políticas por evento**

- **`single_entry`:** el primer escaneo gana; los siguientes son `DUPLICATE_LOST`, o `FLAGGED` (`duplicate_gate`) si vienen de otra puerta dentro de la ventana de duplicados (120 s por defecto).
- **`entry_exit`:** alterna entradas y salidas según el sentido de la puerta; una salida estando fuera es `FLAGGED` (`out_of_order`).
- **`checkpoints`:** puntos con orden (p. ej. km 0, km 5 y meta); llegar a un punto sin haber pasado por uno anterior es `FLAGGED` (`out_of_order`).
- **`capacity`:** aforo por sala y global; superarlo es `FLAGGED` (`over_capacity`).

**Reglas generales**

- El desempate usa el HLC corregido por el desfase del reloj del dispositivo, así que una tablet con la hora mal no gana por error.
- Un boleto revocado después de descargar el manifiesto es `FLAGGED` (`revoked_late`) si el escaneo es posterior a la revocación.
- La hora de cada escaneo (`scannedAt` y el `wallMs` de su HLC) debe caer entre 7 días antes y 5 minutos después de `deviceTime` del lote; si no, `REJECTED` (`bad_time`) y el resto del lote se procesa igual.
- El lote admite como máximo 500 escaneos, todos con el `deviceId` del lote; `scanId` exige UUID v7.
- Un dispositivo revocado recibe `401` en los lotes posteriores.
- Resolver un conflicto solo registra la decisión del supervisor; no cambia los ingresos.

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

## Endpoints de la API

Todas las rutas de negocio cuelgan de `/api/v1`. Los errores devuelven JSON con un campo `error`.

| Método | Ruta                                                      | Descripción                                                                                                                | Autenticación             |
| ------ | --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `GET`  | `/health`                                                 | Estado del servicio y de la base (`200` con `db: "up"`, o `503`)                                                           | Ninguna                   |
| `POST` | `/api/v1/devices/pair`                                    | Registra un dispositivo y devuelve su token (`201`; el token se muestra una sola vez)                                      | `pairingKey` en el cuerpo |
| `GET`  | `/api/v1/events/:id/manifest?since=`                      | Manifiesto incremental: boletos, `publicKey`, `policy` y `gate`; `403` si el dispositivo es de otro evento                 | Token de dispositivo      |
| `POST` | `/api/v1/sync/scans`                                      | Sincroniza un lote de escaneos (cabecera `Idempotency-Key` obligatoria e igual a `batchId`)                                | Token de dispositivo      |
| `GET`  | `/api/v1/events/:id/conflicts?status=open\|resolved\|all` | Lista los conflictos con sus escaneos (por defecto `open`)                                                                 | `ADMIN_KEY`               |
| `POST` | `/api/v1/conflicts/:id/resolve`                           | Resuelve un conflicto con `{ "decision": "approve" \| "deny", "note"? }`; `404` si no existe y `409` si ya estaba resuelto | `ADMIN_KEY`               |
| `GET`  | `/api/v1/events/:id/stats`                                | Estadísticas del evento: boletos, escaneos por estado, puertas por minuto, conflictos, aforo y dispositivos                | `ADMIN_KEY`               |

## Seguridad

- **QR firmado con Ed25519:** el servidor revalida cada firma; la clave privada nunca se guarda en la base.
- **Tokens de dispositivo:** 32 bytes aleatorios; solo se persiste su SHA-256 y se pueden revocar (`revoked_at`).
- **Claves de pareo y de supervisor:** se comparan en tiempo constante; si no están configuradas, las rutas responden `503` (`pairing_disabled` o `admin_disabled`) y con una clave incorrecta `401`. En producción (`NODE_ENV=production`) deben tener **al menos 32 caracteres** y no contener `change-me`, o el servidor no arranca.
- **Límite de intentos:** 10 respuestas `401` por IP cada 15 minutos en el pareo y las rutas de supervisor; después, `429` `{ "error": "too_many_attempts" }` hasta que vence la ventana. La IP depende de `TRUST_PROXY` (desactivado por defecto).
- **Idempotencia protegida:** reutilizar un `batchId` con otro cuerpo devuelve `422`, y con el de otro dispositivo `403`.
- **Aislamiento por evento:** un dispositivo solo puede leer el manifiesto de su evento y enviar lotes con su propio `deviceId`.
- **Límite de lotes por dispositivo:** 60 lotes por minuto en `POST /api/v1/sync/scans` (clave = dispositivo autenticado); después, `429` `{ "error": "rate_limited" }` con `Retry-After`.
- **Tiempos máximos en la base:** cada conexión fija `statement_timeout` 10 s, `lock_timeout` 5 s e `idle_in_transaction_session_timeout` 15 s. Si un lote espera demasiado por su lock o una sentencia se corta, responde `503` `{ "error": "busy" }` con `Retry-After` y el dispositivo reintenta el mismo lote (es idempotente).
- **Errores sin detalles internos:** los errores devuelven códigos fijos (`invalid_json`, `payload_too_large` para cuerpos de más de 1 MB, `bad_request` para otros 4xx e `internal_error` para 5xx), nunca el mensaje de la excepción.
- **Cabeceras y CORS:** `helmet` y, sin `WEB_ORIGIN`, ninguna cabecera CORS; con ella, solo ese origen.
- **Seed protegido:** con `NODE_ENV=production`, `npm run db:seed` aborta salvo `ALLOW_SEED=1`.
- **Secretos:** `.env` no se versiona y `.env.example` no contiene valores reales.

## Comandos disponibles

| Comando                             | Descripción                                            |
| ----------------------------------- | ------------------------------------------------------ |
| `npm run dev`                       | Servidor en modo desarrollo con recarga (`tsx watch`). |
| `npm run build`                     | Compila todos los paquetes (`tsc -b`).                 |
| `npm run typecheck`                 | Revisa los tipos de código y pruebas.                  |
| `npm run lint`                      | ESLint y comprobación de formato con Prettier.         |
| `npm run format`                    | Formatea el proyecto con Prettier.                     |
| `npm test`                          | Ejecuta las pruebas con Vitest.                        |
| `npm run db:up` / `npm run db:down` | Levanta o detiene PostgreSQL en Docker.                |
| `npm run db:generate`               | Genera una migración a partir del esquema de Drizzle.  |
| `npm run db:migrate`                | Aplica las migraciones.                                |
| `npm run db:seed`                   | Carga los datos de desarrollo.                         |
| `npm run demo -- <escenario>`       | Ejecuta un escenario del simulador (`--list`, `all`).  |
| `npm run sim -- <opciones>`         | Ejecuta un congreso parametrizable con caos.           |
| `npm run postman:env`               | Siembra la base y genera el entorno local de Postman.  |

## Pruebas

Con PostgreSQL en marcha (`npm run db:up`), ejecuta toda la suite:

```bash
npm test
```

Las pruebas usan **Vitest** y **Supertest** contra una base `_test` y cubren el contrato compartido (`packages/shared`), el servidor (pareo, manifiesto, sync, motor de conflictos, rutas de supervisor, estadísticas y CORS) y los **escenarios 1–8** del simulador. El CI (`.github/workflows/ci.yml`) corre `lint`, `typecheck`, `db:migrate`, `test` y `demo -- all` en cada Pull Request y push hacia `dev` y `main`.

### Demo con el simulador

El simulador levanta el servidor **en proceso** contra una base propia (`<db>_demo`, o `DEMO_DATABASE_URL`), con reloj virtual y HTTP real: es reproducible y no toca la base de desarrollo. Necesita `npm run db:up` y `.env`.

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

Escenarios: `congreso`, `whatsapp`, `respuesta-perdida`, `reloj`, `reembolso`, `carrera`, `taller`, `tablet-robada`. Cada informe muestra escaneos enviados/aceptados/flagged/perdidos, reintentos e `Idempotent-Replay`, conflictos, ingresos por puerta y minuto (de `GET /events/:id/stats`) y expectativas ✓/✗; `--json` lo imprime en JSON. Los tests (`npm test`) corren los 8 escenarios en tamaño reducido.

## Postman

Con el servidor en marcha (`npm run dev`, `ADMIN_KEY` y `PAIRING_KEY` en `.env`):

```bash
npm run postman:env    # siembra la BD de desarrollo y escribe postman/SyncPulse.local.postman_environment.json
```

Importa en Postman `postman/SyncPulse.postman_collection.json` y el entorno local (ignorado por Git; `postman/SyncPulse.postman_environment.json` es la plantilla sin secretos) y ejecuta la colección en orden: salud, pareo, manifiesto, sync, **mismo lote repetido** (`Idempotent-Replay: true`), QR compartido en dos puertas, conflictos, resolución y estadísticas.

## Convenciones de código

Para mantener el proyecto limpio y legible:

- TypeScript estricto (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`): imports relativos con extensión `.js` e `import type` para los tipos.
- Los tipos y esquemas compartidos cliente/servidor viven en `packages/shared` y nunca se duplican en las apps.
- La app se crea con `createApp(deps)` (inyección de dependencias) para testear con Supertest sin levantar un puerto.
- Variables de entorno con `process.env["X"]`; `.env` nunca se sube.
- Formato con Prettier y reglas de ESLint (`strictTypeChecked`); `npm run lint` debe pasar.
- Cada escenario nuevo es un test automático y un comando del simulador.

## Convención de commits

Se siguen los [Conventional Commits](https://www.conventionalcommits.org/es/) en español, con el formato `tipo: descripción` (`feat`, `fix`, `chore`, `test`, `docs`, `refactor`):

```text
feat: verificación Ed25519 del QR
fix: REPLAY cuando el scanId ya existe
docs: README con el formato de los repos del proyecto
```

## Cómo contribuir

1. Crea una nueva rama a partir de `dev` (nunca trabajes directo sobre `dev` ni `main`):

```bash
git switch dev && git pull
git switch -c feature/nueva-funcionalidad
```

2. Realiza tus cambios siguiendo las convenciones y añade o actualiza las pruebas.
3. Verifica que todo pase en verde (con PostgreSQL en marcha):

```bash
npm run lint && npm run typecheck && npm test
```

4. Guarda y sube tus cambios:

```bash
git add .
git commit -m "feat: describir nueva funcionalidad"
git push -u origin feature/nueva-funcionalidad
```

5. Abre un Pull Request hacia la rama `dev`. `dev` pasa a `main` por Pull Request con un tag `v0.x.0`. Más detalle en [CONTRIBUTING.md](CONTRIBUTING.md).

## Autor

- **Nombre:** José Guillermo Rodríguez Samcam
- **Proyecto:** SyncPulse, check-in offline-first para eventos (Backend)
- **GitHub:** [https://github.com/joguisam-gt](https://github.com/joguisam-gt)

## Licencia

Este proyecto se distribuye bajo la licencia **MIT**; el texto completo está en el archivo [`LICENSE`](LICENSE). El repositorio es **público**.

---

## Lista de verificación antes de entregar

- [x] El nombre y la descripción del proyecto están completos.
- [x] Las tecnologías utilizadas están actualizadas.
- [x] Las instrucciones de instalación y ejecución funcionan.
- [x] Las variables de entorno están documentadas sin valores reales.
- [x] La estructura corresponde al proyecto real.
- [x] Las funcionalidades y reglas de negocio están descritas.
- [x] El modelo de datos y los endpoints de la API están documentados.
- [x] Las pruebas se pueden ejecutar con `npm test`.
- [x] Los enlaces funcionan.
- [x] No se incluyeron contraseñas, tokens ni datos privados.
- [x] Los datos del autor están completos.
