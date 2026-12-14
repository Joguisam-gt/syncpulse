import express, { type ErrorRequestHandler, type Express } from "express";
import helmet from "helmet";
import { API_VERSION } from "@syncpulse/shared";
import { isDbUp, type Queryable } from "./db.js";

export interface AppDeps {
  db: Queryable;
}

export function createApp({ db }: AppDeps): Express {
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(express.json({ limit: "1mb" }));

  app.get("/health", async (_req, res) => {
    const up = await isDbUp(db);
    res.status(up ? 200 : 503).json({ status: "ok", db: up ? "up" : "down", api: API_VERSION });
  });

  app.use((_req, res) => {
    res.status(404).json({ error: "not_found" });
  });

  const errorHandler: ErrorRequestHandler = (err: unknown, _req, res, _next) => {
    const status =
      typeof err === "object" && err !== null && "status" in err && typeof err.status === "number"
        ? err.status
        : 500;
    if (status >= 500) console.error(err);
    res
      .status(status)
      .json({ error: status >= 500 ? "internal_error" : (err as Error).message || "error" });
  };
  app.use(errorHandler);

  return app;
}
