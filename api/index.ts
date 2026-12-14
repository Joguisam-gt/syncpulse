/**
 * Entrada serverless de Vercel: exporta la app de Express (sin `listen`). El pool vive a
 * nivel de módulo, así que se reutiliza entre invocaciones de la misma instancia.
 * Las migraciones NO corren aquí: `DATABASE_URL=... npm run db:migrate` (ver README).
 */
import { createAppFromEnv } from "@syncpulse/server";

const { app } = createAppFromEnv();

export default app;
