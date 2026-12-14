import { execute, fail, overridesFrom, parse } from "./cli.js";
import { congreso } from "./scenarios/congreso.js";

const HELP = `Uso: npm run sim -- [opciones]
Congreso parametrizable contra un servidor en proceso (BD <db>_demo, reloj virtual).

  --gates N       puertas (def. 4)
  --attendees N   asistentes (def. 2000)
  --offline MIN   minutos sin red desde el inicio (def. 40)
  --batch N       escaneos por lote (def. 200)
  --chaos LISTA   drop-response,clock-skew
  --seed N        semilla del PRNG (def. 1)
  --sync-every S  segundos entre intentos de sync (def. 30)
  --json          informe en JSON
Salida 1 si falla alguna expectativa.`;

try {
  const { values, positionals } = parse(process.argv.slice(2));
  if (values.help) {
    console.log(HELP);
  } else {
    if (positionals.length > 0) throw new Error(`Argumento inesperado «${positionals.join(" ")}»`);
    process.exitCode = await execute([congreso], overridesFrom(values), values.json ?? false);
  }
} catch (err) {
  fail(err);
}
