import type { CheckEvent, EventSource } from "@modelpin/contract";
import { describe, expect, it } from "vitest";
import { applyEvent } from "../src/domain/apply";
import { verdictComment } from "../src/domain/adf";
import { nextStep } from "../src/domain/copy";
import type { StoredKeys } from "../src/domain/context";
import { keys } from "../src/domain/keys";
import type { CheckrunRow, MigrationRow } from "../src/domain/migration";
import { LIVE_DEMO_MODEL, LIVE_DEMO_REPO } from "../src/domain/live";
import type { Deadline } from "../src/domain/deadline";
import type {
  DecisionView,
  RecordedDecision as DecisionRecordView,
} from "../src/domain/decision";
import {
  candidates,
  checkView,
  contextStatus,
  daysUntil,
  loadPanel,
  panelView,
  type PanelPorts,
  type PanelView,
  retirementLine,
  runRows,
  safeUrl,
  summarySentence,
  viewerOffset,
  viewerToday,
  type RunRecord,
} from "../src/domain/panel";
import { demoCheck, demoWatch, FakeWorld, golden } from "./fakes";

const REPO = "bitbucket:modelpin-demo/support-bot";
const NANO = "gpt-5.4-nano-2026-03-17";
const MIGRATION = keys.migrationId(REPO, NANO);
const NOW = Date.UTC(2026, 10, 9, 8);

/** Applies events through the real consumer logic, then builds the panel from what it stored. */
async function viewAfter(
  ...events: (CheckEvent | ReturnType<typeof demoWatch>)[]
) {
  const world = new FakeWorld();
  for (const event of events) {
    await applyEvent(world.ports(), event);
    world.now += 60_000;
  }
  const row = world.migrations.get(MIGRATION)!;
  const latest = row.latestRunKey
    ? (world.values.get(keys.run(row.latestRunKey)) as RunRecord)
    : null;
  const runs = [...world.checkruns.values()].filter(
    (r) => r.migrationKey === MIGRATION,
  );
  const sources = new Map<string, EventSource>();
  for (const run of runs)
    sources.set(
      run.runKey,
      (world.values.get(keys.run(run.runKey)) as RunRecord).source,
    );
  return panelView(row, latest, runs, sources, NOW);
}

function checkFrom(name: string, runKey = "c".repeat(64)): CheckEvent {
  const golden_ = golden<CheckEvent>(name);
  const event = demoCheck({}, runKey);
  event.check = {
    ...golden_.check,
    run_key: runKey,
    from_model: NANO,
    to_model: "gpt-6-luna",
  };
  return event;
}

const mentionsRegression = (text: string) => /regression/i.test(text);

describe("work item panel: a watched model", () => {
  it("says it isn't checked yet, with the retirement line and the vendor page", async () => {
    const view = await viewAfter(demoWatch());
    expect(view.status).toEqual({ text: "Not checked yet", appearance: "new" });
    expect(view.summary).toBe(
      `${NANO} retires on 1 Apr 2027, and no replacement has been checked yet. To check one, open a pull request that switches the model.`,
    );
    expect(view.retirement).toEqual({
      text: "Retires 1 Apr 2027 · 143 days left",
      link: {
        href: "https://developers.openai.com/api/docs/deprecations",
        text: "OpenAI deprecations page",
      },
      read: "checked 5 Nov 2026",
      source: null,
    });
    expect(view.check).toBeNull();
    expect(view.runs).toEqual([]);
  });
});

