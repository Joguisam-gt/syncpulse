import { describe, expect, it } from "vitest";
import {
  API_VERSION,
  ConflictListSchema,
  ConflictQuerySchema,
  ConflictSchema,
  ResolveConflictRequestSchema,
  ManifestSchema,
  MAX_SCANS_PER_BATCH,
  ScanRecordSchema,
  ScanResultSchema,
  SyncBatchSchema,
  SyncResponseSchema,
} from "../src/index.js";

const V7 = "0190a5c8-7b1e-7c3a-9f2e-3d4b5a6c7d8e";
const V4 = "3b241101-e2bb-4255-8caf-4136c566a962";
const HLC = "1765000000000-000001-dev1";

const scan = (over: Record<string, unknown> = {}) => ({
  scanId: V7,
  deviceId: "dev1",
  gateId: "gate-A",
  ticketId: "t-1",
  qr: "SP1.payload.firma",
  scannedAt: "2026-05-01T08:02:10.000Z",
  hlc: HLC,
  ...over,
});
const batch = (over: Record<string, unknown> = {}) => ({
  batchId: V4,
  deviceId: "dev1",
  deviceTime: "2026-05-01T08:05:00+02:00",
  hlc: HLC,
  scans: [scan()],
  ...over,
});

describe("API_VERSION", () => {
  it("se mantiene", () => {
    expect(API_VERSION).toBe("v1");
  });
});

describe("ScanRecordSchema", () => {
  it("acepta un escaneo válido (con offset)", () => {
    expect(ScanRecordSchema.safeParse(scan()).success).toBe(true);
    expect(
      ScanRecordSchema.safeParse(scan({ scannedAt: "2026-05-01T08:02:10-06:00" })).success,
    ).toBe(true);
  });
  it("rechaza UUID que no es v7", () => {
    expect(ScanRecordSchema.safeParse(scan({ scanId: V4 })).success).toBe(false);
    expect(ScanRecordSchema.safeParse(scan({ scanId: "nope" })).success).toBe(false);
  });
  it("rechaza fecha sin zona o inválida", () => {
    expect(ScanRecordSchema.safeParse(scan({ scannedAt: "2026-05-01T08:02:10" })).success).toBe(
      false,
    );
    expect(ScanRecordSchema.safeParse(scan({ scannedAt: "ayer" })).success).toBe(false);
  });
  it("rechaza strings vacíos o demasiado largos", () => {
    expect(ScanRecordSchema.safeParse(scan({ ticketId: "" })).success).toBe(false);
    expect(ScanRecordSchema.safeParse(scan({ gateId: "x".repeat(129) })).success).toBe(false);
    expect(ScanRecordSchema.safeParse(scan({ deviceId: "x".repeat(128) })).success).toBe(true);
    expect(ScanRecordSchema.safeParse(scan({ qr: "" })).success).toBe(false);
    expect(ScanRecordSchema.safeParse(scan({ qr: "x".repeat(1025) })).success).toBe(false);
    expect(ScanRecordSchema.safeParse(scan({ qr: "x".repeat(1024) })).success).toBe(true);
  });
  it("rechaza HLC inválido y campos ausentes", () => {
    expect(ScanRecordSchema.safeParse(scan({ hlc: "1-2-3" })).success).toBe(false);
    const sinHlc: Record<string, unknown> = scan();
    delete sinHlc["hlc"];
    expect(ScanRecordSchema.safeParse(sinHlc).success).toBe(false);
  });
});

describe("SyncBatchSchema", () => {
  it("acepta un lote válido", () => {
    expect(SyncBatchSchema.safeParse(batch()).success).toBe(true);
  });
  it("rechaza lote vacío y más de 500 escaneos", () => {
    expect(SyncBatchSchema.safeParse(batch({ scans: [] })).success).toBe(false);
    const ok = Array.from({ length: MAX_SCANS_PER_BATCH }, () => scan());
    expect(SyncBatchSchema.safeParse(batch({ scans: ok })).success).toBe(true);
    expect(SyncBatchSchema.safeParse(batch({ scans: [...ok, scan()] })).success).toBe(false);
  });
  it("rechaza escaneos de otro dispositivo", () => {
    const r = SyncBatchSchema.safeParse(batch({ scans: [scan(), scan({ deviceId: "otro" })] }));
    expect(r.success).toBe(false);
  });
  it("rechaza batchId no UUID, deviceTime sin zona y hlc inválido", () => {
    expect(SyncBatchSchema.safeParse(batch({ batchId: "x" })).success).toBe(false);
    expect(SyncBatchSchema.safeParse(batch({ deviceTime: "2026-05-01T08:05:00" })).success).toBe(
      false,
    );
    expect(SyncBatchSchema.safeParse(batch({ hlc: "x" })).success).toBe(false);
  });
});

