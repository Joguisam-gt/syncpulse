import { parseArgs } from "node:util";
import { parseChaos, type SimParams } from "./params.js";
import { formatReport, type Report } from "./report.js";
import { runScenario } from "./runner.js";
import type { Scenario } from "./scenarios/types.js";
import { createWorld } from "./world.js";

export const SIZE_OPTIONS = {
  gates: { type: "string" },
  attendees: { type: "string" },
  offline: { type: "string" },
  batch: { type: "string" },
  chaos: { type: "string" },
  seed: { type: "string" },
  "sync-every": { type: "string" },
  capacity: { type: "string" },
  json: { type: "boolean" },
  list: { type: "boolean" },
  help: { type: "boolean", short: "h" },
} as const;

type Values = ReturnType<
  typeof parseArgs<{ options: typeof SIZE_OPTIONS; allowPositionals: true }>
>["values"];

function int(name: string, text: string | undefined, min: number): number | undefined {
  if (text === undefined) return undefined;
  const n = Number(text);
  if (!Number.isInteger(n) || n < min)
    throw new Error(`--${name} debe ser un entero ≥ ${String(min)}`);
  return n;
}

/** Convierte las opciones de la CLI en sobrescrituras de parámetros (solo las dadas). */
export function overridesFrom(v: Values): Partial<SimParams> {
  const o: Partial<SimParams> = {};
  const set = <K extends keyof SimParams>(k: K, val: SimParams[K] | undefined) => {
    if (val !== undefined) o[k] = val;
  };
  set("gates", int("gates", v.gates, 1));
  set("attendees", int("attendees", v.attendees, 1));
  set("offlineMin", int("offline", v.offline, 0));
  set("batch", int("batch", v.batch, 1));
  set("seed", int("seed", v.seed, 0));
  set("syncEveryS", int("sync-every", v["sync-every"], 1));
  set("capacity", int("capacity", v.capacity, 1));
  if (v.chaos !== undefined) o.chaos = parseChaos(v.chaos);
  return o;
}

export function parse(argv: string[]) {
  return parseArgs({ args: argv, options: SIZE_OPTIONS, allowPositionals: true });
}

/** Corre los escenarios dados, imprime los informes y devuelve el código de salida. */
export async function execute(
  scenarios: readonly Scenario[],
  overrides: Partial<SimParams>,
  json: boolean,
): Promise<number> {
  const world = await createWorld();
  const reports: Report[] = [];
  try {
    for (const scenario of scenarios) {
      const report = await runScenario(world, scenario, overrides);
      reports.push(report);
      if (!json) console.log(formatReport(report));
    }
  } finally {
    await world.close();
  }
  if (json) console.log(JSON.stringify(reports.length === 1 ? reports[0] : reports, null, 2));
  else if (reports.length > 1) {
    console.log("Resumen");
    for (const r of reports) {
      console.log(`  ${r.ok ? "✓" : "✗"} ${String(r.number)}. ${r.title}`);
    }
  }
  return reports.every((r) => r.ok) ? 0 : 1;
}

export function fail(err: unknown): never {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(2);
}
