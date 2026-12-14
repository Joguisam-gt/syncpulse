import { describe, expect, it } from "vitest";
import { compare, formatHlc, HlcSchema, parseHlc, receive, tick, type Hlc } from "../src/index.js";

const h = (wallMs: number, counter: number, nodeId = "a"): Hlc => ({ wallMs, counter, nodeId });

describe("HLC tick", () => {
  it("con reloj físico adelantado reinicia el contador", () => {
    expect(tick(h(100, 5), 200)).toEqual(h(200, 0));
  });
  it("con mismo ms o reloj atrasado incrementa el contador", () => {
    expect(tick(h(100, 5), 100)).toEqual(h(100, 6));
    expect(tick(h(100, 5), 50)).toEqual(h(100, 6));
  });
  it("es monótono estricto", () => {
    let c = h(0, 0);
    for (const now of [10, 10, 5, 20, 20, 1]) {
      const n = tick(c, now);
      expect(compare(c, n)).toBe(-1);
      c = n;
    }
  });
  it("falla si el contador se desborda", () => {
    expect(() => tick(h(100, 999999), 100)).toThrow(RangeError);
  });
});

describe("HLC receive", () => {
  it("remoto adelantado: adopta su wallMs y counter+1", () => {
    expect(receive(h(100, 2), h(300, 7, "b"), 150)).toEqual(h(300, 8));
  });
  it("remoto atrasado: conserva el local", () => {
    expect(receive(h(300, 2), h(100, 9, "b"), 150)).toEqual(h(300, 3));
  });
  it("mismo wallMs: máximo de contadores + 1", () => {
    expect(receive(h(300, 2), h(300, 9, "b"), 150)).toEqual(h(300, 10));
  });
  it("el reloj físico domina: contador a 0", () => {
    expect(receive(h(100, 2), h(100, 9, "b"), 500)).toEqual(h(500, 0));
  });
  it("el resultado es mayor que local y remoto", () => {
    const l = h(100, 2);
    const r = h(100, 9, "b");
    const n = receive(l, r, 50);
    expect(compare(n, l)).toBe(1);
    expect(compare(n, r)).toBe(1);
  });
});

describe("HLC compare y formato", () => {
  it("ordena por wallMs, counter y nodeId", () => {
    expect(compare(h(1, 0), h(2, 0))).toBe(-1);
    expect(compare(h(2, 0), h(1, 9))).toBe(1);
    expect(compare(h(1, 1), h(1, 2))).toBe(-1);
    expect(compare(h(1, 1, "a"), h(1, 1, "b"))).toBe(-1);
    expect(compare(h(1, 1, "b"), h(1, 1, "a"))).toBe(1);
    expect(compare(h(1, 1), h(1, 1))).toBe(0);
  });
  it("ida y vuelta format/parse", () => {
    const x = h(1_765_000_000_000, 42, "tablet-01");
    expect(formatHlc(x)).toBe("1765000000000-000042-tablet-01");
    expect(parseHlc(formatHlc(x))).toEqual(x);
  });
  it("el orden lexicográfico coincide con compare", () => {
    const items = [
      h(9, 0, "z"),
      h(1_765_000_000_000, 1, "b"),
      h(1_765_000_000_000, 1, "a"),
      h(1_765_000_000_000, 10, "a"),
      h(1_765_000_000_001, 0, "a"),
      h(0, 0, "a"),
    ];
    const byCompare = [...items].sort(compare).map(formatHlc);
    const byString = items.map(formatHlc).sort();
    expect(byString).toEqual(byCompare);
  });
  it("rechaza valores fuera de rango o inválidos", () => {
    expect(() => formatHlc(h(-1, 0))).toThrow(RangeError);
    expect(() => formatHlc(h(1, 1_000_000))).toThrow(RangeError);
    expect(() => formatHlc(h(1, 0, "no válido"))).toThrow(RangeError);
    expect(parseHlc("basura")).toBeNull();
    expect(parseHlc("123-000001-a")).toBeNull();
  });
  it("HlcSchema valida strings", () => {
    expect(HlcSchema.safeParse("0000000000001-000000-a").success).toBe(true);
    expect(HlcSchema.safeParse("x").success).toBe(false);
    expect(HlcSchema.safeParse(5).success).toBe(false);
  });
});
