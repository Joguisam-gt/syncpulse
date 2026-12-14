import { and, eq, sql } from "drizzle-orm";
import { schema } from "@syncpulse/server";
import type { EventStats } from "@syncpulse/shared";
import type { Checks, Expectation } from "./checks.js";
import { fetchStats } from "./common.js";
import type { Fixture } from "./fixtures.js";
import type { Metrics } from "./metrics.js";
import type { SimParams } from "./params.js";
import type { Scenario } from "./scenarios/types.js";
import type { World } from "./world.js";

export interface Report {
  scenario: string;
  number: number;
  title: string;
  description: string;
  params: SimParams;
  totals: {
    sent: number;
    delivered: number;
    accepted: number;
    flagged: number;
    duplicateLost: number;
    rejected: number;
    replayResponses: number;
    /** Escaneos entregados (200) que no constan en la BD o en la respuesta. */
    lost: number;
    /** Boletos con más de un checkin en el mismo hueco, o admitidos de más. */
    doubleAdmissions: number;
  };
  traffic: {
    batches: number;
    attempts: number;
    retries: number;
    droppedResponses: number;
    idempotentReplays: number;
    nonIdenticalRetries: number;
    httpErrors: Record<number, number>;
  };
  stats: EventStats;
  expectations: Expectation[];
  ok: boolean;
}

