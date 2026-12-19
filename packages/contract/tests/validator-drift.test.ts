import { readFileSync } from "fs";
import { createRequire } from "module";
import { resolve } from "path";
import { describe, expect, it } from "vitest";

const load = createRequire(__filename);
const { buildValidatorSource } = load("../scripts/validator-source.cjs") as {
  buildValidatorSource: () => string;
};

describe("precompiled validator", () => {
  it("matches the schema (run npm run build:validator -w packages/contract after a schema change)", () => {
    const checkedIn = readFileSync(
      resolve(__dirname, "..", "src", "generated", "validate-event.js"),
      "utf8",
    );
    const lf = (s: string) => s.replace(/\r\n/g, "\n");
    expect(lf(checkedIn)).toBe(lf(buildValidatorSource()));
  });
});