describe("ScanResultSchema / SyncResponseSchema", () => {
  it("acepta todos los estados; reason opcional en los no conflictivos", () => {
    for (const status of ["ACCEPTED", "REPLAY", "DUPLICATE_LOST"]) {
      expect(ScanResultSchema.safeParse({ scanId: V7, status }).success).toBe(true);
    }
  });
  it("exige reason en REJECTED y FLAGGED", () => {
    for (const status of ["REJECTED", "FLAGGED"]) {
      expect(ScanResultSchema.safeParse({ scanId: V7, status }).success).toBe(false);
      expect(
        ScanResultSchema.safeParse({ scanId: V7, status, reason: "firma inválida" }).success,
      ).toBe(true);
    }
  });
  it("rechaza estado desconocido", () => {
    expect(ScanResultSchema.safeParse({ scanId: V7, status: "OK" }).success).toBe(false);
  });
  it("SyncResponse valida lote y resultados", () => {
    const ok = { batchId: V4, results: [{ scanId: V7, status: "ACCEPTED" }] };
    expect(SyncResponseSchema.safeParse(ok).success).toBe(true);
    expect(
      SyncResponseSchema.safeParse({ ...ok, results: [{ scanId: V7, status: "X" }] }).success,
    ).toBe(false);
  });
});

describe("ManifestSchema", () => {
  const m = (over: Record<string, unknown> = {}) => ({
    eventId: "ev-1",
    publicKey: "pk",
    policy: "single_entry",
    gate: { gateId: "g-1", zone: null, direction: "in" },
    cursor: "",
    nextCursor: "abc123",
    tickets: [
      { ticketId: "t-1", zona: "VIP", status: "valid", updatedAt: "2026-05-01T08:00:00Z" },
      { ticketId: "t-2", zona: "GEN", status: "revoked", updatedAt: "2026-05-01T08:01:00Z" },
    ],
    ...over,
  });
  it("acepta manifiesto válido (también sin boletos)", () => {
    expect(ManifestSchema.safeParse(m()).success).toBe(true);
    expect(ManifestSchema.safeParse(m({ tickets: [] })).success).toBe(true);
    expect(ManifestSchema.safeParse(m({ gate: null })).success).toBe(true);
  });
  it("exige publicKey y policy válida", () => {
    expect(ManifestSchema.safeParse(m({ publicKey: undefined })).success).toBe(false);
    expect(ManifestSchema.safeParse(m({ policy: "x" })).success).toBe(false);
  });
  it("rechaza status inválido, nextCursor vacío y fecha mala", () => {
    const bad = { ticketId: "t", zona: "Z", status: "pending", updatedAt: "2026-05-01T08:00:00Z" };
    expect(ManifestSchema.safeParse(m({ tickets: [bad] })).success).toBe(false);
    expect(ManifestSchema.safeParse(m({ nextCursor: "" })).success).toBe(false);
    expect(
      ManifestSchema.safeParse(m({ tickets: [{ ...bad, status: "valid", updatedAt: "hoy" }] }))
        .success,
    ).toBe(false);
  });
});

describe("esquemas de conflictos", () => {
  const conflict = {
    id: V4,
    eventId: "evt",
    ticketId: "t-1",
    kind: "duplicate_gate",
    status: "open",
    scans: [
      {
        scanId: V7,
        gateId: "gate-A",
        deviceId: "dev1",
        scannedAt: "2026-05-01T08:02:10.000Z",
        correctedHlc: HLC,
        status: "ACCEPTED",
      },
    ],
    resolution: null,
    createdAt: "2026-05-01T08:03:00.000Z",
    resolvedAt: null,
  };

  it("Conflict y ConflictList válidos", () => {
    expect(ConflictSchema.safeParse(conflict).success).toBe(true);
    expect(ConflictListSchema.safeParse({ eventId: "evt", conflicts: [conflict] }).success).toBe(
      true,
    );
    const resolved = {
      ...conflict,
      status: "resolved",
      resolution: { decision: "deny", note: "QR compartido" },
      resolvedAt: "2026-05-01T09:00:00.000Z",
    };
    expect(ConflictSchema.safeParse(resolved).success).toBe(true);
  });
  it("Conflict rechaza kind/status desconocidos y HLC inválido", () => {
    expect(ConflictSchema.safeParse({ ...conflict, kind: "otro" }).success).toBe(false);
    expect(ConflictSchema.safeParse({ ...conflict, status: "closed" }).success).toBe(false);
    const bad = { ...conflict, scans: [{ ...conflict.scans[0], correctedHlc: "x" }] };
    expect(ConflictSchema.safeParse(bad).success).toBe(false);
  });
  it("ResolveConflictRequest: decision approve|deny, note opcional", () => {
    expect(ResolveConflictRequestSchema.safeParse({ decision: "approve" }).success).toBe(true);
    expect(ResolveConflictRequestSchema.safeParse({ decision: "deny", note: "ok" }).success).toBe(
      true,
    );
    expect(ResolveConflictRequestSchema.safeParse({ decision: "maybe" }).success).toBe(false);
    expect(ResolveConflictRequestSchema.safeParse({}).success).toBe(false);
    expect(
      ResolveConflictRequestSchema.safeParse({ decision: "deny", note: "x".repeat(501) }).success,
    ).toBe(false);
  });
  it("ConflictQuery: status por defecto open", () => {
    expect(ConflictQuerySchema.parse({}).status).toBe("open");
    expect(ConflictQuerySchema.parse({ status: "all" }).status).toBe("all");
    expect(ConflictQuerySchema.safeParse({ status: "x" }).success).toBe(false);
  });
});
