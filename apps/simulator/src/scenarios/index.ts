import { carrera } from "./carrera.js";
import { congreso } from "./congreso.js";
import { reembolso } from "./reembolso.js";
import { reloj } from "./reloj.js";
import { respuestaPerdida } from "./respuesta-perdida.js";
import { tabletRobada } from "./tablet-robada.js";
import { taller } from "./taller.js";
import type { Scenario } from "./types.js";
import { whatsapp } from "./whatsapp.js";

/** Los 8 escenarios del plan, en orden. */
export const SCENARIOS: readonly Scenario[] = [
  congreso,
  whatsapp,
  respuestaPerdida,
  reloj,
  reembolso,
  carrera,
  taller,
  tabletRobada,
];

export const findScenario = (name: string): Scenario | undefined =>
  SCENARIOS.find((s) => s.name === name);

export type { Scenario } from "./types.js";
