import { createAppFromEnv } from "./bootstrap.js";

let boot: ReturnType<typeof createAppFromEnv>;
try {
  boot = createAppFromEnv();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
const { app, pool } = boot;
const port = Number(process.env["PORT"] ?? 3000);

const server = app.listen(port, () => {
  console.log(`SyncPulse server escuchando en http://localhost:${port}`);
});

function shutdown(): void {
  server.close(() => {
    void pool.end().then(() => process.exit(0));
  });
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
