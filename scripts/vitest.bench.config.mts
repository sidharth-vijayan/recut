import path from "node:path";
import { defineConfig } from "vitest/config";

// Separate from vitest.config.mts on purpose: the benchmark makes real, paid
// API calls and must never run as part of `npm test` or CI.
export default defineConfig({
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "../src") },
  },
  test: {
    root: path.resolve(import.meta.dirname, ".."),
    environment: "node",
    include: ["scripts/bench-ai.ts"],
    silent: false,
  },
});
