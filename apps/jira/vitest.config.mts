// Vitest for App B (BUILD_BRIEF 10 and 14): tests live in tests/, and domain/ must keep 85% statement coverage.
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/domain/**/*.ts"],
      thresholds: { statements: 85 },
    },
  },
});
