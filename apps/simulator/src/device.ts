import { randomUUID } from "node:crypto";
import {
  SyncResponseSchema,
  formatHlc,
  tick,
  type Hlc,
  type ScanRecord,
  type ScanResult,
  type SyncBatch,
} from "@syncpulse/shared";
import type { DeviceFixture, TicketFixture } from "./fixtures.js";
import { canonicalJson, type Metrics } from "./metrics.js";
import type { Rng } from "./rng.js";
import { uuidv7 } from "./rng.js";
import type { World } from "./world.js";

export interface DeviceOptions {
  /** Atraso del reloj local respecto al real (ms); negativo = adelantado. */
  skewMs?: number;
  /** Escaneos por lote (por defecto 200). */
  batchSize?: number;
  /** Ventanas sin red `[desde, hasta)` en ms virtuales. */
  offline?: [number, number][];
  /** Probabilidad de «perder» la respuesta de un intento (caos `drop-response`). */
  dropP?: number;
  /** Pierde siempre las respuestas de los primeros N intentos de cada lote. */
  dropFirst?: number;
  /** Reintentos máximos tras perder una respuesta (por defecto 3). El último intento nunca se pierde. */
  maxRetries?: number;
  rng: Rng;
}

export interface BatchOutcome {
  batchId: string;
  /** Estado HTTP final (200 si se entregó). */
  status: number;
  attempts: number;
  results: ScanResult[];
}

/** Puerta virtual: cola offline, HLC propio, lotes con `Idempotency-Key` y reintentos. */
export class VirtualDevice {
  readonly id: string;
  readonly gateId: string;
  skewMs: number;
  /** Escaneos pendientes de sincronizar. */
  readonly queue: ScanRecord[] = [];
  private hlc: Hlc;
  private readonly token: string;
  private readonly batchSize: number;
  private readonly offline: [number, number][];
  private readonly dropP: number;
  private readonly dropFirst: number;
  private readonly maxRetries: number;
  private readonly rng: Rng;

  constructor(
    private readonly world: World,
    device: DeviceFixture,
    private readonly metrics: Metrics,
    options: DeviceOptions,
  ) {
    this.id = device.deviceId;
    this.gateId = device.gateId;
    this.token = device.token;
    this.skewMs = options.skewMs ?? 0;
    this.batchSize = options.batchSize ?? 200;
    this.offline = options.offline ?? [];
    this.dropP = options.dropP ?? 0;
    this.dropFirst = options.dropFirst ?? 0;
    this.maxRetries = options.maxRetries ?? 3;
    this.rng = options.rng;
    this.hlc = { wallMs: 0, counter: 0, nodeId: this.id };
  }

  /** Hora del reloj local del dispositivo (desfasado). */
  localMs(): number {
    return this.world.nowMs() - this.skewMs;
  }

  online(ms: number = this.world.nowMs()): boolean {
    return !this.offline.some(([from, to]) => ms >= from && ms < to);
  }

  /** Registra un escaneo ahora (hora virtual) en la cola local. */
  scan(ticket: TicketFixture): ScanRecord {
    const local = this.localMs();
    this.hlc = tick(this.hlc, local);
    const record: ScanRecord = {
      scanId: uuidv7(local, this.rng),
      deviceId: this.id,
      gateId: this.gateId,
      ticketId: ticket.ticketId,
      qr: ticket.qr,
      scannedAt: new Date(local).toISOString(),
      hlc: formatHlc(this.hlc),
    };
    this.queue.push(record);
    return record;
  }

  private makeBatch(scans: ScanRecord[]): SyncBatch {
    const local = this.localMs();
    this.hlc = tick(this.hlc, local);
    return {
      batchId: randomUUID(),
      deviceId: this.id,
      deviceTime: new Date(local).toISOString(),
      hlc: formatHlc(this.hlc),
      scans,
    };
  }

  private shouldDrop(attempt: number): boolean {
    return attempt < this.dropFirst || this.rng() < this.dropP;
  }

  /**
   * Envía la cola en lotes (sin comprobar la red: lo decide quien llama). Un lote que no
   * recibe 200 (p. ej. 401 por dispositivo revocado) detiene la sincronización y se queda en cola.
   */
  async sync(): Promise<BatchOutcome[]> {
    const outcomes: BatchOutcome[] = [];
    while (this.queue.length > 0) {
      const chunk = this.queue.slice(0, this.batchSize);
      const outcome = await this.deliver(this.makeBatch(chunk));
      outcomes.push(outcome);
      if (outcome.status !== 200) break;
      this.queue.splice(0, chunk.length);
    }
    return outcomes;
  }

  /** Entrega un lote con reintentos: el mismo `batchId` y cuerpo en cada intento. */
  private async deliver(batch: SyncBatch): Promise<BatchOutcome> {
    const m = this.metrics;
    const ids = batch.scans.map((s) => s.scanId);
    m.batches++;
    m.recordSent(ids);
    let first: string | undefined;
    let results: ScanResult[] = [];
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      const res = await this.world.request("POST", "/api/v1/sync/scans", {
        token: this.token,
        headers: { "Idempotency-Key": batch.batchId },
        body: batch,
      });
      m.attempts++;
      if (attempt > 0) m.retries++;
      if (res.status !== 200) {
        m.recordHttpError(res.status);
        return { batchId: batch.batchId, status: res.status, attempts: attempt + 1, results: [] };
      }
      if (first === undefined) {
        first = canonicalJson(res.body);
        const parsed = SyncResponseSchema.safeParse(res.body);
        if (parsed.success) {
          results = parsed.data.results;
          m.recordDelivered(ids, results);
        } else {
          m.protocolErrors++;
        }
      } else if (
        res.headers.get("idempotent-replay") === "true" &&
        canonicalJson(res.body) === first
      ) {
        m.idempotentReplays++;
      } else {
        m.nonIdenticalRetries++;
      }
      if (attempt < this.maxRetries && this.shouldDrop(attempt)) {
        m.droppedResponses++;
        continue; // el dispositivo no vio la respuesta: reintenta el mismo lote
      }
      return { batchId: batch.batchId, status: 200, attempts: attempt + 1, results };
    }
    throw new Error("inalcanzable: el último intento siempre se entrega");
  }
}
