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
    expect(res.body).toHaveProperty("error");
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
