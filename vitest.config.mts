import path from "node:path";

import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  // Vitest's own esbuild transform handles JSX, so no React plugin is needed.
  esbuild: {
    jsx: "automatic",
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "."),
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./vitest.setup.ts"],
    // Playwright specs live in e2e/ and run under their own runner.
    exclude: [...configDefaults.exclude, "e2e/**"],
  },
});
