// Vitest for the event contract (BUILD_BRIEF 5): schema, validator and HMAC vectors.
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
  },
});
