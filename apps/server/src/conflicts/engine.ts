import { parseHlc, type ConflictKind, type GateDirection } from "@syncpulse/shared";

/**
 * Motor puro de resolución de conflictos (sin BD). Recibe todos los escaneos candidatos
 * y devuelve el estado de cada uno, los checkins deseados y los conflictos deseados. El
 * resultado no depende del orden de entrada: todo se ordena por `(correctedHlc, scanId)`.
 */

export type EnginePolicy = "single_entry" | "entry_exit" | "checkpoints" | "capacity";

export interface EngineEvent {
  policy: EnginePolicy;
  /** Ventana (s) de `duplicate_gate`. */
  duplicateWindowS: number;
  /** Aforo global (política `capacity`); null = sin límite. */
  capacity: number | null;
}

export interface EngineGate {
  id: string;
  zone: string | null;
  direction: GateDirection | null;
  checkpointOrder: number | null;
  capacity: number | null;
}

export interface EngineTicket {
  ticketId: string;
  revokedAt: Date | null;
}

export interface EngineScan {
  scanId: string;
  ticketId: string;
  gateId: string;
  correctedHlc: string;
}

export type EngineStatus = "ACCEPTED" | "DUPLICATE_LOST" | "FLAGGED";

export interface ScanOutcome {
  scanId: string;
  ticketId: string;
  status: EngineStatus;
  /** null salvo en `FLAGGED` (razón = tipo de conflicto). */
  reason: ConflictKind | null;
}

export interface DesiredCheckin {
  scanId: string;
  ticketId: string;
  gateId: string;
  slot: string;
  correctedHlc: string;
}

export interface DesiredConflict {
  kind: ConflictKind;
  ticketId: string;
  scanIds: string[];
  dedupeKey: string;
}

export interface EngineResult {
  outcomes: ScanOutcome[];
  checkins: DesiredCheckin[];
  conflicts: DesiredConflict[];
}

export interface TicketInput {
  event: EngineEvent;
  gates: readonly EngineGate[];
  ticket: EngineTicket;
  scans: readonly EngineScan[];
}

export interface ResolveInput {
  event: EngineEvent;
  gates: readonly EngineGate[];
  tickets: readonly EngineTicket[];
  scans: readonly EngineScan[];
}

const byHlc = (a: EngineScan, b: EngineScan): number =>
  a.correctedHlc < b.correctedHlc
    ? -1
    : a.correctedHlc > b.correctedHlc
      ? 1
      : a.scanId < b.scanId
        ? -1
        : a.scanId > b.scanId
          ? 1
          : 0;

/** Hora corregida (ms) de un escaneo = `wallMs` de su HLC corregido. */
const wallOf = (s: EngineScan): number => parseHlc(s.correctedHlc)?.wallMs ?? 0;

export function dedupeKey(
  kind: ConflictKind,
  ticketId: string,
  scanIds: readonly string[],
): string {
  return `${kind}:${ticketId}:${[...scanIds].sort().join(",")}`;
}

class Collector {
  readonly outcomes: ScanOutcome[] = [];
  readonly checkins: DesiredCheckin[] = [];
  readonly conflicts: DesiredConflict[] = [];

  accept(s: EngineScan, slot: string): void {
    this.outcomes.push({
      scanId: s.scanId,
      ticketId: s.ticketId,
      status: "ACCEPTED",
      reason: null,
    });
    this.checkins.push({
      scanId: s.scanId,
      ticketId: s.ticketId,
      gateId: s.gateId,
      slot,
      correctedHlc: s.correctedHlc,
    });
  }
  lose(s: EngineScan): void {
    this.outcomes.push({
      scanId: s.scanId,
      ticketId: s.ticketId,
      status: "DUPLICATE_LOST",
      reason: null,
    });
  }
  /** Marca el escaneo `FLAGGED`; `keepSlot` conserva su checkin (entró de todos modos). */
  flag(s: EngineScan, kind: ConflictKind, scanIds: readonly string[], keepSlot?: string): void {
    this.outcomes.push({ scanId: s.scanId, ticketId: s.ticketId, status: "FLAGGED", reason: kind });
    if (keepSlot !== undefined) {
      this.checkins.push({
        scanId: s.scanId,
        ticketId: s.ticketId,
        gateId: s.gateId,
        slot: keepSlot,
        correctedHlc: s.correctedHlc,
      });
    }
    this.conflicts.push({
      kind,
      ticketId: s.ticketId,
      scanIds: [...scanIds],
      dedupeKey: dedupeKey(kind, s.ticketId, scanIds),
    });
  }
}