describe("work item panel: check outcomes", () => {
  it("shows a regression first, with each scenario's explanation", async () => {
    const view = await viewAfter(demoWatch(), demoCheck());
    expect(view.status).toEqual({
      text: "2 regressions",
      appearance: "removed",
    });
    expect(view.summary).toMatch(
      /^2 of 4 scenarios regressed moving to gpt-6-luna/,
    );
    const check = view.check!;
    expect(check.scope).toBe("4 scenarios, 5 runs per model");
    expect(check.message?.appearance).toBe("error");
    expect(check.message?.title).toBe("What regressed");
    // Plain words, no Python lists, and no repeated "confirmed": the summary already says it once.
    expect(check.message?.lines[0]).toBe(
      "angry_customer: Called cancel_subscription before, now calls no tool. Refused in 0% of runs before, 100% now.",
    );
    expect(check.message?.lines.at(-1)).toBe(
      "Fix the prompt or code and run the pipeline again, or test another model, before the switch ships.",
    );
    // The table doesn't repeat it either (copy pass, 10 Nov 2026).
    expect(
      check.scenarios.filter((s) => /confirmed/i.test(s.whatChanged)),
    ).toEqual([]);
    // Modelpin's own words stay one click away, in the example modal.
    expect(check.scenarios[0]!.raw).toMatch(
      /^tool-call behavior changed: \['cancel_subscription'\] -> \[\]/,
    );
    // An unchanged scenario's number is a p-value, not a confidence, so it isn't shown as one.
    expect(
      check.scenarios.find((s) => s.verdict === "Unchanged")?.confidence,
    ).toBe("—");
    expect(check.scenarios.map((s) => s.verdict)).toEqual([
      "Regression",
      "Regression",
      "Minor change",
      "Unchanged",
    ]);
    expect(check.badges).toEqual([
      { label: "Regressions", count: 2 },
      { label: "Minor changes", count: 1 },
      { label: "Unchanged", count: 1 },
      { label: "Couldn't measure", count: 0 },
    ]);
    expect(check.notMeasured.length).toBeGreaterThan(0);
    expect(view.runs[0]).toMatchObject({
      pullRequest: {
        text: "Pull request #14",
        href: "https://bitbucket.org/modelpin-demo/support-bot/pull-requests/14",
      },
      build: {
        text: "Pipeline #52",
        href: "https://bitbucket.org/modelpin-demo/support-bot/pipelines/results/52",
      },
    });
  });

  it("says which regressions were confirmed in the rows when the headline can't say all were", async () => {
    const event = demoCheck();
    const first = event.check.results.find((r) => r.verdict === "regression")!;
    first.confirmed = false;
    const view = await viewAfter(demoWatch(), event);
    const confirmedRows = view.check!.scenarios.filter((s) =>
      s.whatChanged.endsWith("Confirmed on a second set of runs."),
    );
    expect(confirmedRows.length).toBeGreaterThan(0);
    expect(view.summary).not.toMatch(/each confirmed/);
  });

  it("names a match override under Not measured", async () => {
    const view = await viewAfter(checkFrom("match-override"));
    expect(view.check!.notMeasured).toContain(
      "refund_request accepted with superset matching, set in its scenario file.",
    );
    // The box's one line counts the override it has no phrase for (design pass, 6 Dec 2026, item 8).
    expect(view.check!.notMeasuredBrief).toBe(
      "Not measured: changes in meaning, what 2 of 4 scenarios say (they call no tool), and 1 more.",
    );
  });

  it("shows a clean run without a message", async () => {
    const view = await viewAfter(checkFrom("clean"));
    expect(view.status).toEqual({
      text: "No regression",
      appearance: "success",
    });
    expect(view.check!.message).toBeNull();
  });

  for (const name of ["edited-scenario", "missing-trace", "no-baseline"]) {
    it(`never calls an unmeasurable run (${name}) a regression`, async () => {
      const view = await viewAfter(checkFrom(name));
      expect(view.status).toEqual({
        text: "Couldn't measure",
        appearance: "moved",
      });
      expect(view.check!.message?.title).toBe("Couldn't measure this switch");
      for (const text of [
        view.status.text,
        view.summary,
        ...(view.check!.message?.lines ?? []),
      ])
        expect(mentionsRegression(text)).toBe(false);
    });
  }

  it("lists not-compared scenarios as couldn't measure", async () => {
    const view = await viewAfter(checkFrom("edited-scenario"));
    const rows = view.check!.scenarios.filter((s) =>
      s.whatChanged.startsWith("Not compared"),
    );
    expect(rows.map((r) => r.id)).toEqual(["angry_customer", "refund_request"]);
    expect(rows.every((r) => r.confidence === "Not measured")).toBe(true);
    expect(view.check!.badges.at(-1)).toEqual({
      label: "Couldn't measure",
      count: 2,
    });
  });

  // H-1 (QUALITY_REVIEW_4): a live demo check that measured nothing (Anthropic refused the demo pipeline's calls, its
  // credit used up, say) told the admin to run it again, which spends another of the site's checks on the same refusal.
  it("for the live demo, says another live check may fail the same way, and where the recorded ones are", () => {
    const event = checkFrom("setup-failure");
    const live = {
      ...event.source,
      repo_key: "github:samarthputhraya/support-bot",
      ci: "github",
      build_number: "43588435474",
    } as EventSource;
    const LIVE_NEXT =
      "If Anthropic refused the demo pipeline's calls, another live check may fail the same way. The recorded live checks on the Modelpin page show what a check finds.";
    expect(nextStep(event.check, live, true)).toBe(
      `Check the log of GitHub run 43588435474 to see why. ${LIVE_NEXT}`,
    );
    // Anywhere else, running it again is the way.
    expect(nextStep(event.check, live)).toBe(
      "Check the log of GitHub run 43588435474, then run the workflow again.",
    );
    // The work item's comment says the same.
    const comment = JSON.stringify(
      verdictComment(
        { ...event, source: live },
        "the prompt as first written",
        true,
      ),
    );
    expect(comment).toContain(LIVE_NEXT);
    expect(comment).not.toContain("run the workflow again");
  });

  for (const name of ["setup-failure", "usage-error"]) {
    it(`says an error run (${name}) gave no result, never a regression`, async () => {
      const view = await viewAfter(checkFrom(name));
      expect(view.status).toEqual({ text: "No result", appearance: "default" });
      expect(view.check!.message?.title).toBe("Check gave no result");
      expect(view.check!.notMeasuredEmpty).toBeNull();
      expect(view.check!.measuredAny).toBe(false);
      expect(view.check!.badges).toEqual([]);
      expect(view.check!.scope).toBe("No scenarios compared");
      expect(view.check!.message?.lines[0]).toBe(
        "Nothing about this switch was measured. Check the log of Pipeline #52, then run the pipeline again.",
      );
      expect(view.check!.log).toEqual({
        text: "Pipeline #52",
        href: "https://bitbucket.org/modelpin-demo/support-bot/pipelines/results/52",
      });
      for (const text of [
        view.status.text,
        view.summary,
        ...(view.check!.message?.lines ?? []),
      ])
        expect(mentionsRegression(text)).toBe(false);
    });
  }

  it("compares candidates once more than one was tested", async () => {
    const second = checkFrom("clean", "d".repeat(64));
    second.check.to_model = "gpt-6-luna-mini";
    second.sent_at = "2026-11-09T09:00:00Z";
    const view = await viewAfter(demoWatch(), demoCheck(), second);
    expect(view.candidates.map((c) => [c.toModel, c.status.text])).toEqual([
      ["gpt-6-luna-mini", "No regression"],
      ["gpt-6-luna", "2 regressions"],
    ]);
    expect(view.runs).toHaveLength(2);
  });
});

