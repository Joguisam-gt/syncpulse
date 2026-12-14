import { describe, expect, it } from "vitest";
import { parseTrustProxy, productionSecretErrors, seedBlockedReason } from "../src/config.js";

const strong = "x".repeat(32);

describe("productionSecretErrors", () => {
  it("fuera de producción no exige nada", () => {
    expect(productionSecretErrors({ ADMIN_KEY: "corta", PAIRING_KEY: "dev-change-me" })).toEqual(
      [],
    );
    expect(productionSecretErrors({ NODE_ENV: "development", ADMIN_KEY: "corta" })).toEqual([]);
  });

  it("en producción rechaza claves de menos de 32 caracteres", () => {
    const errors = productionSecretErrors({
      NODE_ENV: "production",
      ADMIN_KEY: "x".repeat(31),
      PAIRING_KEY: strong,
    });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/ADMIN_KEY/);
  });

  it("en producción rechaza el valor de ejemplo aunque sea largo", () => {
    const errors = productionSecretErrors({
      NODE_ENV: "production",
      ADMIN_KEY: strong,
      PAIRING_KEY: "dev-pairing-key-CHANGE-ME-0123456789abcdef",
    });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/PAIRING_KEY.*change-me/);
  });

  it("los valores de .env.example no pasan en producción", () => {
    expect(
      productionSecretErrors({
        NODE_ENV: "production",
        ADMIN_KEY: "dev-admin-key-change-me",
        PAIRING_KEY: "dev-pairing-key-change-me",
      }),
    ).toHaveLength(2);
  });

  it("acepta claves fuertes y claves sin definir (función desactivada)", () => {
    expect(productionSecretErrors({ NODE_ENV: "production", ADMIN_KEY: strong })).toEqual([]);
    expect(productionSecretErrors({ NODE_ENV: "production", PAIRING_KEY: "" })).toEqual([]);
  });
});

describe("parseTrustProxy", () => {
  it("desactivado por defecto", () => {
    expect(parseTrustProxy(undefined)).toBe(false);
    expect(parseTrustProxy("")).toBe(false);
    expect(parseTrustProxy("false")).toBe(false);
    expect(parseTrustProxy("0")).toBe(false);
  });

  it("true, saltos o lista de subredes", () => {
    expect(parseTrustProxy("true")).toBe(true);
    expect(parseTrustProxy("1")).toBe(1);
    expect(parseTrustProxy(" loopback, 10.0.0.0/8 ")).toBe("loopback, 10.0.0.0/8");
  });
});

describe("seedBlockedReason", () => {
  it("fuera de producción permite sembrar", () => {
    expect(seedBlockedReason({})).toBeNull();
    expect(seedBlockedReason({ NODE_ENV: "development" })).toBeNull();
    expect(seedBlockedReason({ NODE_ENV: "test" })).toBeNull();
  });

  it("en producción lo bloquea salvo ALLOW_SEED=1", () => {
    expect(seedBlockedReason({ NODE_ENV: "production" })).toMatch(/ALLOW_SEED=1/);
    expect(seedBlockedReason({ NODE_ENV: "production", ALLOW_SEED: "true" })).not.toBeNull();
    expect(seedBlockedReason({ NODE_ENV: "production", ALLOW_SEED: "0" })).not.toBeNull();
    expect(seedBlockedReason({ NODE_ENV: "production", ALLOW_SEED: "1" })).toBeNull();
  });
});
