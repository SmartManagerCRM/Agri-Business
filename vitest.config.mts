import { defineConfig } from "vitest/config";
import path from "node:path";
export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: {
    environment: "node",
    globalSetup: ["./tests/global-setup.ts"],
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgres://smart_app:smart_app@localhost:5432/smartmanager_test",
      AUTH_SECRET: "test-secret-test-secret-test-secret-test-secret",
    },
    fileParallelism: false,
    testTimeout: 30000,
  },
});