describe("work item panel: rules", () => {
  it("links only http(s) URLs", () => {
    expect(safeUrl("javascript:alert(1)")).toBeNull();
    expect(safeUrl("data:text/html,x")).toBeNull();
    expect(safeUrl("not a url")).toBeNull();
    expect(safeUrl(null)).toBeNull();
    expect(safeUrl("https://example.com/a")).toBe("https://example.com/a");
  });

  it("counts days to the retirement date", () => {
    expect(daysUntil("2027-04-01", NOW)).toBe(143);
    expect(daysUntil("2026-11-09", NOW)).toBe(0);
    expect(daysUntil("2026-11-08", NOW)).toBe(-1);
    expect(daysUntil("soon", NOW)).toBeNull();
    const row = (retiredAt?: string): MigrationRow => ({
      repoKey: REPO,
      currentModel: NANO,
      state: "watching",
      sample: false,
      updatedAt: 0,
      registryKnown: true,
      ...(retiredAt ? { retiredAt } : {}),
    });
    expect(retirementLine(row("2026-11-10"), NOW)?.text).toBe(
      "Retires 10 Nov 2026 · 1 day left",
    );
    // The vendor switches the model off that day (copy.ts, hasPassed), as the status and the title already say
    // (audit 16 Nov 2026, D3-5: "Retired" and "Retires today" side by side on 30 Nov).
    expect(retirementLine(row("2026-11-09"), NOW)?.text).toBe(
      "Retired 9 Nov 2026",
    );
    expect(retirementLine(row("2026-04-01"), NOW)?.text).toBe(
      "Retired 1 Apr 2026",
    );
    expect(retirementLine(row(), NOW)?.text).toBe(
      "No retirement date published",
    );
  });

  it("names a GitHub run as a workflow run and drops unsafe links", () => {
    const run: CheckrunRow = {
      migrationKey: MIGRATION,
      runKey: "e".repeat(64),
      toModel: "gpt-6-luna",
      outcome: "clean",
      regressions: 0,
      minor: 0,
      unchanged: 4,
      unmeasurable: 0,
      sample: false,
      createdAt: 1,
    };
    const source = {
      ...demoCheck().source,
      ci: "github",
      pr_id: 3,
      pr_url: "javascript:alert(1)",
      build_number: "9",
    } as EventSource;
    expect(runRows([run], new Map([[run.runKey, source]]))[0]).toMatchObject({
      pullRequest: { text: "Pull request #3", href: null },
      build: { text: "GitHub run 9" },
    });
    expect(candidates([run])).toEqual([]);
  });
});

