import { describe, expect, it } from "vitest";
import { z } from "zod";
import { uuidv7 } from "../src/uuid.js";

describe("uuidv7", () => {
  it("genera UUID v7 válidos", () => {
    for (let i = 0; i < 50; i++) expect(z.uuidv7().safeParse(uuidv7()).success).toBe(true);
  });
  it("ordena por milisegundo", () => {
    const ids = [1_700_000_000_000, 1_700_000_000_001, 1_700_000_005_000].map((ms) => uuidv7(ms));
    expect([...ids].sort()).toEqual(ids);
  });
  it("codifica el tiempo en los primeros 48 bits", () => {
    const ms = 1_700_000_000_123;
    const id = uuidv7(ms).replaceAll("-", "");
    expect(Number.parseInt(id.slice(0, 12), 16)).toBe(ms);
  });
  it("es único", () => {
    expect(new Set(Array.from({ length: 5000 }, () => uuidv7())).size).toBe(5000);
  });
});
