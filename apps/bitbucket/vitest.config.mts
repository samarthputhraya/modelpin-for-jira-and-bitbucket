// Vitest for App A (BUILD_BRIEF 10): tests live in tests/. The merge decision and its tests come in phase 2.
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
  },
});