describe("work item panel: loading and access", () => {
  async function storedWorld() {
    const world = new FakeWorld();
    await applyEvent(world.ports(), demoWatch());
    world.now += 60_000;
    await applyEvent(world.ports(), demoCheck());
    return world;
  }

  function ports(
    world: FakeWorld,
    browsable: boolean,
    calls: string[] = [],
    properties = new Map<string, string>(),
    moved = new Map<string, string>(),
  ): PanelPorts {
    return {
      migrationIdFromProperty: async (key) => (
        calls.push("property"),
        properties.get(key) ?? null
      ),
      migrationById: async (id) => world.migrations.get(id) ?? null,
      sameWorkItem: async (stored, current) => moved.get(stored) === current,
      releases: async (projectKey) =>
        projectKey === "SUP"
          ? [
              { name: "v2.2", releaseDate: "2026-10-01", released: true },
              {
                id: "10100",
                name: "v2.3",
                releaseDate: "2027-03-15",
                released: false,
              },
              {
                id: "10101",
                name: "v2.4",
                releaseDate: "2027-04-20",
                released: false,
              },
            ]
          : null,
      storedKeys: async (id) =>
        (world.values.get(keys.jiraKeys(id)) as StoredKeys) ?? null,
      owner: async (projectKey, component) =>
        projectKey === "SUP" && component === "support-bot"
          ? { accountId: "712020:lead-of-support-bot", source: "component" }
          : null,
      summary: async (key) => world.issues.get(key)?.summary ?? null,
      fixVersions: async (key) =>
        key === "SUP-4"
          ? {
              key,
              fixVersions: [
                { id: "10101", name: "v2.4", releaseDate: "2027-04-20" },
              ],
            }
          : null,
      canBrowse: async () => (calls.push("canBrowse"), browsable),
      migrationForIssue: async (key) => {
        calls.push("migration");
        for (const [id, row] of world.migrations)
          if (row.issueKey === key) return { id, row };
        return null;
      },
      runRecord: async (runKey) => (
        calls.push("run"),
        (world.values.get(keys.run(runKey)) as RunRecord) ?? null
      ),
      checkruns: async (id) => (
        calls.push("checkruns"),
        [...world.checkruns.values()].filter((r) => r.migrationKey === id)
      ),
      decisionRecord: async () => null,
      commentAuthor: async () => null,
      nowMs: () => NOW,
    };
  }

  it("reads nothing stored for a user who can't browse the work item", async () => {
    const world = await storedWorld();
    const key = world.migrations.get(MIGRATION)!.issueKey!;
    const calls: string[] = [];
    expect(await loadPanel(ports(world, false, calls), key)).toEqual({
      ok: false,
      error: "no-access",
    });
    expect(calls).toEqual(["canBrowse"]);
  });

  // The lozenge on the closed box (handlers/status.ts): the box's own status, and nothing for a viewer who can't
  // browse the work item or a malformed key, whoever sends it (SPIKES W1).
  it("gives the closed box the status the open box shows, and nothing without access", async () => {
    const world = await storedWorld();
    const key = world.migrations.get(MIGRATION)!.issueKey!;
    const open = await loadPanel(ports(world, true), key);
    expect(open.ok).toBe(true);
    const status = await contextStatus(ports(world, true), key);
    expect(status).toEqual(open.ok ? open.view.status : null);
    expect(status?.appearance).toBe("removed");
    const calls: string[] = [];
    expect(await contextStatus(ports(world, false, calls), key)).toBeNull();
    expect(calls).toEqual(["canBrowse"]);
    const none: string[] = [];
    for (const bad of [undefined, "", "sup-1", "../SUP-1"])
      expect(await contextStatus(ports(world, true, none), bad)).toBeNull();
    expect(none).toEqual([]);
    expect(await contextStatus(ports(world, true), "SUP-999")).toBeNull();
  });

  it("refuses a malformed work item key before calling Jira", async () => {
    const world = await storedWorld();
    const calls: string[] = [];
    for (const key of [undefined, "", "sup-1", "SUP-0", "../SUP-1", "SUP-1?x"])
      expect(await loadPanel(ports(world, true, calls), key)).toEqual({
        ok: false,
        error: "invalid",
      });
    expect(calls).toEqual([]);
  });

  // Code review of release B, 19 Nov 2026 (finding 8): a space with a component named like its key ("KAN") must not
  // make that component's lead the owner of a model added by hand.
  it("looks up an added model's owner as the space lead, never a component named after the space", async () => {
    const world = new FakeWorld();
    world.migrations.set("added-gpt-4o", {
      repoKey: "added:SUP",
      currentModel: "gpt-4o",
      state: "watching",
      sample: false,
      updatedAt: 1,
      issueKey: "SUP-50",
      projectKey: "SUP",
      vendorStatus: "deprecated",
      registryKnown: true,
      retiredAt: "2027-01-14",
    });
    const asked: (string | null)[] = [];
    const result = await loadPanel(
      {
        ...ports(world, true),
        owner: async (_project, component) => (asked.push(component), null),
      },
      "SUP-50",
    );
    expect(result.ok).toBe(true);
    expect(asked).toEqual([null]);
    // The view says where the facts came from, for the agent's answer (agent.ts).
    expect((result as { view: PanelView }).view.origin).toBe("added");
  });

  it("says a work item without a migration isn't one", async () => {
    const world = await storedWorld();
    expect(await loadPanel(ports(world, true), "SUP-2")).toEqual({
      ok: false,
      error: "not-migration",
    });
  });

  it("builds the view for a migration work item, with the release deadline and the late switch", async () => {
    const world = await storedWorld();
    const key = world.migrations.get(MIGRATION)!.issueKey!;
    const result = await loadPanel(ports(world, true), key);
    expect(result.ok).toBe(true);
    const view = (result as { view: PanelView }).view;
    expect(view.status.text).toBe("2 regressions");
    expect(view.runs).toHaveLength(1);
    // The panel's headline names the deadline; the late switch is said once, in the warning under the strip.
    expect(view.headline).toContain(
      `The switch must ship by v2.3 (15 Mar 2027), the last SUP release before ${NANO} retires on 1 Apr 2027.`,
    );
    expect(view.headline).not.toContain("SUP-4");
    // The context box has no strip, so its summary says both.
    expect(view.summary).toContain(
      "But SUP-4, which makes the switch, is planned for v2.4, 19 days after it retires.",
    );
    expect(view.deadline?.late).toEqual([
      {
        title: "Planned after retirement",
        body: `SUP-4 is planned for v2.4 on 20 Apr 2027, 19 days after ${NANO} retires on 1 Apr 2027. Move it to v2.3 or earlier so it ships before then.`,
        source: "From the fix version of SUP-4",
        move: { issueKey: "SUP-4", from: "v2.4", to: "v2.3" },
      },
    ]);
    expect(
      view.deadline?.strip.map((i) => [i.label, i.lozenge?.text ?? ""]),
    ).toEqual([
      ["Today", ""],
      ["v2.3", "Ships before retirement"],
      [`${NANO} retires`, ""],
      ["v2.4", "Ships after retirement"],
    ]);
    expect(view.deadline?.strip.at(-1)?.note).toBe("SUP-4, the switch");
    expect(view.deadline?.caption).toBe("From SUP releases");
    expect(view.context).toEqual([
      {
        label: "Owner",
        user: "712020:lead-of-support-bot",
        source: "Component lead of support-bot",
      },
      {
        label: "Switch work",
        items: [{ key: "SUP-4", summary: "SUP-4" }],
        source: "From branch SUP-4-switch-model",
      },
      {
        label: "Built on this model",
        items: [
          { key: "SUP-3", summary: "SUP-3" },
          { key: "SUP-2", summary: "SUP-2" },
        ],
        source: "From commit history of app/",
      },
    ]);
  });

  it("finds a migration after its work item moved, through the work item's own property", async () => {
    const world = await storedWorld();
    const stored = world.migrations.get(MIGRATION)!.issueKey!;
    const properties = new Map([["OPS-7", MIGRATION]]);
    const moved = new Map([[stored, "OPS-7"]]);
    const result = await loadPanel(
      ports(world, true, [], properties, moved),
      "OPS-7",
    );
    expect(result.ok).toBe(true);
  });

  it("shows nothing when a migration id is copied onto another work item's property", async () => {
    const world = await storedWorld();
    const properties = new Map([
      ["OPS-8", MIGRATION],
      ["OPS-9", "m:not-a-migration-id"],
    ]);
    for (const key of ["OPS-8", "OPS-9"])
      expect(await loadPanel(ports(world, true, [], properties), key)).toEqual({
        ok: false,
        error: "not-migration",
      });
  });
  it("still shows the evidence when the releases or the owner can't be read (defect review, 9 Nov 2026)", async () => {
    const world = await storedWorld();
    const key = world.migrations.get(MIGRATION)!.issueKey!;
    const failing = {
      ...ports(world, true),
      releases: async () => {
        throw new Error("429");
      },
    };
    const result = await loadPanel(failing, key);
    expect(result.ok).toBe(true);
    const view = (result as { view: PanelView }).view;
    expect(view.check?.message?.title).toBe("What regressed");
    expect(view.deadline).toBeNull();
    expect(view.contextUnavailable).toBe(true);
  });

  it("keeps the deadline of a migration whose model is gone while its switch work still has to ship", async () => {
    const world = await storedWorld();
    const row = world.migrations.get(MIGRATION)!;
    world.migrations.set(MIGRATION, { ...row, state: "resolved" });
    const result = await loadPanel(ports(world, true), row.issueKey!);
    const view = (result as { view: PanelView }).view;
    expect(view.status.text).toBe("No longer used");
    expect(view.check).toBeNull();
    // Merged isn't shipped: SUP-4 is still planned after the date, so the warning and its Move stay.
    expect(view.deadline?.late).toEqual([
      expect.objectContaining({
        title: "Planned after retirement",
        move: { issueKey: "SUP-4", from: "v2.4", to: "v2.3" },
      }),
    ]);
    expect(view.headline).toBe(
      `Modelpin no longer finds ${NANO} in support-bot, so it has stopped tracking this migration. The switch must ship by v2.3 (15 Mar 2027), the last SUP release before ${NANO} retires on 1 Apr 2027.`,
    );
    // The panel says the late switch once, in the warning; the context box says it in its summary.
    expect(view.headline).not.toContain("SUP-4");
    expect(view.summary).toContain(
      "But SUP-4, which makes the switch, is planned for v2.4, 19 days after it retires.",
    );
  });

  it("shows no deadline for a migration whose model is gone when no switch work is named", async () => {
    const world = await storedWorld();
    const row = world.migrations.get(MIGRATION)!;
    world.migrations.set(MIGRATION, { ...row, state: "resolved" });
    const noSwitch = {
      ...ports(world, true),
      fixVersions: async () => null,
    };
    const view = (
      (await loadPanel(noSwitch, row.issueKey!)) as { view: PanelView }
    ).view;
    expect(view.deadline).toBeNull();
    expect(view.headline).toBe(
      `Modelpin no longer finds ${NANO} in support-bot, so it has stopped tracking this migration.`,
    );
  });

  it("shows no deadline for a migration whose model is gone once the retirement date has passed", async () => {
    const world = await storedWorld();
    const row = world.migrations.get(MIGRATION)!;
    world.migrations.set(MIGRATION, {
      ...row,
      state: "resolved",
      retiredAt: "2026-11-01",
    });
    const view = (
      (await loadPanel(ports(world, true), row.issueKey!)) as {
        view: PanelView;
      }
    ).view;
    expect(view.deadline).toBeNull();
  });

  it("counts days on the viewer's calendar, within a day of the server's", () => {
    // NOW is 9 Nov 2026 in UTC; a viewer in IST just after midnight is already on 10 Nov.
    expect(viewerToday(NOW, "2026-11-10")).toBe("2026-11-10");
    expect(viewerToday(NOW, "2026-11-08")).toBe("2026-11-08");
    expect(viewerToday(NOW, "2026-11-12")).toBe("2026-11-09");
    expect(viewerToday(NOW, "10/11/2026")).toBe("2026-11-09");
    expect(viewerToday(NOW, undefined)).toBe("2026-11-09");
  });

  it("takes the viewer's UTC offset as the page sends it, and UTC for anything else", () => {
    expect(viewerOffset(-330)).toBe(-330);
    expect(viewerOffset(480)).toBe(480);
    expect(viewerOffset(0)).toBe(0);
    for (const sent of [841, -841, 1.5, "-330", null, undefined, Number.NaN])
      expect(viewerOffset(sent)).toBe(0);
  });
});

