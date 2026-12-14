import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { formatReport } from "../src/report.js";
import { runScenario } from "../src/runner.js";
import { SCENARIOS, findScenario } from "../src/scenarios/index.js";
import type { SimParams } from "../src/params.js";
import { createWorld, type World } from "../src/world.js";

const hasDb = Boolean(process.env["DATABASE_URL"] ?? process.env["TEST_DATABASE_URL"]);

/** Misma BD de tests que el servidor: `TEST_DATABASE_URL` o `DATABASE_URL` + `_test`. */
function testUrl(): string {
  const explicit = process.env["TEST_DATABASE_URL"];
  if (explicit) return explicit;
  const url = new URL(process.env["DATABASE_URL"] ?? "");
  url.pathname = `${url.pathname}_test`;
  return url.toString();
}

/** Tamaños reducidos para que la suite sea rápida; las expectativas son las mismas. */
const REDUCED: Record<string, Partial<SimParams>> = {
  congreso: { attendees: 120, gates: 3, batch: 20, offlineMin: 40 },
  "respuesta-perdida": { attendees: 12, batch: 5 },
  carrera: { attendees: 12 },
  taller: { attendees: 24, capacity: 20 },
};

describe.skipIf(!hasDb)("simulador: los 8 escenarios del plan", () => {
  let world: World;
  beforeAll(async () => {
    world = await createWorld({ databaseUrl: testUrl() });
  });
  afterAll(async () => {
    await world.close();
  });

  it("hay exactamente 8 escenarios, uno por número", () => {
    expect(SCENARIOS.map((s) => s.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(findScenario("nope")).toBeUndefined();
  });

  for (const scenario of SCENARIOS) {
    it(`escenario ${String(scenario.number)} · ${scenario.name}: todas las expectativas ✓`, async () => {
      const report = await runScenario(world, scenario, REDUCED[scenario.name] ?? {});
      const failed = report.expectations.filter((e) => !e.ok);
      expect(failed, formatReport(report)).toEqual([]);
      expect(report.totals.lost).toBe(0);
      expect(report.totals.doubleAdmissions).toBe(0);
    }, 60_000);
  }

  it("con caos (respuestas perdidas y relojes desfasados) las expectativas se mantienen", async () => {
    for (const name of ["congreso", "carrera", "taller", "whatsapp"]) {
      const scenario = findScenario(name);
      if (!scenario) throw new Error(name);
      const report = await runScenario(world, scenario, {
        ...REDUCED[name],
        chaos: ["drop-response", "clock-skew"],
        seed: 5,
      });
      expect(report.expectations.filter((e) => !e.ok)).toEqual([]);
    }
  }, 60_000);

  it("misma semilla, mismo informe (reproducible)", async () => {
    const scenario = findScenario("congreso");
    if (!scenario) throw new Error("congreso");
    const opts = { ...REDUCED["congreso"], chaos: ["drop-response" as const], seed: 9 };
    const a = await runScenario(world, scenario, opts);
    const b = await runScenario(world, scenario, opts);
    expect(b.traffic).toEqual(a.traffic);
    expect(b.stats.gates).toEqual(a.stats.gates);
  }, 60_000);
});
