import { Checks } from "./checks.js";
import { Metrics } from "./metrics.js";
import { BASE_PARAMS, type SimParams } from "./params.js";
import { buildReport, type Report } from "./report.js";
import type { Scenario } from "./scenarios/types.js";
import type { World } from "./world.js";

/** Corre un escenario sobre un mundo limpio y devuelve su informe. */
export async function runScenario(
  world: World,
  scenario: Scenario,
  overrides: Partial<SimParams> = {},
): Promise<Report> {
  const params: SimParams = { ...BASE_PARAMS, ...scenario.defaults, ...overrides };
  const metrics = new Metrics();
  const checks = new Checks();
  const fixture = await scenario.run(world, params, metrics, checks);
  return buildReport(world, scenario, params, fixture, metrics, checks);
}
