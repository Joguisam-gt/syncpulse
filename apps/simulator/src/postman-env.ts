import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
  SEED_EVENT_ID,
  createDb,
  createPool,
  seedDatabase,
  seedDeviceToken,
  seedTicketId,
} from "@syncpulse/server";

/**
 * Genera el entorno de Postman. Con `DATABASE_URL`, siembra la BD de desarrollo (igual que
 * `npm run db:seed`) y escribe `postman/SyncPulse.local.postman_environment.json` con los QR
 * válidos de ese seed (y, si hace falta, un par de claves efímero que queda en la BD).
 * Con `--template` escribe solo la plantilla versionada, sin secretos ni QR.
 */
const OUT_DIR = fileURLToPath(new URL("../../../postman/", import.meta.url));

interface EnvValue {
  key: string;
  value: string;
  type: "default" | "secret";
  enabled: true;
}

function environment(name: string, vars: Record<string, string>, secrets: string[]) {
  const values: EnvValue[] = Object.entries(vars).map(([key, value]) => ({
    key,
    value,
    type: secrets.includes(key) ? "secret" : "default",
    enabled: true,
  }));
  return {
    id: name.toLowerCase().replace(/\W+/g, "-"),
    name,
    values,
    _postman_variable_scope: "environment",
    _postman_exported_using: "syncpulse/postman-env",
  };
}

const SECRETS = ["deviceToken", "deviceTokenB", "adminKey", "pairingKey"];
const port = process.env["PORT"] ?? "3000";

const base = {
  baseUrl: `http://localhost:${port}`,
  eventId: SEED_EVENT_ID,
  deviceId: "dev-a",
  gateId: "gate-a",
  deviceToken: "",
  deviceIdB: "dev-b",
  gateIdB: "gate-b",
  deviceTokenB: "",
  adminKey: "",
  pairingKey: "",
  ticketId1: seedTicketId(1),
  qr1: "",
  ticketId2: seedTicketId(2),
  qr2: "",
  ticketRevoked: seedTicketId(50),
  qrRevoked: "",
};

try {
  await mkdir(OUT_DIR, { recursive: true });
  if (process.argv.includes("--template")) {
    const file = `${OUT_DIR}SyncPulse.postman_environment.json`;
    await writeFile(file, `${JSON.stringify(environment("SyncPulse", base, SECRETS), null, 2)}\n`);
    console.log(`Plantilla escrita en ${file}`);
  } else {
    const databaseUrl = process.env["DATABASE_URL"];
    if (!databaseUrl) throw new Error("Falta DATABASE_URL (copia .env.example a .env).");
    const pool = createPool(databaseUrl);
    try {
      const seed = await seedDatabase(createDb(pool), {
        privateKey: process.env["QR_PRIVATE_KEY"],
        publicKey: process.env["QR_PUBLIC_KEY"],
      });
      const qr = (n: number) => seed.qrs.find((t) => t.ticketId === seedTicketId(n))?.qr ?? "";
      const vars = {
        ...base,
        deviceToken: seedDeviceToken("dev-a"),
        deviceTokenB: seedDeviceToken("dev-b"),
        adminKey: process.env["ADMIN_KEY"] ?? "",
        pairingKey: process.env["PAIRING_KEY"] ?? "",
        qr1: qr(1),
        qr2: qr(2),
        qrRevoked: qr(50),
      };
      const file = `${OUT_DIR}SyncPulse.local.postman_environment.json`;
      await writeFile(
        file,
        `${JSON.stringify(environment("SyncPulse (local)", vars, SECRETS), null, 2)}\n`,
      );
      console.log(`Entorno escrito en ${file} (ignorado por git).`);
      if (!vars.adminKey)
        console.log("Aviso: ADMIN_KEY no está en .env; conflictos y stats darán 503.");
      if (seed.generatedPrivateKey)
        console.log(
          "QR_PRIVATE_KEY/QR_PUBLIC_KEY no definidas: se usó un par efímero (ya guardado en la BD).",
        );
    } finally {
      await pool.end();
    }
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
}
