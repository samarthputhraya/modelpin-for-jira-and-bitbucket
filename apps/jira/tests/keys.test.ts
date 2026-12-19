import { describe, expect, it } from "vitest";
import { KEY_PATTERN, isValidKey, keys, shortHash } from "../src/domain/keys";

const REPO = "bitbucket:modelpin-demo/support-bot";
const MODEL = "gpt-5.4-nano-2026-03-17";
const EVENT_ID = "9b2f6c1e-4a7d-4e3b-8f10-2c3d4e5f6a7b";
const RUN_KEY = "a".repeat(64);

describe("storage keys (BUILD_BRIEF 7.5)", () => {
  const built: [string, string][] = [
    ["migration id", keys.migrationId(REPO, MODEL)],
    ["checkrun", keys.checkrun(RUN_KEY)],
    ["repo map", keys.repoMap(REPO)],
    ["event", keys.event(EVENT_ID)],
    ["nonce", keys.nonce(EVENT_ID)],
    ["processed", keys.processed(EVENT_ID)],
    ["comment", keys.comment(RUN_KEY)],
    ["run", keys.run(RUN_KEY)],
    ["jira keys", keys.jiraKeys(keys.migrationId(REPO, MODEL))],
    ["creating", keys.creating(keys.migrationId(REPO, MODEL))],
    ["filled", keys.filled(keys.migrationId(REPO, MODEL))],
    ["watch seen", keys.watchSeen(REPO)],
    ["config", keys.config],
    ["health", keys.health],
    ["secret", keys.ingestSecret],
    ["sample", keys.sampleLoaded],
  ];

  it.each(built)("%s matches the documented key pattern", (_name, key) => {
    expect(KEY_PATTERN.test(key)).toBe(true);
    expect(key.length).toBeLessThanOrEqual(500);
  });

  it("never contains a raw repository key or model id", () => {
    for (const [, key] of built) {
      expect(key).not.toContain("/");
      expect(key).not.toContain(REPO);
      expect(key).not.toContain(MODEL);
    }
  });

  it("hashes to 32 hex characters and is stable", () => {
    expect(shortHash(REPO)).toMatch(/^[0-9a-f]{32}$/);
    expect(keys.migrationId(REPO, MODEL)).toBe(keys.migrationId(REPO, MODEL));
    expect(keys.migrationId(REPO, MODEL)).not.toBe(
      keys.migrationId(REPO, "gpt-6-luna"),
    );
  });

  it("refuses a key the pattern rejects", () => {
    expect(isValidKey("event:a/b")).toBe(false);
    expect(isValidKey("   ")).toBe(false);
    expect(isValidKey("x".repeat(501))).toBe(false);
    expect(() => keys.event("not/a/uuid")).toThrow();
  });

  it("the pattern is used without the u flag, as documented", () => {
    expect(KEY_PATTERN.flags).toBe("");
  });
});
