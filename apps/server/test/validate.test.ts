import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { parsedQuery, validateBody, validateQuery } from "../src/validate.js";

const Body = z.object({ name: z.string().min(1), qty: z.coerce.number().int() });
const Query = z.object({
  since: z.string().optional(),
  limit: z.coerce.number().int().default(10),
});

function testApp() {
  const app = express();
  app.use(express.json());
  app.post("/echo", validateBody(Body), (req, res) => {
    const body = req.body as z.infer<typeof Body>;
    res.json({ type: typeof body.qty, body });
  });
  app.get("/q", validateQuery(Query), (_req, res) => {
    res.json(parsedQuery(Query, res));
  });
  return app;
}

interface ErrBody {
  error: string;
  details: { path: string; message: string }[];
}

describe("validateBody", () => {
  it("pasa el valor parseado al handler", async () => {
    const res = await request(testApp()).post("/echo").send({ name: "a", qty: "3" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ type: "number", body: { name: "a", qty: 3 } });
  });
  it("400 con detalles path/message", async () => {
    const res = await request(testApp()).post("/echo").send({ name: "", qty: "x" });
    const out = res.body as ErrBody;
    expect(res.status).toBe(400);
    expect(out.error).toBe("validation_error");
    const paths = out.details.map((d) => d.path);
    expect(paths).toEqual(expect.arrayContaining(["name", "qty"]));
    expect(out.details[0]).toHaveProperty("message");
  });
});

describe("validateQuery", () => {
  it("aplica defaults y coerción", async () => {
    const res = await request(testApp()).get("/q?since=abc");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ since: "abc", limit: 10 });
  });
  it("400 si la query es inválida", async () => {
    const res = await request(testApp()).get("/q?limit=zzz");
    expect(res.status).toBe(400);
    expect((res.body as ErrBody).details[0]?.path).toBe("limit");
  });
});
