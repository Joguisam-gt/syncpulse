import { loadEnv } from "vite";
import { defineConfig } from "vitest/config";

export default defineConfig(({ mode }) => ({
  resolve: { conditions: ["development"] },
  test: {
    include: ["{apps,packages}/*/test/**/*.test.ts"],
    environment: "node",
    globalSetup: ["apps/server/test/global-setup.ts"],
    // Los tests de integración comparten una BD: un archivo a la vez.
    fileParallelism: false,
    // Carga .env (si existe) para que el test con BD real se active.
    env: loadEnv(mode, process.cwd(), ""),
  },
}));
