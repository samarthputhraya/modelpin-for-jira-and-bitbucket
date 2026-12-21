// Vitest for the event contract: schema, validator and HMAC vectors.
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
  },
});
