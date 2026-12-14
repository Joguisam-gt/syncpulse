# ADR 0001 — Offline-first con log de escaneos solo-anexar

- **Estado:** aceptada
- **Fecha:** 2026-12-14

## Contexto

En congresos y carreras la red se cae justo en la hora pico de entrada. Cada puerta (tablet o teléfono) debe seguir validando y registrando accesos sin conexión durante decenas de minutos y luego subir lo acumulado. Eso trae tres problemas:

1. **Reintentos:** la puerta no sabe si el servidor recibió un lote cuando se pierde la respuesta; reenviará, y no puede haber duplicados ni pérdidas.
2. **Conflictos:** el mismo boleto puede entrar por dos puertas que estaban offline a la vez (QR compartido). Hay que decidir un ganador de forma determinista y avisar al supervisor.
3. **Relojes poco fiables:** los dispositivos pueden ir adelantados o atrasados varios minutos; ordenar por la hora local premiaría al reloj equivocado.

Además, sin red la puerta no puede preguntar al servidor si un QR es auténtico.

## Decisión

1. **Log de escaneos solo-anexar.** Cada lectura es un hecho inmutable (`scanId`, `deviceId`, `gateId`, `ticketId`, `scannedAt`, `hlc`). Nunca se edita ni se borra; el estado (quién entró) se deriva del log en el servidor. En el cliente el log vive en IndexedDB y se sube en lotes.
2. **PostgreSQL como árbitro.** La unicidad la garantizan restricciones `UNIQUE`/`PRIMARY KEY` dentro de transacciones, no comprobaciones en la aplicación: dos lotes concurrentes no pueden aceptar el mismo boleto.
3. **Idempotencia en dos niveles.**
   - Por lote: cabecera `Idempotency-Key = batchId`; el servidor guarda la respuesta y la devuelve idéntica si el lote se reenvía.
   - Por escaneo: `scanId` es un UUIDv7 generado en el dispositivo y es la clave primaria de `scans`; un `scanId` repetido en otro lote responde `REPLAY`.
4. **Orden con HLC + desfase.** Cada escaneo lleva un Hybrid Logical Clock. En cada sync el servidor mide el desfase del reloj del dispositivo y corrige el HLC; gana el escaneo con menor HLC corregido (`ACCEPTED`), el resto queda `DUPLICATE_LOST` o `FLAGGED` (se crea un conflicto para el supervisor).
5. **QR firmado con Ed25519.** El QR contiene `ticketId`, `eventId`, `zona` y una firma; la puerta lo verifica offline con la clave pública del evento. Las revocaciones llegan por un manifiesto incremental (`GET /events/:id/manifest?since=`).

## Consecuencias

- **A favor:** reintentar es siempre seguro; las decisiones son reproducibles (mismo log → mismo resultado) y auditables; la puerta funciona sin red y rechaza QR falsificados sin consultar al servidor.
- **En contra:** el log crece sin límite (habrá que archivar por evento); el HLC y la medición de desfase añaden complejidad y tests; un boleto revocado después de la última descarga del manifiesto puede entrar offline (se marca `FLAGGED` al sincronizar, no se impide).
- **Descartado:** resolver por "último en escribir gana" (pierde información y premia relojes adelantados); CRDTs genéricos (más complejos de lo necesario para un registro de entradas); base de datos documental sin transacciones multi-fila.
