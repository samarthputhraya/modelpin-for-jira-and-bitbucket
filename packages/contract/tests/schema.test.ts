import { describe, expect, it } from "vitest";
import { validateEvent } from "../src";
import { checkEvent, watchEvent } from "./events";

type Mutable = Record<string, unknown>;

/** Applies a change to a deep copy of the event, so each case starts from a valid event. */
function mutated<T>(event: T, change: (e: Mutable) => void): unknown {
  const copy = structuredClone(event) as Mutable;
  change(copy);
  return copy;
}

const check = (e: Mutable) => e.check as Mutable;
const source = (e: Mutable) => e.source as Mutable;
const firstResult = (e: Mutable) =>
  (check(e).results as Mutable[])[0] as Mutable;
const firstModel = (e: Mutable) =>
  ((e.watch as Mutable).models as Mutable[])[0] as Mutable;

describe("v1 schema accepts", () => {
  it("a check event", () => {
    expect(validateEvent(checkEvent())).toMatchObject({ ok: true });
  });

  it("a watch event with a known and an unknown model", () => {
    expect(validateEvent(watchEvent())).toMatchObject({ ok: true });
  });

  it("every nullable field as null", () => {
    const e = mutated(checkEvent(), (x) => {
      x.modelpin_version = null;
      Object.assign(source(x), {
        repo_url: null,
        commit: null,
        branch: null,
        pr_id: null,
        pr_url: null,
        build_url: null,
        build_number: null,
      });
      Object.assign(check(x), {
        provider: null,
        exit_code: null,
        migration_report_markdown: null,
      });
      const r = firstResult(x);
      r.scenario_path = null;
      r.confirmed = null;
      r.example = null;
      r.signals = Object.fromEntries(
        Object.keys(r.signals as Mutable).map((k) => [k, null]),
      );
    });
    expect(validateEvent(e)).toMatchObject({ ok: true });
  });

  it("a 64-character commit hash (SHA-256 repositories)", () => {
    const e = mutated(checkEvent(), (x) => (source(x).commit = "b".repeat(64)));
    expect(validateEvent(e)).toMatchObject({ ok: true });
  });

  it("text at its maximum length, counted in characters not bytes", () => {
    const e = mutated(checkEvent(), (x) => {
      firstResult(x).explanation = "é".repeat(1000);
      check(x).migration_report_markdown = "🚀".repeat(40_000);
    });
    expect(validateEvent(e)).toMatchObject({ ok: true });
  });
});

