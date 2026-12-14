/**
 * Comprobaciones de configuración al arrancar. Funciones puras sobre un `env` inyectable
 * (por defecto `process.env`) para poder testearlas sin tocar el proceso.
 */
export type Env = Record<string, string | undefined>;

/** Longitud mínima de `ADMIN_KEY` y `PAIRING_KEY` en producción. */
export const MIN_SECRET_LENGTH = 32;
/** Marca de los valores de ejemplo de `.env.example`. */
const EXAMPLE_MARKER = "change-me";
const SECRET_VARS = ["ADMIN_KEY", "PAIRING_KEY"] as const;

/**
 * Con `NODE_ENV=production` devuelve un error por cada clave (`ADMIN_KEY`, `PAIRING_KEY`)
 * definida con menos de 32 caracteres o con el valor de ejemplo (`change-me`). Una clave
 * vacía o sin definir desactiva su función (503) y no es un error. Fuera de producción: [].
 */
export function productionSecretErrors(env: Env = process.env): string[] {
  if (env["NODE_ENV"] !== "production") return [];
  const errors: string[] = [];
  for (const name of SECRET_VARS) {
    const value = env[name];
    if (!value) continue;
    if (value.toLowerCase().includes(EXAMPLE_MARKER)) {
      errors.push(`${name} contiene el valor de ejemplo "${EXAMPLE_MARKER}".`);
    } else if (value.length < MIN_SECRET_LENGTH) {
      errors.push(`${name} debe tener al menos ${String(MIN_SECRET_LENGTH)} caracteres.`);
    }
  }
  return errors;
}

/**
 * Valor de `app.set("trust proxy", …)` a partir de `TRUST_PROXY`. Sin definir, vacío o
 * `false` → desactivado (la IP es la del socket). `true`, un número de saltos o una lista
 * de IPs/subredes (`loopback, 10.0.0.0/8`) se pasan a Express tal cual.
 */
export function parseTrustProxy(value: string | undefined): boolean | number | string {
  const v = value?.trim() ?? "";
  if (v === "" || v === "false" || v === "0") return false;
  if (v === "true") return true;
  if (/^\d+$/.test(v)) return Number(v);
  return v;
}

/**
 * Guarda de `npm run db:seed`: el seed crea dispositivos con tokens públicos
 * (`seed-token-<id>`), así que con `NODE_ENV=production` se bloquea salvo `ALLOW_SEED=1`.
 * Devuelve el motivo del bloqueo o `null` si se puede sembrar.
 */
export function seedBlockedReason(env: Env = process.env): string | null {
  if (env["NODE_ENV"] !== "production" || env["ALLOW_SEED"] === "1") return null;
  return (
    "db:seed bloqueado con NODE_ENV=production: crea dispositivos con tokens públicos " +
    "(seed-token-<id>). Si de verdad quieres sembrar esta BD, usa ALLOW_SEED=1."
  );
}