/** Invariantes que deben cumplirse en toda ejecución, sea cual sea el escenario. */
async function invariants(
  world: World,
  fixture: Fixture,
  metrics: Metrics,
  stats: EventStats,
  checks: Checks,
): Promise<{ lost: number; doubleAdmissions: number }> {
  const rows = await world.orm
    .select({ scanId: schema.scans.scanId })
    .from(schema.scans)
    .where(eq(schema.scans.eventId, fixture.eventId));
  const stored = new Set(rows.map((r) => r.scanId));
  let lost = metrics.missingInResponse;
  for (const id of metrics.delivered) if (!stored.has(id)) lost++;

  const dup = await world.orm.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM (
      SELECT 1 FROM checkins WHERE event_id = ${fixture.eventId}
      GROUP BY ticket_id, slot HAVING count(*) > 1) d`);
  let doubleAdmissions = dup.rows[0]?.n ?? 0;
  if (stats.tickets.admitted > stats.tickets.total) doubleAdmissions++;
  if (
    (stats.policy === "single_entry" || stats.policy === "capacity") &&
    stats.checkins !== stats.tickets.admitted
  ) {
    doubleAdmissions += Math.abs(stats.checkins - stats.tickets.admitted);
  }
  const storedReplay = await world.orm
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.scans)
    .where(and(eq(schema.scans.eventId, fixture.eventId), eq(schema.scans.status, "REPLAY")));

  checks.eq("invariante: 0 escaneos perdidos", lost, 0);
  checks.eq("invariante: 0 admisiones dobles", doubleAdmissions, 0);
  checks.eq(
    "invariante: reintentos con respuesta idéntica (Idempotent-Replay)",
    metrics.nonIdenticalRetries + metrics.protocolErrors,
    0,
  );
  checks.eq("invariante: ningún escaneo se guarda como REPLAY", storedReplay[0]?.n ?? 0, 0);
  return { lost, doubleAdmissions };
}

export async function buildReport(
  world: World,
  scenario: Scenario,
  params: SimParams,
  fixture: Fixture,
  metrics: Metrics,
  checks: Checks,
): Promise<Report> {
  const stats = await fetchStats(world, fixture.eventId);
  const { lost, doubleAdmissions } = await invariants(world, fixture, metrics, stats, checks);
  const by = stats.scans.byStatus;
  return {
    scenario: scenario.name,
    number: scenario.number,
    title: scenario.title,
    description: scenario.description,
    params,
    totals: {
      sent: metrics.sent.size,
      delivered: metrics.delivered.size,
      accepted: by.ACCEPTED,
      flagged: by.FLAGGED,
      duplicateLost: by.DUPLICATE_LOST,
      rejected: by.REJECTED,
      replayResponses: metrics.replayResults,
      lost,
      doubleAdmissions,
    },
    traffic: {
      batches: metrics.batches,
      attempts: metrics.attempts,
      retries: metrics.retries,
      droppedResponses: metrics.droppedResponses,
      idempotentReplays: metrics.idempotentReplays,
      nonIdenticalRetries: metrics.nonIdenticalRetries,
      httpErrors: { ...metrics.httpErrors },
    },
    stats,
    expectations: checks.list,
    ok: checks.list.every((e) => e.ok),
  };
}

const hhmm = (iso: string): string => iso.slice(11, 16);

/** Informe legible: totales, tráfico, conflictos, ingresos por puerta/minuto y expectativas. */
export function formatReport(r: Report): string {
  const t = r.totals;
  const tr = r.traffic;
  const s = r.stats;
  const out: string[] = [];
  out.push(`== Escenario ${String(r.number)} · ${r.title} (${r.scenario}) ==`, r.description, "");
  out.push(
    `Parámetros: ${String(r.params.gates)} puertas, ${String(r.params.attendees)} asistentes, offline ${String(r.params.offlineMin)} min, lote ${String(r.params.batch)}, caos [${r.params.chaos.join(", ") || "ninguno"}], semilla ${String(r.params.seed)}`,
    "",
    "Escaneos",
    `  enviados ${String(t.sent)} · aceptados ${String(t.accepted)} · flagged ${String(t.flagged)} · duplicate_lost ${String(t.duplicateLost)} · rechazados ${String(t.rejected)}`,
    `  perdidos ${String(t.lost)} · duplicados (admisión doble) ${String(t.doubleAdmissions)} · REPLAY en respuestas ${String(t.replayResponses)}`,
    "Tráfico",
    `  lotes ${String(tr.batches)} · intentos ${String(tr.attempts)} · reintentos ${String(tr.retries)} · respuestas perdidas ${String(tr.droppedResponses)} · Idempotent-Replay ${String(tr.idempotentReplays)} · no idénticas ${String(tr.nonIdenticalRetries)}`,
  );
  const errs = Object.entries(tr.httpErrors);
  if (errs.length > 0)
    out.push(`  errores HTTP: ${errs.map(([c, n]) => `${c}×${String(n)}`).join(", ")}`);
  const kinds = Object.entries(s.conflicts.byKind).filter(([, n]) => n > 0);
  out.push(
    "Boletos y conflictos",
    `  boletos ${String(s.tickets.total)} (válidos ${String(s.tickets.valid)}, revocados ${String(s.tickets.revoked)}) · admitidos ${String(s.tickets.admitted)} · pendientes ${String(s.tickets.pending)} · checkins ${String(s.checkins)}`,
    `  conflictos abiertos ${String(s.conflicts.open)} · resueltos ${String(s.conflicts.resolved)}${kinds.length ? ` · ${kinds.map(([k, n]) => `${k}×${String(n)}`).join(", ")}` : ""}`,
  );

  const minutes = [...new Set(s.gates.flatMap((g) => g.perMinute.map((m) => m.minute)))].sort();
  if (minutes.length > 0 && minutes.length <= 90) {
    out.push("Ingresos por puerta y minuto (hora corregida)");
    out.push(
      `  ${"min".padEnd(6)}${s.gates.map((g) => g.name.slice(0, 10).padStart(11)).join("")}`,
    );
    for (const minute of minutes) {
      const cells = s.gates.map((g) =>
        String(g.perMinute.find((m) => m.minute === minute)?.count ?? 0).padStart(11),
      );
      out.push(`  ${hhmm(minute).padEnd(6)}${cells.join("")}`);
    }
  } else if (minutes.length > 90) {
    for (const g of s.gates) {
      const peak = g.perMinute.reduce((a, m) => Math.max(a, m.count), 0);
      out.push(
        `  ${g.name}: ${String(g.perMinute.length)} minutos con ingresos, pico ${String(peak)}/min`,
      );
    }
  }

  out.push("Expectativas");
  for (const e of r.expectations) {
    out.push(
      `  ${e.ok ? "✓" : "✗"} ${e.label}${e.ok || e.detail === undefined ? "" : ` (${e.detail})`}`,
    );
  }
  const failed = r.expectations.filter((e) => !e.ok).length;
  out.push(
    failed === 0
      ? `Resultado: OK (${String(r.expectations.length)} expectativas)`
      : `Resultado: FALLA (${String(failed)} de ${String(r.expectations.length)} expectativas)`,
    "",
  );
  return out.join("\n");
}