/** ¿`s` es un duplicado entre puertas distintas dentro de la ventana respecto a `ref`? */
function isGateDuplicate(s: EngineScan, ref: EngineScan, windowS: number): boolean {
  return s.gateId !== ref.gateId && wallOf(s) - wallOf(ref) < windowS * 1000;
}

/** Resuelve todos los escaneos de un boleto (las reglas de aforo se aplican aparte). */
export function resolveTicket({ event, gates, ticket, scans }: TicketInput): EngineResult {
  const out = new Collector();
  const gateOf = new Map(gates.map((g) => [g.id, g]));
  const sorted = [...scans].sort(byHlc);

  // Revocado y hora corregida >= revoked_at: no gana, va a supervisor.
  const valid: EngineScan[] = [];
  for (const s of sorted) {
    if (ticket.revokedAt !== null && wallOf(s) >= ticket.revokedAt.getTime()) {
      out.flag(s, "revoked_late", [s.scanId]);
    } else valid.push(s);
  }

  switch (event.policy) {
    case "single_entry":
    case "capacity": {
      let winner: EngineScan | undefined;
      for (const s of valid) {
        if (winner === undefined) {
          winner = s;
          out.accept(s, "entry");
        } else if (isGateDuplicate(s, winner, event.duplicateWindowS)) {
          out.flag(s, "duplicate_gate", [winner.scanId, s.scanId]);
        } else out.lose(s);
      }
      break;
    }
    case "entry_exit": {
      let inside = false;
      let lastEntry: EngineScan | undefined;
      let ins = 0;
      let outs = 0;
      for (const s of valid) {
        const dir = gateOf.get(s.gateId)?.direction ?? "in";
        if (dir === "in") {
          if (!inside || lastEntry === undefined) {
            inside = true;
            lastEntry = s;
            out.accept(s, `in:${String(++ins)}`);
          } else if (isGateDuplicate(s, lastEntry, event.duplicateWindowS)) {
            out.flag(s, "duplicate_gate", [lastEntry.scanId, s.scanId]);
          } else out.lose(s);
        } else if (inside) {
          inside = false;
          out.accept(s, `out:${String(++outs)}`);
        } else out.flag(s, "out_of_order", [s.scanId]);
      }
      break;
    }
    case "checkpoints": {
      const orders = new Set<number>();
      for (const g of gates) if (g.checkpointOrder !== null) orders.add(g.checkpointOrder);
      const winners = new Map<number, EngineScan>();
      const losers: EngineScan[] = [];
      for (const s of valid) {
        const k = gateOf.get(s.gateId)?.checkpointOrder;
        if (k === null || k === undefined) continue; // la validación del sync lo rechaza antes
        if (winners.has(k)) losers.push(s);
        else winners.set(k, s);
      }
      for (const s of losers) out.lose(s);
      for (const [k, s] of [...winners].sort((a, b) => a[0] - b[0])) {
        const outOfOrder = [...orders].some((j) => {
          if (j >= k) return false;
          const w = winners.get(j);
          return w === undefined || w.correctedHlc > s.correctedHlc;
        });
        const slot = `checkpoint:${String(k)}`;
        if (outOfOrder) out.flag(s, "out_of_order", [s.scanId], slot);
        else out.accept(s, slot);
      }
      break;
    }
  }
  return { outcomes: out.outcomes, checkins: out.checkins, conflicts: out.conflicts };
}

