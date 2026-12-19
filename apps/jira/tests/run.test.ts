// An earlier check opened from Run history or Candidates tested (domain/panel.ts loadRun, runView; domain/history.ts).
import type { CheckEvent } from "@modelpin/contract";
import { describe, expect, it } from "vitest";
import { applyEvent } from "../src/domain/apply";
import { outcomeSentence } from "../src/domain/copy";
import { runNotice } from "../src/domain/history";
import { keys } from "../src/domain/keys";
import type { CheckrunRow } from "../src/domain/migration";
import {
  candidates,
  checkView,
  loadRun,
  panelView,
  RUN_HISTORY,
  runRows,
  type RunPorts,
  type RunRecord,
  type RunView,
} from "../src/domain/panel";
import { demoCheck, demoWatch, FakeWorld, golden } from "./fakes";

const REPO = "bitbucket:modelpin-demo/support-bot";
const NANO = "gpt-5.4-nano-2026-03-17";
const MIGRATION = keys.migrationId(REPO, NANO);
const FIRST = "a".repeat(64);
const SECOND = "b".repeat(64);

/** The demo's story in miniature: a regression on pull request #14, then a clean check on pull request #15. */
async function twoChecks(): Promise<FakeWorld> {
  const world = new FakeWorld();
  await applyEvent(world.ports(), demoWatch());
  const before = demoCheck({}, FIRST);
  before.sent_at = "2026-11-09T07:00:00Z";
  await applyEvent(world.ports(), before);
  world.now += 60_000;
  const after = demoCheck(
    {
      pr_id: 15,
      pr_url:
        "https://bitbucket.org/modelpin-demo/support-bot/pull-requests/15",
      build_number: "53",
      build_url:
        "https://bitbucket.org/modelpin-demo/support-bot/pipelines/results/53",
    },
    SECOND,
  );
  after.sent_at = "2026-11-10T07:00:00Z";
  after.check = {
    ...golden<CheckEvent>("clean").check,
    run_key: SECOND,
    from_model: NANO,
    to_model: "gpt-6-luna",
  };
  await applyEvent(world.ports(), after);
  return world;
}

function ports(world: FakeWorld, browsable = true, calls: string[] = []) {
  return {
    canBrowse: async () => (calls.push("canBrowse"), browsable),
    migrationForIssue: async (key: string) => {
      calls.push("migration");
      for (const [id, row] of world.migrations)
        if (row.issueKey === key) return { id, row };
      return null;
    },
    migrationIdFromProperty: async () => null,
    migrationById: async (id: string) => world.migrations.get(id) ?? null,
    sameWorkItem: async () => false,
    runRecord: async (runKey: string) => (
      calls.push("run"),
      (world.values.get(keys.run(runKey)) as RunRecord) ?? null
    ),
    checkruns: async (id: string) => (
      calls.push("checkruns"),
      [...world.checkruns.values()].filter((r) => r.migrationKey === id)
    ),
  } satisfies RunPorts;
}

const issueOf = (world: FakeWorld) =>
  world.migrations.get(MIGRATION)!.issueKey!;

async function opened(world: FakeWorld, runKey: string): Promise<RunView> {
  const result = await loadRun(ports(world), issueOf(world), runKey);
  if (!result.ok) throw new Error(result.error);
  return result.run;
}

describe("an earlier check, opened from Run history", () => {
  it("shows its own outcome, every scenario with its examples, and its own Not measured block", async () => {
    const world = await twoChecks();
    const run = await opened(world, FIRST);
    expect(run.latest).toBe(false);
    expect(run.stoppedTracking).toBe(false);
    expect(run.status).toEqual({
      text: "2 regressions",
      appearance: "removed",
    });
    expect(run.headline).toMatch(
      /^2 of 4 scenarios regressed moving to gpt-6-luna/,
    );
    expect(run.check.message?.title).toBe("What regressed");
    expect(run.check.scenarios.map((s) => s.verdict)).toEqual([
      "Regression",
      "Regression",
      "Minor change",
      "Unchanged",
    ]);
    expect(run.check.scenarios.some((s) => s.example !== null)).toBe(true);
    expect(run.check.notMeasured.length).toBeGreaterThan(0);
    expect(run.pullRequest).toEqual({
      text: "Pull request #14",
      href: "https://bitbucket.org/modelpin-demo/support-bot/pull-requests/14",
    });
    expect(run.build?.text).toBe("Pipeline #52");
    expect(run.at).toBe(Date.parse("2026-11-09T07:00:00Z"));
  });

  it("never repeats the next step it had in its own time", async () => {
    const world = await twoChecks();
    const run = await opened(world, FIRST);
    expect(run.check.message?.lines.join(" ")).not.toMatch(
      /run the pipeline again|before the switch ships/,
    );
    // The latest check, in the panel, still carries it.
    const row = world.migrations.get(MIGRATION)!;
    const record = world.values.get(keys.run(FIRST)) as RunRecord;
    const latestStyle = checkView(record.check, null, record.source);
    expect(latestStyle.message?.lines.at(-1)).toBe(
      "Fix the prompt or code and run the pipeline again, or test another model, before the switch ships.",
    );
    expect(row.latestRunKey).toBe(SECOND);
  });

  it("says when the check opened is the latest, and that tracking stopped after it", async () => {
    const world = await twoChecks();
    const row = world.migrations.get(MIGRATION)!;
    world.migrations.set(MIGRATION, { ...row, state: "resolved" });
    const run = await opened(world, SECOND);
    expect(run.latest).toBe(true);
    expect(run.stoppedTracking).toBe(true);
    expect(run.status).toEqual({
      text: "No regression",
      appearance: "success",
    });
  });
});

