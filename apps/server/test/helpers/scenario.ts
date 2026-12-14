import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import request from "supertest";
import { expect } from "vitest";
import {
  SyncResponseSchema,
  formatHlc,
  type ScanRecord,
  type ScanResult,
  type SyncBatch,
} from "@syncpulse/shared";
import { gates } from "../../src/schema.js";
import {
  SEED_EVENT_ID,
  seedDatabase,
  seedDeviceToken,
  seedTicketId,
  type SeedOptions,
  type SeedResult,
} from "../../src/seed.js";
import { createTestContext, type TestContext } from "./db.js";
import { uuidv7 } from "./uuid.js";

/** Hora (UTC) de un día de congreso para los escenarios: `at(8, 2, 10)` = 08:02:10. */
export const at = (h: number, m = 0, s = 0): number => Date.UTC(2026, 4, 1, h, m, s);

const GATE_OF: Record<string, string> = { "dev-a": "gate-a", "dev-b": "gate-b", "dev-c": "gate-c" };

/**
 * Kit para tests de escenario: servidor con reloj controlado (`nowMs`), dispositivos con
 * reloj desfasado (`skew[deviceId]` ms por detrás de la hora real) y atajos para
 * generar escaneos y sincronizar lotes.
 */
export interface ScenarioKit {
  ctx: TestContext;
  /** Hora del servidor (ms); por defecto 10:00 UTC. */
  nowMs: number;
  /** Atraso del reloj de cada dispositivo (ms). */
  skew: Record<string, number>;
  seed: SeedResult | undefined;
  /** Vacía la BD y siembra; todas las puertas quedan sin zona. */
  setup: (options?: SeedOptions) => Promise<SeedResult>;
  scan: (deviceId: string, ticketN: number, trueMs: number, gateId?: string) => ScanRecord;
  /** Envía un lote desde `deviceId` y devuelve los resultados (espera 200). */
  send: (deviceId: string, list: ScanRecord[]) => Promise<ScanResult[]>;
  post: (deviceId: string, list: ScanRecord[], token?: string) => request.Test;
}

export function createScenarioKit(): ScenarioKit {
  const kit: ScenarioKit = {
    nowMs: at(10),
    skew: {},
    seed: undefined,
    ctx: undefined as unknown as TestContext,
    setup: async (options = {}) => {
      await kit.ctx.reset();
      const seed = await seedDatabase(kit.ctx.orm, {
        tickets: 20,
        vipEvery: 0,
        revokeLast: false,
        ...options,
      });
      await kit.ctx.orm.update(gates).set({ zone: null }).where(eq(gates.eventId, SEED_EVENT_ID));
      kit.seed = seed;
      return seed;
    },
    scan: (deviceId, ticketN, trueMs, gateId) => {
      const local = trueMs - (kit.skew[deviceId] ?? 0);
      return {
        scanId: uuidv7(trueMs),
        deviceId,
        gateId: gateId ?? GATE_OF[deviceId] ?? "gate-a",
        ticketId: seedTicketId(ticketN),
        qr: kit.seed?.qrs[ticketN - 1]?.qr ?? "",
        scannedAt: new Date(local).toISOString(),
        hlc: formatHlc({ wallMs: local, counter: 0, nodeId: deviceId }),
      };
    },
    post: (deviceId, list, token = deviceId) => {
      const batch: SyncBatch = {
        batchId: randomUUID(),
        deviceId,
        deviceTime: new Date(kit.nowMs - (kit.skew[deviceId] ?? 0)).toISOString(),
        hlc: formatHlc({
          wallMs: kit.nowMs - (kit.skew[deviceId] ?? 0),
          counter: 0,
          nodeId: deviceId,
        }),
        scans: list,
      };
      return request(kit.ctx.app)
        .post("/api/v1/sync/scans")
        .set("Authorization", `Bearer ${seedDeviceToken(token)}`)
        .set("Idempotency-Key", batch.batchId)
        .send(batch);
    },
    send: async (deviceId, list) => {
      const res = await kit.post(deviceId, list);
      expect(res.status).toBe(200);
      return SyncResponseSchema.parse(res.body).results;
    },
  };
  kit.ctx = createTestContext({ now: () => new Date(kit.nowMs) });
  return kit;
}
