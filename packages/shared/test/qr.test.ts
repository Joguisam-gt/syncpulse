import { beforeAll, describe, expect, it } from "vitest";
import {
  exportQrPrivateKey,
  exportQrPublicKey,
  fromBase64Url,
  generateQrKeyPair,
  importQrPrivateKey,
  importQrPublicKey,
  QR_PREFIX,
  type QrKeyPair,
  signQr,
  toBase64Url,
  verifyQr,
} from "../src/index.js";

const ticket = { ticketId: "T-0001", eventId: "congreso-2026", zona: "general" };
let keys: QrKeyPair;
let otherKeys: QrKeyPair;

beforeAll(async () => {
  keys = await generateQrKeyPair();
  otherKeys = await generateQrKeyPair();
});

const encodeJson = (value: unknown) => toBase64Url(new TextEncoder().encode(JSON.stringify(value)));
const resign = async (payloadText: string) => {
  const signed = `${QR_PREFIX}.${payloadText}`;
  const sig = await crypto.subtle.sign(
    { name: "Ed25519" },
    keys.privateKey,
    new TextEncoder().encode(signed),
  );
  return `${signed}.${toBase64Url(new Uint8Array(sig))}`;
};

describe("base64url", () => {
  it("ida y vuelta sin relleno", () => {
    const bytes = new Uint8Array([0, 1, 250, 251, 252, 253, 254, 255]);
    const text = toBase64Url(bytes);
    expect(text).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(fromBase64Url(text)).toEqual(bytes);
  });
  it("rechaza caracteres o longitudes inválidas", () => {
    expect(fromBase64Url("ab+c")).toBeNull();
    expect(fromBase64Url("abcde")).toBeNull();
    expect(fromBase64Url("")).toBeNull();
  });
});

describe("QR firmado", () => {
  it("formato SP1.<payload>.<firma>", async () => {
    const qr = await signQr(ticket, keys.privateKey);
    expect(qr).toMatch(/^SP1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{86}$/);
  });

  it("válido: devuelve el payload", async () => {
    const qr = await signQr(ticket, keys.privateKey);
    expect(await verifyQr(qr, keys.publicKey)).toEqual({ ok: true, payload: { v: 1, ...ticket } });
  });

  it("payload alterado: bad_signature", async () => {
    const qr = await signQr(ticket, keys.privateKey);
    const [prefix, , sig] = qr.split(".");
    const forged = `${prefix ?? ""}.${encodeJson({ v: 1, ...ticket, zona: "vip" })}.${sig ?? ""}`;
    expect(await verifyQr(forged, keys.publicKey)).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("firma alterada: bad_signature", async () => {
    const qr = await signQr(ticket, keys.privateKey);
    const last = qr.at(-2) === "A" ? "B" : "A";
    const tampered = `${qr.slice(0, -2)}${last}${qr.slice(-1)}`;
    expect(await verifyQr(tampered, keys.publicKey)).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("clave errónea: bad_signature", async () => {
    const qr = await signQr(ticket, keys.privateKey);
    expect(await verifyQr(qr, otherKeys.publicKey)).toEqual({ ok: false, reason: "bad_signature" });
  });

  it.each(["", "hola", "SP1.abc", "SP2.abc.def", "SP1.abc.def.ghi", "SP1.a+b.cd", "SP1.abcd.abcd"])(
    "mal formado (%j): malformed",
    async (qr) => {
      expect(await verifyQr(qr, keys.publicKey)).toEqual({ ok: false, reason: "malformed" });
    },
  );

  it("firma válida sobre JSON inválido o fuera de esquema: invalid_payload", async () => {
    const notJson = toBase64Url(new TextEncoder().encode("{no json"));
    const extraField = encodeJson({ v: 1, ...ticket, admin: true });
    const wrongVersion = encodeJson({ ...ticket, v: 2 });
    for (const payload of [notJson, extraField, wrongVersion]) {
      expect(await verifyQr(await resign(payload), keys.publicKey)).toEqual({
        ok: false,
        reason: "invalid_payload",
      });
    }
  });

  it("evento distinto al esperado: wrong_event", async () => {
    const qr = await signQr(ticket, keys.privateKey);
    expect(await verifyQr(qr, keys.publicKey, { expectedEventId: "otro" })).toEqual({
      ok: false,
      reason: "wrong_event",
    });
    expect((await verifyQr(qr, keys.publicKey, { expectedEventId: ticket.eventId })).ok).toBe(true);
  });

  it("signQr valida el payload", async () => {
    await expect(signQr({ ...ticket, ticketId: "" }, keys.privateKey)).rejects.toThrow();
  });
});

describe("exportación e importación de claves", () => {
  it("las claves exportadas firman y verifican igual", async () => {
    const pub = await importQrPublicKey(await exportQrPublicKey(keys.publicKey));
    const priv = await importQrPrivateKey(await exportQrPrivateKey(keys.privateKey));
    const qr = await signQr(ticket, priv);
    expect((await verifyQr(qr, pub)).ok).toBe(true);
    expect((await verifyQr(qr, keys.publicKey)).ok).toBe(true);
  });

  it("clave pública cruda de 32 bytes en base64url", async () => {
    const text = await exportQrPublicKey(keys.publicKey);
    expect(fromBase64Url(text)).toHaveLength(32);
  });

  it("rechaza claves inválidas", async () => {
    await expect(importQrPublicKey("abc")).rejects.toThrow(TypeError);
    await expect(importQrPrivateKey("@@")).rejects.toThrow(TypeError);
  });
});
