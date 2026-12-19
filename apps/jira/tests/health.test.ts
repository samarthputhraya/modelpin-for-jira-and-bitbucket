import { describe, expect, it } from "vitest";
import {
  asHealth,
  emptyHealth,
  shouldRecord,
  withAccepted,
  withRejection,
  MAX_UNMAPPED,
} from "../src/domain/health";

describe("health record", () => {
  it("reads anything malformed as empty", () => {
    expect(asHealth(undefined)).toEqual(emptyHealth());
    expect(asHealth("x")).toEqual(emptyHealth());
    expect(
      asHealth({
        lastEventAt: "yesterday",
        lastEventKind: "other",
        unmapped: "x",
      }),
    ).toEqual(emptyHealth());
  });

  it("keeps the last event", () => {
    expect(withAccepted(emptyHealth(), "watch", 5)).toMatchObject({
      lastEventAt: 5,
      lastEventKind: "watch",
    });
  });

  it("counts rejections by reason and keeps the last error", () => {
    const once = withRejection(emptyHealth(), "schema", 1);
    const twice = withRejection(once, "schema", 2);
    expect(twice.rejected.schema).toEqual({ lastAt: 2, count: 2 });
    expect(twice).toMatchObject({ lastErrorAt: 2, lastErrorReason: "schema" });
  });

  it("keeps each unmapped repository once, newest first, at most 20", () => {
    let health = emptyHealth();
    for (let i = 0; i < 25; i += 1)
      health = withRejection(health, "unmapped", i, `github:o/r${i}`);
    health = withRejection(health, "unmapped", 99, "github:o/r24");
    expect(health.unmapped).toHaveLength(MAX_UNMAPPED);
    expect(health.unmapped[0]).toEqual({ repoKey: "github:o/r24", at: 99 });
    expect(
      health.unmapped.filter((u) => u.repoKey === "github:o/r24"),
    ).toHaveLength(1);
  });

  it("always records reasons after the signature check, and throttles the rest", () => {
    const health = withRejection(emptyHealth(), "bad-signature", 1_000);
    expect(shouldRecord(health, "bad-signature", 30_000)).toBe(false);
    expect(shouldRecord(health, "bad-signature", 61_000)).toBe(true);
    expect(shouldRecord(health, "schema", 1_001)).toBe(true);
  });
});
