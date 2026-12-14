import { seedBlockedReason } from "../src/config.js";
import { createDb, createPool } from "../src/db.js";
import { seedDatabase } from "../src/seed.js";

const blocked = seedBlockedReason();
if (blocked) {
  console.error(blocked);
  process.exit(1);
}

const databaseUrl = process.env["DATABASE_URL"];
if (!databaseUrl) {
  console.error("Falta DATABASE_URL (copia .env.example a .env).");
  process.exit(1);
}

const pool = createPool(databaseUrl);
try {
  const result = await seedDatabase(createDb(pool), {
    privateKey: process.env["QR_PRIVATE_KEY"],
    publicKey: process.env["QR_PUBLIC_KEY"],
  });
  console.log(`Seed listo: evento ${result.eventId}, ${String(result.qrs.length)} boletos.`);
  console.log(`Clave pública QR (para las puertas): ${result.publicKey}`);
  if (result.generatedPrivateKey) {
    console.log(
      "QR_PRIVATE_KEY/QR_PUBLIC_KEY no definidas: se generó un par efímero (los QR cambian en cada seed).\n" +
        "Para fijarlo, añade a .env:\n" +
        `QR_PUBLIC_KEY=${result.publicKey}\nQR_PRIVATE_KEY=${result.generatedPrivateKey}`,
    );
  }
  for (const t of result.qrs.slice(0, 3)) console.log(`${t.ticketId} (${t.zona}): ${t.qr}`);
  console.log("Dispositivos de desarrollo: token = seed-token-<deviceId> (dev-a, dev-b, dev-c).");
} finally {
  await pool.end();
}
