import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Task 08 (M-B3): test-only env defaults so plain `pnpm test` works
    // out of the box. See vitest.setup.ts — dummy values only, production
    // behaviour untouched.
    setupFiles: ["./vitest.setup.ts"],
  },
});
