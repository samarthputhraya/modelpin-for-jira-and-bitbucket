// Audit 16 Nov (V-5, B1-2) and 21 Nov 2026 (B7): the server-side admin check on the page's actions had no test, so a
// change could drop it with every test still green. Each action behind asAdmin is called as a non-admin: the answer is
// "not-admin", and no adapter (Jira, storage, the start page) is touched.
import { beforeEach, describe, expect, it, vi } from "vitest";

const admin = vi.hoisted(() => ({ value: false }));

vi.mock("../src/adapters/setup", () => ({
  setupPorts: { isAdmin: vi.fn(async () => admin.value) },
}));
vi.mock("../src/adapters/entities");
vi.mock("../src/adapters/jira");
vi.mock("../src/adapters/storage");
vi.mock("../src/adapters/live");
vi.mock("../src/adapters/sample");
vi.mock("../src/adapters/datecheck");
vi.mock("../src/adapters/planwatch");
// getRetiring reads decisions through the panel's adapter (C3, F1); mocked like the others, so no real adapter runs.
vi.mock("../src/adapters/panel");

import * as entities from "../src/adapters/entities";
import * as jira from "../src/adapters/jira";
import * as live from "../src/adapters/live";
import * as storage from "../src/adapters/storage";
import { handler } from "../src/handlers/resolver";

/** The page's actions a Jira admin alone may run (handlers/resolver.ts, asAdmin). */
const ADMIN_ONLY = [
  "getSample",
  "loadSample",
  "removeSample",
  "getLive",
  "startLive",
  "startScan",
  "removeLive",
  "addModel",
  "checkDates",
  "stopTracking",
  "cancelLive",
];

const PAYLOAD = {
  today: "2026-11-21",
  model: "gpt-4o",
  space: "KAN",
  repo: "octocat/Hello-World",
  replacement: "claude-sonnet-5-5",
  variant: "main",
  step: 1,
};

// The real resolver from @forge/resolver: it runs the action a call names, as Forge's bridge does.
const call = (functionKey: string) =>
  (
    handler as unknown as (request: {
      call: { functionKey: string; payload: unknown };
      context: unknown;
    }) => Promise<unknown>
  )({ call: { functionKey, payload: PAYLOAD }, context: {} });

function adapterCalls(): number {
  return [entities, jira, live, storage]
    .flatMap((mod) => Object.values(mod))
    .filter((fn) => vi.isMockFunction(fn))
    .reduce((n, fn) => n + vi.mocked(fn).mock.calls.length, 0);
}

describe("the page's admin-only actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    admin.value = false;
  });

  it("refuse a user who isn't a Jira admin, before any adapter is used", async () => {
    for (const key of ADMIN_ONLY) {
      const answer = await call(key);
      expect(answer, key).toEqual({ ok: false, error: "not-admin" });
    }
    expect(adapterCalls()).toBe(0);
  });

  it("go past the check for a Jira admin", async () => {
    admin.value = true;
    const answer = await call("getLive");
    expect(answer).not.toEqual({ ok: false, error: "not-admin" });
  });
});
