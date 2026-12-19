import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "linejudge-core": fileURLToPath(new URL("./packages/core/src/index.ts", import.meta.url)) },
  },
  test: { include: ["packages/*/test/**/*.test.ts", "bench/test/**/*.test.ts", "test/**/*.test.ts"] },
});
