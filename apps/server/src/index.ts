import { createApp } from "./app.js";
import { parseTrustProxy, productionSecretErrors } from "./config.js";
import { createDb, createPool } from "./db.js";

const secretErrors = productionSecretErrors();
if (secretErrors.length > 0) {
  console.error(`Configuración insegura para producción:\n- ${secretErrors.join("\n- ")}`);
  process.exit(1);
}

const databaseUrl = process.env["DATABASE_URL"];
if (!databaseUrl) {
  console.error("Falta DATABASE_URL (copia .env.example a .env).");
  process.exit(1);
}
const port = Number(process.env["PORT"] ?? 3000);

const pool = createPool(databaseUrl);
const server = createApp({
  db: pool,
  orm: createDb(pool),
  pairingKey: process.env["PAIRING_KEY"],
  adminKey: process.env["ADMIN_KEY"],
  webOrigin: process.env["WEB_ORIGIN"],
  trustProxy: parseTrustProxy(process.env["TRUST_PROXY"]),
}).listen(port, () => {
  console.log(`SyncPulse server escuchando en http://localhost:${port}`);
});

function shutdown(): void {
  server.close(() => {
    void pool.end().then(() => process.exit(0));
  });
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
