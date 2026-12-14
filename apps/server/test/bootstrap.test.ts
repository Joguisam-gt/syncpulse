import request from "supertest";
import { describe, expect, it } from "vitest";
import { createAppFromEnv, parsePoolMax, useSessionTimeouts } from "../src/bootstrap.js";

const URL = "postgres://u:p@127.0.0.1:1/db";
const LONG = "k".repeat(40);

describe("createAppFromEnv (entrada serverless)", () => {
  it("crea la app y /health responde sin tocar la red (BD caída → 503, JSON)", async () => {
    const { app, pool } = createAppFromEnv({ DATABASE_URL: URL, DB_POOL_MAX: "2" });
    try {
      const res = await request(app).get("/health");
      expect(res.status).toBe(503);
      expect(res.body).toMatchObject({ status: "ok", db: "down" });
      expect(pool.options.max).toBe(2);
    } finally {
      await pool.end();
    }
  });

  it("sin DATABASE_URL lanza un error claro", () => {
    expect(() => createAppFromEnv({})).toThrow(/Falta DATABASE_URL/);
  });

  it("con NODE_ENV=production y claves cortas lanza error", () => {
    expect(() =>
      createAppFromEnv({
        NODE_ENV: "production",
        DATABASE_URL: URL,
        ADMIN_KEY: "corta",
        PAIRING_KEY: LONG,
      }),
    ).toThrow(/Configuración insegura[\s\S]*ADMIN_KEY/);
  });

  it("con NODE_ENV=production y claves largas arranca", async () => {
    const { pool } = createAppFromEnv({
      NODE_ENV: "production",
      DATABASE_URL: URL,
      ADMIN_KEY: LONG,
      PAIRING_KEY: LONG,
    });
    await pool.end();
  });
});

describe("parsePoolMax", () => {
  it("10 por defecto, acepta enteros ≥ 1 y rechaza el resto", () => {
    expect(parsePoolMax(undefined)).toBe(10);
    expect(parsePoolMax("")).toBe(10);
    expect(parsePoolMax("3")).toBe(3);
    expect(() => parsePoolMax("0")).toThrow(/DB_POOL_MAX/);
    expect(() => parsePoolMax("abc")).toThrow(/DB_POOL_MAX/);
  });
});

describe("useSessionTimeouts", () => {
  it("se desactivan con el pooler de Neon y se pueden forzar", () => {
    const pooled = "postgres://u:p@ep-x-pooler.eu-central-1.aws.neon.tech/db";
    expect(useSessionTimeouts(URL, {})).toBe(true);
    expect(useSessionTimeouts(pooled, {})).toBe(false);
    expect(useSessionTimeouts(pooled, { DB_SESSION_TIMEOUTS: "on" })).toBe(true);
    expect(useSessionTimeouts(URL, { DB_SESSION_TIMEOUTS: "off" })).toBe(false);
  });
});
