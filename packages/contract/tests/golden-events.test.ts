// The relay's golden events (relay/tests/fixtures/events, built from real Modelpin 0.5.3 fixture output) must pass
// App B's precompiled validator too, so the Python and TypeScript sides agree on the schema.

import { readdirSync, readFileSync } from "fs";
import { resolve } from "path";
import { describe, expect, it } from "vitest";
import { validateEvent } from "../src";

const golden = resolve(
  __dirname,
  "..",
  "..",
  "..",
  "relay",
  "tests",
  "fixtures",
  "events",
);
const cases = readdirSync(golden, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort();

describe("relay golden events", () => {
  it("cover every Modelpin fixture case", () => {
    expect(cases).toEqual([
      "clean",
      "edited-scenario",
      "match-override",
      "missing-trace",
      "no-baseline",
      "regression",
      "setup-failure",
      "usage-error",
      "watch",
    ]);
  });

  it.each(cases)("%s validates", (name) => {
    const event: unknown = JSON.parse(
      readFileSync(resolve(golden, name, "event.json"), "utf8"),
    );
    const result = validateEvent(event);
    expect(result.ok ? [] : result.errors).toEqual([]);
  });
});