describe("an earlier check: access", () => {
  it("refuses a malformed run key before calling Jira or storage", async () => {
    const world = await twoChecks();
    const calls: string[] = [];
    for (const runKey of [
      undefined,
      "",
      "A".repeat(64),
      "a".repeat(63),
      "../x",
    ])
      expect(
        await loadRun(ports(world, true, calls), issueOf(world), runKey),
      ).toEqual({
        ok: false,
        error: "invalid",
      });
    expect(calls).toEqual([]);
  });

  it("reads nothing stored for a user who can't browse the work item", async () => {
    const world = await twoChecks();
    const calls: string[] = [];
    expect(
      await loadRun(ports(world, false, calls), issueOf(world), FIRST),
    ).toEqual({
      ok: false,
      error: "no-access",
    });
    expect(calls).toEqual(["canBrowse"]);
  });

  it("won't open another migration's run from this work item", async () => {
    const world = await twoChecks();
    // A second migration in the same space, with its own run.
    const other = demoCheck({}, "c".repeat(64));
    other.check = { ...other.check, from_model: "gpt-4.1-2025-04-14" };
    await applyEvent(world.ports(), other);
    expect(world.checkruns.has(keys.checkrun("c".repeat(64)))).toBe(true);
    expect(await loadRun(ports(world), issueOf(world), "c".repeat(64))).toEqual(
      {
        ok: false,
        error: "not-found",
      },
    );
  });

  it("won't show a record that names another repository or model", async () => {
    const world = await twoChecks();
    const record = world.values.get(keys.run(FIRST)) as RunRecord;
    world.values.set(keys.run(FIRST), {
      ...record,
      source: { ...record.source, repo_key: "bitbucket:someone/else" },
    });
    expect(await loadRun(ports(world), issueOf(world), FIRST)).toEqual({
      ok: false,
      error: "not-found",
    });
    world.values.delete(keys.run(FIRST));
    expect(await loadRun(ports(world), issueOf(world), FIRST)).toEqual({
      ok: false,
      error: "not-found",
    });
  });
});

describe("Run history and Candidates tested", () => {
  it("marks the latest check and which checks can be opened", async () => {
    const world = await twoChecks();
    const row = world.migrations.get(MIGRATION)!;
    const runs = [...world.checkruns.values()];
    const sources = new Map(
      [FIRST].map((k) => [
        k,
        (world.values.get(keys.run(k)) as RunRecord).source,
      ]),
    );
    const view = panelView(row, null, runs, sources, world.now);
    expect(view.runs.map((r) => [r.runKey, r.latest, r.viewable])).toEqual([
      [SECOND, true, false],
      [FIRST, false, true],
    ]);
  });

  it("lists the ten newest checks, so a migration's first check stays reachable", () => {
    const runs: CheckrunRow[] = Array.from({ length: 12 }, (_, i) => ({
      migrationKey: MIGRATION,
      runKey: i.toString(16).padStart(64, "0"),
      toModel: "gpt-6-luna",
      outcome: "clean",
      regressions: 0,
      minor: 0,
      unchanged: 4,
      unmeasurable: 0,
      sample: false,
      createdAt: i,
    }));
    expect(RUN_HISTORY).toBe(10);
    const rows = runRows(runs, new Map());
    expect(rows).toHaveLength(10);
    expect(rows[0]!.at).toBe(11);
    expect(rows.at(-1)!.at).toBe(2);
  });

  it("opens each candidate's newest run", () => {
    const run = (
      runKey: string,
      toModel: string,
      createdAt: number,
    ): CheckrunRow => ({
      migrationKey: MIGRATION,
      runKey,
      toModel,
      outcome: "regression",
      regressions: 1,
      minor: 0,
      unchanged: 3,
      unmeasurable: 0,
      sample: false,
      createdAt,
    });
    const rows = candidates(
      [
        run(FIRST, "gpt-6-sol", 1),
        run(SECOND, "gpt-6-luna", 2),
        run("d".repeat(64), "gpt-6-sol", 3),
      ],
      new Set(["d".repeat(64)]),
      "d".repeat(64),
    );
    expect(
      rows.map((c) => [c.toModel, c.runKey, c.latest, c.viewable]),
    ).toEqual([
      ["gpt-6-sol", "d".repeat(64), true, true],
      ["gpt-6-luna", SECOND, false, false],
    ]);
  });
});