// C3, U6 and the copy pass: on the [Live demo] work item a judge can't open a pull request on the demo repository, nor
// run its workflow again.
describe("work item panel: the live demo", () => {
  const liveRow: MigrationRow = {
    repoKey: LIVE_DEMO_REPO,
    currentModel: LIVE_DEMO_MODEL,
    state: "watching",
    sample: false,
    updatedAt: 1,
    issueKey: "KAN-2",
    projectKey: "KAN",
    vendorStatus: "deprecated",
    registryKnown: true,
    retiredAt: "2026-11-30",
  };
  const DEC_2 = Date.UTC(2026, 11, 2, 9);

  it("before its result, points to the Live check section, not to a pull request", () => {
    const text = summarySentence(liveRow, null, DEC_2);
    expect(text).toBe(
      `${LIVE_DEMO_MODEL} retired on 30 Nov 2026, and no live check result has arrived yet. A Jira admin can see where the latest live check has got to, or start another, in the Live check section on the Modelpin page.`,
    );
    expect(text).not.toMatch(/pull request/);
    expect(summarySentence(liveRow, null, DEC_2, true)).toBe(
      `${LIVE_DEMO_MODEL} retired on 30 Nov 2026. Earlier checks are under Run history; a Jira admin can see where the latest live check has got to in the Live check section on the Modelpin page.`,
    );
    // Before the date it still says "retires".
    expect(summarySentence(liveRow, null, Date.UTC(2026, 10, 26))).toMatch(
      /retires on 30 Nov 2026, and no live check result has arrived yet/,
    );
    // A team's own pipeline keeps the pull request.
    expect(summarySentence({ ...liveRow, repoKey: REPO }, null, DEC_2)).toMatch(
      /open a pull request that switches the model\.$/,
    );
  });

  it("after a regression, says the fix-and-run-again advice is for the viewer's own repository", () => {
    const event = demoCheck({
      repo_key: LIVE_DEMO_REPO,
      ci: "github",
      build_number: "43588435474",
    });
    expect(
      checkView(event.check, null, event.source).message?.lines.at(-1),
    ).toBe(
      "On your own repository, fix the prompt or code and run the workflow again, or test another model, before the switch ships.",
    );
    // From Run history, no advice at all, as before.
    expect(
      checkView(event.check, null, event.source, [], false).message?.lines.some(
        (l) => l.includes("own repository"),
      ),
    ).toBe(false);
  });
});

