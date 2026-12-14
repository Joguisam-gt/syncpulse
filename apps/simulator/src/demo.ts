import { execute, fail, overridesFrom, parse } from "./cli.js";
import { SCENARIOS, findScenario } from "./scenarios/index.js";

const HELP = `Uso: npm run demo -- <escenario>|all|--list [opciones]
Reproduce los escenarios del plan y comprueba sus expectativas (salida 1 si falla alguna).

  --list          muestra los escenarios
  all             los 8 escenarios en orden
  --attendees N --gates N --offline MIN --batch N --capacity N --chaos LISTA --seed N --json
                  sobrescriben los tamaños por defecto del escenario`;

try {
  const { values, positionals } = parse(process.argv.slice(2));
  const list = values.list ?? false;
  if (values.help || (positionals.length === 0 && !list)) {
    console.log(HELP);
  } else if (list) {
    for (const s of SCENARIOS)
      console.log(`${String(s.number)}. ${s.name.padEnd(18)} ${s.description}`);
  } else {
    const names = positionals.includes("all") ? SCENARIOS.map((s) => s.name) : positionals;
    const chosen = names.map((n) => {
      const s = findScenario(n);
      if (!s) throw new Error(`Escenario desconocido «${n}». Usa --list.`);
      return s;
    });
    process.exitCode = await execute(chosen, overridesFrom(values), values.json ?? false);
  }
} catch (err) {
  fail(err);
}
