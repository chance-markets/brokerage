import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: [
      { find: "@shared", replacement: resolve(import.meta.dirname, "src/shared") },
      { find: /^@\/harness\//, replacement: `${resolve(import.meta.dirname, "src/shared/harness")}/` },
    ],
  },
  test: { include: ["tests/**/*.test.ts"], environment: "node" },
});