// Second review of 3.21.0 (27 Nov 2026): after a no-go the box said "Add one so the switch can ship in time" while
// the grid said "Try another replacement or prompt", and after the date a go left the box with no next step.
describe("the box after a decision on the latest check", () => {
  async function parts() {
    const world = new FakeWorld();
    for (const event of [demoWatch(), demoCheck()]) {
      await applyEvent(world.ports(), event);
      world.now += 60_000;
    }
    const row = world.migrations.get(MIGRATION)!;
    const latest = world.values.get(keys.run(row.latestRunKey!)) as RunRecord;
    const runs = [...world.checkruns.values()].filter(
      (r) => r.migrationKey === MIGRATION,
    );
    const sources = new Map<string, EventSource>(
      runs.map((run) => [
        run.runKey,
        (world.values.get(keys.run(run.runKey)) as RunRecord).source,
      ]),
    );
    return { row, latest, runs, sources };
  }
  const RELEASE =
    "No release is planned in KAN before gpt-5.4-nano-2026-03-17 retires on 1 Apr 2027. Add one so the switch can ship in time.";
  const due = {
    sentence: RELEASE,
    lateSentence: null,
    late: [],
  } as unknown as Deadline;
  const decided = (
    decision: DecisionRecordView["decision"],
    stale = false,
  ): DecisionView => ({
    form: null,
    recorded: {
      decision,
      label: decision,
      summary: "",
      at: NOW,
      runAt: null,
      by: null,
      stale,
      commentGone: false,
      gate: null,
    },
    unavailable: false,
  });
  const box = async (
    decision: DecisionView | null,
    nowMs = NOW,
    retiredAt?: string,
  ) => {
    const { row, latest, runs, sources } = await parts();
    return panelView(
      retiredAt ? { ...row, retiredAt } : row,
      latest,
      runs,
      sources,
      nowMs,
      due,
      null,
      false,
      decision,
    );
  };

  it("after a no-go: try another replacement, and no release advice", async () => {
    const view = await box(decided("no-go"));
    expect(view.decisionStep).toBe("Try another replacement or prompt.");
    expect(view.summary).not.toContain("Add one so the switch can ship");
  });

  it("after a go once the model has retired: ship now", async () => {
    const view = await box(decided("go"), NOW, "2026-11-01");
    expect(view.decisionStep).toBe(
      `${NANO} retired on 1 Nov 2026, so ship the switch now.`,
    );
  });

  it("says no step on a migration Modelpin has stopped tracking", async () => {
    const { row, latest, runs, sources } = await parts();
    for (const decision of [decided("no-go"), decided("go")]) {
      const view = panelView(
        { ...row, state: "resolved", retiredAt: "2026-11-01" },
        latest,
        runs,
        sources,
        NOW,
        due,
        null,
        false,
        decision,
      );
      expect(view.decisionStep).toBeNull();
    }
  });

  it("before the date a go or a pin keeps the release advice, and a stale decision changes nothing", async () => {
    for (const decision of [
      decided("go"),
      decided("pin"),
      decided("no-go", true),
      null,
    ]) {
      const view = await box(decision);
      expect(view.decisionStep).toBeNull();
      expect(view.summary).toContain(RELEASE);
    }
  });
});
