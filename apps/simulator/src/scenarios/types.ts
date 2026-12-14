import type { Checks } from "../checks.js";
import type { Fixture } from "../fixtures.js";
import type { Metrics } from "../metrics.js";
import type { SimParams } from "../params.js";
import type { World } from "../world.js";

export interface Scenario {
  /** Nombre en la CLI (`npm run demo -- <name>`). */
  name: string;
  /** Número del escenario en el plan (1–8). */
  number: number;
  title: string;
  description: string;
  /** Tamaños por defecto; la CLI y los tests los sobrescriben. */
  defaults: Partial<SimParams>;
  /** Monta el escenario sobre un mundo vacío y anota expectativas en `checks`. */
  run: (world: World, params: SimParams, metrics: Metrics, checks: Checks) => Promise<Fixture>;
}
