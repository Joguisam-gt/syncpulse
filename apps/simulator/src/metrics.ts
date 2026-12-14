import type { ScanResult } from "@syncpulse/shared";

/**
 * JSON con las claves ordenadas: la respuesta guardada en `jsonb` reordena las claves, así que
 * «idéntica» se compara por contenido y no por bytes.
 */
export function canonicalJson(value: unknown): string {
  const sort = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sort);
    if (typeof v === "object" && v !== null) {
      return Object.fromEntries(
        Object.entries(v)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([k, x]) => [k, sort(x)]),
      );
    }
    return v;
  };
  return JSON.stringify(sort(value));
}

/** Observador del tráfico entre los dispositivos virtuales y el servidor. */
export class Metrics {
  /** `scanId` enviados al menos una vez. */
  readonly sent = new Set<string>();
  /** `scanId` que el servidor procesó (lote respondido con 200). */
  readonly delivered = new Set<string>();
  batches = 0;
  attempts = 0;
  retries = 0;
  droppedResponses = 0;
  /** Reintentos respondidos con `Idempotent-Replay: true`. */
  idempotentReplays = 0;
  /** Reintentos sin esa cabecera o con un cuerpo distinto del original. */
  nonIdenticalRetries = 0;
  /** Resultados `REPLAY` (escaneo ya conocido) dentro de respuestas 200. */
  replayResults = 0;
  /** Escaneos de un lote 200 sin resultado en la respuesta. */
  missingInResponse = 0;
  protocolErrors = 0;
  readonly httpErrors: Record<number, number> = {};

  recordSent(scanIds: string[]): void {
    for (const id of scanIds) this.sent.add(id);
  }

  recordDelivered(scanIds: string[], results: ScanResult[]): void {
    const answered = new Set(results.map((r) => r.scanId));
    for (const id of scanIds) {
      this.delivered.add(id);
      if (!answered.has(id)) this.missingInResponse++;
    }
    this.replayResults += results.filter((r) => r.status === "REPLAY").length;
  }

  recordHttpError(status: number): void {
    this.httpErrors[status] = (this.httpErrors[status] ?? 0) + 1;
  }
}
