import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import type { Queryable } from "../src/db.js";

const db: Queryable = { query: () => Promise.resolve({ rows: [{ "?column?": 1 }] }) };
const origin = "http://localhost:5173";

describe("CORS opcional (WEB_ORIGIN)", () => {
  const make = (webOrigin?: string) => createApp({ db, webOrigin });

  it("con origen: responde cabeceras al origen permitido", async () => {
    const res = await request(make(origin)).get("/health").set("Origin", origin);
    expect(res.headers["access-control-allow-origin"]).toBe(origin);
    expect(res.headers["access-control-expose-headers"]).toBe("Idempotent-Replay");
  });

  it("con origen: preflight 204 con cabeceras permitidas", async () => {
    const res = await request(make(origin))
      .options("/api/v1/sync/scans")
      .set("Origin", origin)
      .set("Access-Control-Request-Method", "POST");
    expect(res.status).toBe(204);
    expect(res.headers["access-control-allow-origin"]).toBe(origin);
    expect(res.headers["access-control-allow-headers"]).toBe(
      "Authorization, Content-Type, Idempotency-Key",
    );
  });

  it("con origen: otro origen no recibe CORS", async () => {
    const res = await request(make(origin)).get("/health").set("Origin", "http://evil.test");
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("sin origen configurado: nada de CORS", async () => {
    const res = await request(make()).get("/health").set("Origin", origin);
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
    const pre = await request(make()).options("/health").set("Origin", origin);
    expect(pre.headers["access-control-allow-origin"]).toBeUndefined();
  });
});