/**
 * Aforo (política `capacity`): sobre los checkins ganadores de todo el evento, ordenados
 * por HLC corregido, los que superan el límite de su sala o el global quedan
 * `FLAGGED over_capacity` (conservan el checkin: entraron). Devuelve los `scanId`
 * afectados y sus conflictos.
 */
export function resolveCapacity(
  event: EngineEvent,
  gates: readonly EngineGate[],
  checkins: readonly DesiredCheckin[],
): { over: Set<string>; conflicts: DesiredConflict[] } {
  const gateOf = new Map(gates.map((g) => [g.id, g]));
  const roomKey = (gateId: string): string => gateOf.get(gateId)?.zone ?? gateId;
  const roomLimit = new Map<string, number>();
  for (const g of gates) {
    if (g.capacity === null) continue;
    const key = g.zone ?? g.id;
    roomLimit.set(key, Math.min(roomLimit.get(key) ?? Infinity, g.capacity));
  }

  const ordered = [...checkins].sort((a, b) =>
    a.correctedHlc === b.correctedHlc
      ? a.scanId < b.scanId
        ? -1
        : 1
      : a.correctedHlc < b.correctedHlc
        ? -1
        : 1,
  );
  const seen = new Map<string, number>();
  const over = new Set<string>();
  const conflicts: DesiredConflict[] = [];
  ordered.forEach((c, i) => {
    const room = roomKey(c.gateId);
    const inRoom = (seen.get(room) ?? 0) + 1;
    seen.set(room, inRoom);
    const limit = roomLimit.get(room);
    const overRoom = limit !== undefined && inRoom > limit;
    const overGlobal = event.capacity !== null && i + 1 > event.capacity;
    if (overRoom || overGlobal) {
      over.add(c.scanId);
      conflicts.push({
        kind: "over_capacity",
        ticketId: c.ticketId,
        scanIds: [c.scanId],
        dedupeKey: dedupeKey("over_capacity", c.ticketId, [c.scanId]),
      });
    }
  });
  return { over, conflicts };
}

/** Resuelve todos los boletos y, en política `capacity`, el aforo. Determinista. */
export function resolve({ event, gates, tickets, scans }: ResolveInput): EngineResult {
  const ticketOf = new Map(tickets.map((t) => [t.ticketId, t]));
  const byTicket = new Map<string, EngineScan[]>();
  for (const s of scans) {
    const list = byTicket.get(s.ticketId);
    if (list) list.push(s);
    else byTicket.set(s.ticketId, [s]);
  }

  const outcomes: ScanOutcome[] = [];
  const checkins: DesiredCheckin[] = [];
  const conflicts: DesiredConflict[] = [];
  for (const ticketId of [...byTicket.keys()].sort()) {
    const r = resolveTicket({
      event,
      gates,
      ticket: ticketOf.get(ticketId) ?? { ticketId, revokedAt: null },
      scans: byTicket.get(ticketId) ?? [],
    });
    outcomes.push(...r.outcomes);
    checkins.push(...r.checkins);
    conflicts.push(...r.conflicts);
  }

  if (event.policy === "capacity") {
    const cap = resolveCapacity(event, gates, checkins);
    for (const o of outcomes) {
      if (cap.over.has(o.scanId)) {
        o.status = "FLAGGED";
        o.reason = "over_capacity";
      }
    }
    conflicts.push(...cap.conflicts);
  }

  outcomes.sort((a, b) => (a.scanId < b.scanId ? -1 : a.scanId > b.scanId ? 1 : 0));
  checkins.sort((a, b) => (a.scanId < b.scanId ? -1 : 1));
  conflicts.sort((a, b) => (a.dedupeKey < b.dedupeKey ? -1 : a.dedupeKey > b.dedupeKey ? 1 : 0));
  return { outcomes, checkins, conflicts };
}
