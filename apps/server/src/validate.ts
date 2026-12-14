import type { RequestHandler } from "express";
import type { ZodType } from "zod";

function fail(
  res: Parameters<RequestHandler>[1],
  issues: readonly { path: PropertyKey[]; message: string }[],
) {
  res.status(400).json({
    error: "validation_error",
    details: issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })),
  });
}

/** Valida `req.body`; si es válido lo reemplaza por el valor parseado. */
export function validateBody<T>(schema: ZodType<T>): RequestHandler {
  return (req, res, next) => {
    const r = schema.safeParse(req.body);
    if (!r.success) {
      fail(res, r.error.issues);
      return;
    }
    req.body = r.data;
    next();
  };
}

/** Valida `req.query`; el valor parseado queda en `res.locals.query` (usar `parsedQuery`). */
export function validateQuery<T>(schema: ZodType<T>): RequestHandler {
  return (req, res, next) => {
    const r = schema.safeParse(req.query);
    if (!r.success) {
      fail(res, r.error.issues);
      return;
    }
    res.locals.query = r.data;
    next();
  };
}

/** Lee la query validada con su tipo. */
export function parsedQuery<T>(_schema: ZodType<T>, res: { locals: { query?: unknown } }): T {
  return res.locals.query as T;
}
