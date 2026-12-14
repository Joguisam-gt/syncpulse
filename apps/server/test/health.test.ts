import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createPool, type Queryable } from "../src/db.js";

const upDb: Queryable = { query: () => Promise.resolve({ rows: [{ "?column?": 1 }] }) };
const downDb: Queryable = { query: () => Promise.reject(new Error("ECONNREFUSED")) };

describe("GET /health (BD simulada)", () => {
  it("200 y db up cuando SELECT 1 responde", async () => {
    const res = await request(createApp({ db: upDb })).get("/health");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: "ok", db: "up" });
  });

  it("503 y db down cuando la BD falla", async () => {
    const res = await request(createApp({ db: downDb })).get("/health");
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ status: "ok", db: "down" });
  });

  it("404 en JSON para rutas desconocidas", async () => {
    const res = await request(createApp({ db: upDb })).get("/nope");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "not_found" });
  });

  it("400 en JSON si el cuerpo no es JSON válido", async () => {
    const res = await request(createApp({ db: upDb }))
      .post("/health")
      .set("Content-Type", "application/json")
      .send("{malo");
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "invalid_json" });
  });

  it("413 payload_too_large si el cuerpo pasa de 1 MB", async () => {
    const res = await request(createApp({ db: upDb }))
      .post("/health")
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ x: "a".repeat(1024 * 1024 + 1) }));
    expect(res.status).toBe(413);
    expect(res.body).toEqual({ error: "payload_too_large" });
  });

  it("otros 4xx del parser → bad_request, sin el mensaje interno", async () => {
    const res = await request(createApp({ db: upDb }))
      .post("/health")
      .set("Content-Type", "application/json")
      .set("Content-Encoding", "bogus")
      .send("{}");
    expect(res.status).toBe(415);
    expect(res.body).toEqual({ error: "bad_request" });
  });
});

const databaseUrl = process.env["DATABASE_URL"];

describe.skipIf(!databaseUrl)("GET /health (BD real)", () => {
  const pool = createPool(databaseUrl ?? "");
  afterAll(() => pool.end());

  it("200 y db up contra Postgres", async () => {
    const res = await request(createApp({ db: pool })).get("/health");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: "ok", db: "up" });
  });
});