describe("what the modal says about the check on screen", () => {
  const pr = { text: "Pull request #1", href: null };
  const build = { text: "Pipeline #3", href: null };

  it("names an earlier check and says it isn't the latest", () => {
    expect(
      runNotice(
        {
          latest: false,
          stoppedTracking: false,
          pullRequest: pr,
          build,
          local: false,
        },
        "9 Nov 2026",
      ),
    ).toEqual({
      title: "Earlier check",
      body: "This is the check of 9 Nov 2026 from Pull request #1, not the latest one.",
    });
    expect(
      runNotice(
        {
          latest: false,
          stoppedTracking: false,
          pullRequest: null,
          build,
          local: false,
        },
        "9 Nov 2026",
      ).body,
    ).toBe(
      "This is the check of 9 Nov 2026 from Pipeline #3, not the latest one.",
    );
    expect(
      runNotice(
        {
          latest: false,
          stoppedTracking: false,
          pullRequest: null,
          build: null,
          local: true,
        },
        "9 Nov 2026",
      ).body,
    ).toBe("This is the check of 9 Nov 2026, run locally, not the latest one.");
  });

  it("says the latest check is the latest, and that tracking stopped after it", () => {
    expect(
      runNotice(
        {
          latest: true,
          stoppedTracking: true,
          pullRequest: pr,
          build,
          local: false,
        },
        "10 Nov 2026",
      ),
    ).toEqual({
      title: "Latest check",
      body: "This is the latest check: 10 Nov 2026 from Pull request #1. Modelpin has since stopped tracking this migration.",
    });
    expect(
      runNotice(
        {
          latest: true,
          stoppedTracking: false,
          pullRequest: null,
          build: null,
          local: false,
        },
        "10 Nov 2026",
      ).body,
    ).toBe("This is the latest check: 10 Nov 2026.");
  });

  it("never calls an earlier check that gave no result the last one", () => {
    const check = golden<CheckEvent>("usage-error").check;
    expect(outcomeSentence(check)).toMatch(
      /^The last check didn't produce a result/,
    );
    expect(outcomeSentence(check, "this")).toMatch(
      /^This check didn't produce a result/,
    );
    const earlier = checkView(check, null, demoCheck().source, [], false);
    expect(earlier.message?.lines).toEqual([
      "Nothing about this switch was measured. The log of Pipeline #52 has the details.",
    ]);
    expect(earlier.log?.text).toBe("Pipeline #52");
  });

  it("points an earlier unmeasured check at its Not measured block without asking for a rerun", () => {
    const check = golden<CheckEvent>("edited-scenario").check;
    expect(
      checkView(check, null, demoCheck().source, [], false).message?.lines,
    ).toEqual(["See why under Not measured below."]);
  });
});

describe("an earlier check's outcome sentence", () => {
  it("doesn't say 'yet' about a check that a newer one replaced", () => {
    const some = golden<CheckEvent>("edited-scenario").check;
    expect(outcomeSentence(some)).toMatch(/behaves the same yet\.$/);
    expect(outcomeSentence(some, "this")).toMatch(/behaves the same\.$/);
    const none = {
      ...some,
      results: [],
      not_compared: [],
      counts: { ...some.counts, insufficient_evidence: 0 },
    };
    expect(outcomeSentence(none, "this")).toBe(
      `Modelpin couldn't compare any scenario moving to ${some.to_model}, so this check has no result.`,
    );
  });

  it("keeps the next step on the latest check of a migration still tracked", async () => {
    const world = await twoChecks();
    const row = world.migrations.get(MIGRATION)!;
    world.migrations.set(MIGRATION, {
      ...row,
      latestRunKey: FIRST,
      state: "watching",
    });
    const run = await opened(world, FIRST);
    expect(run.latest).toBe(true);
    expect(run.check.message?.lines.at(-1)).toMatch(
      /before the switch ships\.$/,
    );
  });
});