const rejected: [string, () => unknown][] = [
  [
    "an unknown schema id",
    () => mutated(checkEvent(), (x) => (x.schema = "modelpin.atlassian/v2")),
  ],
  [
    "a missing nullable field (null is required, never omitted)",
    () => mutated(checkEvent(), (x) => delete x.modelpin_version),
  ],
  [
    "an extra top-level field",
    () => mutated(checkEvent(), (x) => (x.extra = 1)),
  ],
  [
    "an extra field in source",
    () => mutated(checkEvent(), (x) => (source(x).author = "someone")),
  ],
  [
    "an event id that is not a lowercase UUID4",
    () =>
      mutated(
        checkEvent(),
        (x) => (x.event_id = "9B2F6C1E-4A7D-4E3B-8F10-2C3D4E5F6A7B"),
      ),
  ],
  [
    "an event id that is UUID1",
    () =>
      mutated(
        checkEvent(),
        (x) => (x.event_id = "9b2f6c1e-4a7d-1e3b-8f10-2c3d4e5f6a7b"),
      ),
  ],
  [
    "sent_at with an offset instead of Z",
    () =>
      mutated(checkEvent(), (x) => (x.sent_at = "2026-11-20T10:15:00+05:30")),
  ],
  [
    "sample as a string",
    () => mutated(checkEvent(), (x) => (x.sample = "false")),
  ],
  [
    "kind check with a null check",
    () => mutated(checkEvent(), (x) => (x.check = null)),
  ],
  [
    "kind check with a watch payload",
    () => mutated(checkEvent(), (x) => (x.watch = watchEvent().watch)),
  ],
  [
    "kind watch with a check payload",
    () => mutated(watchEvent(), (x) => (x.check = checkEvent().check)),
  ],
  ["an unknown kind", () => mutated(checkEvent(), (x) => (x.kind = "both"))],
  [
    "an unknown ci",
    () => mutated(checkEvent(), (x) => (source(x).ci = "gitlab")),
  ],
  [
    "a repo key with a raw URL",
    () =>
      mutated(
        checkEvent(),
        (x) => (source(x).repo_key = "https://bitbucket.org/a/b"),
      ),
  ],
  [
    "a short commit hash",
    () => mutated(checkEvent(), (x) => (source(x).commit = "0123456789ab")),
  ],
  [
    "an http (not https) URL",
    () =>
      mutated(
        checkEvent(),
        (x) => (source(x).pr_url = "http://bitbucket.org/a/b/pull-requests/1"),
      ),
  ],
  [
    "a pull request id of 0",
    () => mutated(checkEvent(), (x) => (source(x).pr_id = 0)),
  ],
  [
    "11 Jira keys",
    () =>
      mutated(
        checkEvent(),
        (x) =>
          (source(x).jira_keys = Array.from(
            { length: 11 },
            (_, i) => `SUP-${i + 1}`,
          )),
      ),
  ],
  [
    "a duplicate Jira key",
    () =>
      mutated(checkEvent(), (x) => (source(x).jira_keys = ["SUP-4", "SUP-4"])),
  ],
  [
    "a Jira key with a leading zero",
    () => mutated(checkEvent(), (x) => (source(x).jira_keys = ["SUP-04"])),
  ],
  [
    "21 code refs",
    () =>
      mutated(
        checkEvent(),
        (x) =>
          (source(x).code_refs = Array.from({ length: 21 }, (_, i) => `f${i}`)),
      ),
  ],
  [
    "21 history keys",
    () =>
      mutated(
        checkEvent(),
        (x) =>
          (source(x).history_keys = Array.from(
            { length: 21 },
            (_, i) => `SUP-${i + 1}`,
          )),
      ),
  ],
  [
    "a run key that is not sha256 hex",
    () => mutated(checkEvent(), (x) => (check(x).run_key = "z".repeat(64))),
  ],
  [
    "an unknown outcome",
    () => mutated(checkEvent(), (x) => (check(x).outcome = "pass")),
  ],
  [
    "a renamed verdict",
    () => mutated(checkEvent(), (x) => (firstResult(x).verdict = "regressed")),
  ],
  [
    "a missing count",
    () =>
      mutated(
        checkEvent(),
        (x) => delete (check(x).counts as Mutable).insufficient_evidence,
      ),
  ],
  [
    "a negative count",
    () =>
      mutated(
        checkEvent(),
        (x) => ((check(x).counts as Mutable).regression = -1),
      ),
  ],
  [
    "101 results",
    () =>
      mutated(
        checkEvent(),
        (x) =>
          (check(x).results = Array.from({ length: 101 }, () =>
            firstResult(x),
          )),
      ),
  ],
  [
    "an explanation over 1,000 characters",
    () =>
      mutated(
        checkEvent(),
        (x) => (firstResult(x).explanation = "x".repeat(1001)),
      ),
  ],
  [
    "an example output over 600 characters",
    () =>
      mutated(
        checkEvent(),
        (x) =>
          (((firstResult(x).example as Mutable).baseline as Mutable).output =
            "x".repeat(601)),
      ),
  ],
  [
    "tool call arguments instead of names",
    () =>
      mutated(
        checkEvent(),
        (x) =>
          ((
            (firstResult(x).example as Mutable).baseline as Mutable
          ).tool_calls = [{ name: "lookup_order", arguments: {} }]),
      ),
  ],
  [
    "a confidence above 1",
    () => mutated(checkEvent(), (x) => (firstResult(x).confidence = 1.5)),
  ],
  [
    "a signal missing (all 11 are required)",
    () =>
      mutated(
        checkEvent(),
        (x) => delete (firstResult(x).signals as Mutable).semantic_score,
      ),
  ],
  [
    "an unknown match mode",
    () =>
      mutated(
        checkEvent(),
        (x) => (check(x).match_overrides = { refund_flow: "loose" }),
      ),
  ],
  [
    "a migration report over 40,000 characters",
    () =>
      mutated(
        checkEvent(),
        (x) => (check(x).migration_report_markdown = "x".repeat(40_001)),
      ),
  ],
  [
    "an unknown truncated item",
    () => mutated(checkEvent(), (x) => (x.truncated = ["prompts"])),
  ],
  [
    "a renamed watch status",
    () => mutated(watchEvent(), (x) => (firstModel(x).status = "sunset")),
  ],
  [
    "a watch row keeping a dropped field",
    () =>
      mutated(watchEvent(), (x) => (firstModel(x).branch = "modelpin/migrate")),
  ],
  [
    "a watch date with a time",
    () =>
      mutated(
        watchEvent(),
        (x) => (firstModel(x).retired_at = "2027-04-01T00:00:00Z"),
      ),
  ],
  [
    "an unknown watch source",
    () => mutated(watchEvent(), (x) => (firstModel(x).sources = ["guess"])),
  ],
  [
    "201 watch models",
    () =>
      mutated(
        watchEvent(),
        (x) =>
          ((x.watch as Mutable).models = Array.from({ length: 201 }, () =>
            firstModel(x),
          )),
      ),
  ],
  ["a non-object body", () => "not an event"],
];

describe("v1 schema rejects", () => {
  it.each(rejected)("%s", (_name, build) => {
    const result = validateEvent(build());
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.length).toBeGreaterThan(0);
  });
});
