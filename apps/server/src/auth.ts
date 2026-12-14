import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import type { RequestHandler } from "express";
import type { Db } from "./db.js";
import { devices } from "./schema.js";

export type DeviceRow = typeof devices.$inferSelect;

/** Token de dispositivo: 32 bytes aleatorios en base64url (43 caracteres). */
export function generateDeviceToken(): string {
  return randomBytes(32).toString("base64url");
}

/** SHA-256 hex: lo único que se persiste del token. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Comparación en tiempo constante de dos textos (se comparan sus hashes). */
export function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(
    createHash("sha256").update(a).digest(),
    createHash("sha256").update(b).digest(),
  );
}

const BEARER = /^Bearer ([A-Za-z0-9_-]+)$/;

/** Exige `Authorization: Bearer <token>`; deja el dispositivo en `res.locals.device`. */
export function deviceAuth(orm: Db): RequestHandler {
  return async (req, res, next) => {
    try {
      const token = BEARER.exec(req.header("authorization") ?? "")?.[1];
      if (!token) {
        res.status(401).json({ error: "unauthorized" });
        return;
      }
      const [device] = await orm
        .select()
        .from(devices)
        .where(eq(devices.tokenHash, hashToken(token)))
        .limit(1);
      if (!device || device.revokedAt) {
        res.status(401).json({ error: "unauthorized" });
        return;
      }
      res.locals["device"] = device;
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function currentDevice(res: { locals: Record<string, unknown> }): DeviceRow {
  return res.locals["device"] as DeviceRow;
}
