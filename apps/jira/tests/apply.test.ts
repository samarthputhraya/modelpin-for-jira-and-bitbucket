import { describe, expect, it } from "vitest";
import { OUTCOME_PREFIX } from "../src/domain/adf";
import { applyEvent } from "../src/domain/apply";
import { keys } from "../src/domain/keys";
import { LIVE_DEMO_REPO } from "../src/domain/live";
import { demoCheck, demoWatch, FakeWorld, golden } from "./fakes";

const REPO = "bitbucket:modelpin-demo/support-bot";
const NANO = "gpt-5.4-nano-2026-03-17";
const MIGRATION = keys.migrationId(REPO, NANO);

describe("watch events", () => {
  it("open one work item for an affected model, with the due date and labels", async () => {
    const world = new FakeWorld();
    await applyEvent(world.ports(), demoWatch());
    const [issue] = world.migrationIssues();
    expect(issue).toMatchObject({
      projectKey: "SUP",
      summary:
        "Migrate support-bot off gpt-5.4-nano-2026-03-17 before 1 Apr 2027",
      duedate: "2027-04-01",
      labels: ["modelpin", "model-migration"],
      migrationId: MIGRATION,
    });
    expect(world.migrations.get(MIGRATION)).toMatchObject({
      state: "watching",
      issueKey: issue!.key,
      affected: true,
      retiredAt: "2027-04-01",
      successor: "gpt-6-luna",
      registryKnown: true,
    });
  });

  it("never duplicate the work item when the same watch arrives again", async () => {
    const world = new FakeWorld();
    await applyEvent(world.ports(), demoWatch());
    await applyEvent(
      world.ports(),
      demoWatch(undefined, "2026-11-10T06:00:00Z"),
    );
    expect(world.migrationIssues()).toHaveLength(1);
  });

  it("store a model that isn't affected without opening a work item", async () => {
    const world = new FakeWorld();
    await applyEvent(world.ports(), demoWatch(["gpt-6-luna"]));
    expect(world.migrationIssues()).toHaveLength(0);
    expect(
      world.migrations.get(keys.migrationId(REPO, "gpt-6-luna")),
    ).toMatchObject({ state: "watching", affected: false });
  });

  it("never open a work item for a model the registry doesn't know", async () => {
    const world = new FakeWorld();
    const event = demoWatch();
    event.watch.models[0] = {
      ...event.watch.models[0]!,
      known: false,
      affected: true,
    };
    await applyEvent(world.ports(), event);
    expect(world.migrationIssues()).toHaveLength(0);
  });

  it("leave out fields the create screen doesn't have, and say so", async () => {
    const world = new FakeWorld();
    world.settableFields = { duedate: false, labels: false, assignee: false };
    await applyEvent(world.ports(), demoWatch());
    const [issue] = world.migrationIssues();
    expect(issue!.duedate).toBeUndefined();
    expect(issue!.labels).toBeUndefined();
    expect(world.notes).toContainEqual({
      reason: "fields-left-out",
      detail: "duedate,labels",
    });
  });

  // BUILD_BRIEF 7.3. SangnanWu's test on 4 Dec 2026 (developer community thread 103885): the panel named an owner,
  // but the work items were unassigned, so they weren't in the owner's assigned work.
  it("assign the new work item to the space lead when the create screen has Assignee", async () => {
    const world = new FakeWorld();
    world.owners.set("SUP|", "lead-1");
    await applyEvent(world.ports(), demoWatch());
    expect(world.migrationIssues()[0]!.assignee).toBe("lead-1");
  });

  it("assign the lead of the component named after the repository before the space lead", async () => {
    const world = new FakeWorld();
    world.owners.set("SUP|", "lead-1");
    world.owners.set("SUP|support-bot", "component-lead-2");
    await applyEvent(world.ports(), demoWatch());
    expect(world.migrationIssues()[0]!.assignee).toBe("component-lead-2");
  });

  it("leave the assignee empty when the create screen has no Assignee or nobody owns the space", async () => {
    const world = new FakeWorld();
    world.owners.set("SUP|", "lead-1");
    world.settableFields = { duedate: true, labels: true, assignee: false };
    await applyEvent(world.ports(), demoWatch());
    const nobody = new FakeWorld();
    await applyEvent(nobody.ports(), demoWatch());
    for (const w of [world, nobody]) {
      expect(w.migrationIssues()).toHaveLength(1);
      expect(w.migrationIssues()[0]!.assignee).toBeUndefined();
      expect(w.notes).toEqual([]);
    }
  });

  it("create the work item unassigned, and say why, when Jira won't assign the owner", async () => {
    const world = new FakeWorld();
    world.owners.set("SUP|", "lead-1");
    world.unassignable.add("lead-1");
    await applyEvent(world.ports(), demoWatch());
    expect(world.migrationIssues()).toHaveLength(1);
    expect(world.migrationIssues()[0]!.assignee).toBeUndefined();
    expect(world.notes).toEqual([
      { reason: "assignee-refused", detail: "400" },
    ]);
    expect(world.migrations.get(MIGRATION)?.issueKey).toBe(
      world.migrationIssues()[0]!.key,
    );
  });

  it("create the work item unassigned when Jira can't say who owns the space", async () => {
    for (const how of ["refuse", "fail"] as const) {
      const world = new FakeWorld();
      world.owners.set("SUP|", "lead-1");
      if (how === "refuse") world.refuse("owner", 403);
      else world.failOnce("owner");
      await applyEvent(world.ports(), demoWatch());
      expect(world.migrationIssues()).toHaveLength(1);
      expect(world.migrationIssues()[0]!.assignee).toBeUndefined();
    }
  });

  it("never assign again once the work item exists", async () => {
    const world = new FakeWorld();
    await applyEvent(world.ports(), demoWatch());
    world.owners.set("SUP|", "lead-1");
    await applyEvent(
      world.ports(),
      demoWatch(undefined, "2026-11-10T06:00:00Z"),
    );
    expect(world.migrationIssues()).toHaveLength(1);
    expect(world.migrationIssues()[0]!.assignee).toBeUndefined();
  });

  it("store the row and say so when no space is set up yet; the next event creates the work item", async () => {
    const world = new FakeWorld();
    world.target = null;
    await applyEvent(world.ports(), demoWatch());
    expect(world.migrationIssues()).toHaveLength(0);
    expect(world.notes).toContainEqual({
      reason: "no-default-space",
      detail: undefined,
    });
    world.target = { projectKey: "SUP", issueTypeId: "10002" };
    await applyEvent(
      world.ports(),
      demoWatch(undefined, "2026-11-10T06:00:00Z"),
    );
    expect(world.migrationIssues()).toHaveLength(1);
  });

  it("resolve a migration once its model is gone, with one comment and no transition", async () => {
    const world = new FakeWorld();
    await applyEvent(world.ports(), demoWatch());
    const later = demoWatch(["gpt-6-luna"], "2026-11-12T06:00:00Z");
    await applyEvent(world.ports(), later);
    await applyEvent(world.ports(), later); // redelivered
    const [issue] = world.migrationIssues();
    expect(world.migrations.get(MIGRATION)?.state).toBe("resolved");
    expect(issue!.comments).toHaveLength(1);
    expect(JSON.stringify(issue!.comments[0]!.body)).toContain(
      "Modelpin no longer finds",
    );
  });

  it("skip a watch older than the newest one already applied", async () => {
    const world = new FakeWorld();
    await applyEvent(
      world.ports(),
      demoWatch(undefined, "2026-11-12T06:00:00Z"),
    );
    await applyEvent(
      world.ports(),
      demoWatch(["gpt-6-luna"], "2026-11-11T06:00:00Z"),
    );
    expect(world.migrations.get(MIGRATION)?.state).toBe("watching");
    expect(world.logs.at(-1)).toMatchObject({
      outcome: "older-than-last-watch",
    });
  });
});

describe("check events", () => {
  it("add the verdict comment to the migration opened by watch, and update the row", async () => {
    const world = new FakeWorld();
    await applyEvent(world.ports(), demoWatch());
    await applyEvent(world.ports(), demoCheck());
    const [issue] = world.migrationIssues();
    expect(issue!.comments).toHaveLength(1);
    const body = JSON.stringify(issue!.comments[0]!.body);
    expect(body).toContain("2 of 4 scenarios regressed moving to gpt-6-luna");
    expect(body).toContain("Pull request #14");
    expect(world.migrations.get(MIGRATION)).toMatchObject({
      state: "regression",
      targetModel: "gpt-6-luna",
      latestRunKey: "b".repeat(64),
      latestRegressions: 2,
      latestPrId: 14,
      // The run's own send time, so history follows run order, not delivery order.
      lastCheckedAt: Date.parse(demoCheck().sent_at),
    });
    expect(world.checkruns.get(keys.checkrun("b".repeat(64)))).toMatchObject({
      toModel: "gpt-6-luna",
      outcome: "regression",
      regressions: 2,
    });
    expect(world.values.get(keys.run("b".repeat(64)))).toMatchObject({
      check: { outcome: "regression" },
    });
  });

  it("open a migration work item when no watch came first", async () => {
    const world = new FakeWorld();
    await applyEvent(world.ports(), demoCheck());
    const [issue] = world.migrationIssues();
    expect(issue!.summary).toBe(
      "Migrate support-bot off gpt-5.4-nano-2026-03-17",
    );
    expect(issue!.duedate).toBeUndefined();
  });

  // The GitHub snippet's retirement scan (Jira 3.41.0) runs after its checks: it must fill in the date on the
  // migration the check opened, not open a second work item.
  it("a scan after the check gives that migration its retirement date, on the same work item", async () => {
    const world = new FakeWorld();
    await applyEvent(world.ports(), demoCheck());
    const [opened] = world.migrationIssues();
    await applyEvent(world.ports(), demoWatch());
    expect(world.migrationIssues()).toHaveLength(1);
    expect(world.migrations.get(MIGRATION)).toMatchObject({
      issueKey: opened!.key,
      affected: true,
      retiredAt: "2027-04-01",
      registryKnown: true,
    });
    // Audit 16 Nov 2026 (A-3): the work item itself got neither the due date nor the dated title, so Jira's own
    // boards and filters never saw the deadline.
    expect(world.issues.get(opened!.key)).toMatchObject({
      summary:
        "Migrate support-bot off gpt-5.4-nano-2026-03-17 before 1 Apr 2027",
      duedate: "2027-04-01",
    });
    // A title a person then changes stays theirs at the next scan.
    world.issues.get(opened!.key)!.summary = "Our own title";
    await applyEvent(
      world.ports(),
      demoWatch(undefined, "2026-11-10T06:00:00Z"),
    );
    expect(world.issues.get(opened!.key)!.summary).toBe("Our own title");
  });

  // Audit 16 Nov 2026 (M-2): the Model migration box starts collapsed, so a work item's first screen showed no outcome.
  describe("the latest check's outcome, first in the description", () => {
    const firstLine = (key: string, world: FakeWorld) => {
      const first = world.issues.get(key)!.description.content[0] as {
        type: string;
        content?: { text?: string }[];
      };
      return first.type === "paragraph"
        ? (first.content ?? []).map((t) => t.text ?? "").join("")
        : "";
    };
    const lines = (key: string, world: FakeWorld) =>
      world.issues
        .get(key)!
        .description.content.filter((n) =>
          JSON.stringify(n).includes(OUTCOME_PREFIX),
        ).length;

    it("is added on the first check and replaced, not repeated, by the next", async () => {
      const world = new FakeWorld();
      await applyEvent(world.ports(), demoCheck());
      const [opened] = world.migrationIssues();
      expect(firstLine(opened!.key, world)).toMatch(
        /^Latest check: \d+ of \d+ scenarios regressed moving to gpt-6-luna/,
      );
      const clean = demoCheck({}, "c".repeat(64));
      clean.check.outcome = "clean";
      clean.check.counts = { ...clean.check.counts, regression: 0 };
      clean.sent_at = "2026-11-12T06:00:00Z";
      await applyEvent(world.ports(), clean);
      expect(firstLine(opened!.key, world)).toMatch(
        /^Latest check: No regression on \d+ scenarios moving to gpt-6-luna/,
      );
      expect(lines(opened!.key, world)).toBe(1);
    });

    it("never rewrites a description a person changed", async () => {
      const world = new FakeWorld();
      await applyEvent(world.ports(), demoCheck());
      const [opened] = world.migrationIssues();
      const issue = world.issues.get(opened!.key)!;
      issue.descriptionEdited = true;
      const before = structuredClone(issue.description);
      const next = demoCheck({}, "c".repeat(64));
      next.sent_at = "2026-11-12T06:00:00Z";
      await applyEvent(world.ports(), next);
      expect(world.issues.get(opened!.key)!.description).toEqual(before);
    });

    it("isn't changed by an older check that arrives late", async () => {
      const world = new FakeWorld();
      const newer = demoCheck();
      newer.sent_at = "2026-11-12T06:00:00Z";
      await applyEvent(world.ports(), newer);
      const [opened] = world.migrationIssues();
      const shown = firstLine(opened!.key, world);
      const older = demoCheck({}, "c".repeat(64));
      older.check.outcome = "clean";
      older.sent_at = "2026-11-08T06:00:00Z";
      await applyEvent(world.ports(), older);
      expect(firstLine(opened!.key, world)).toBe(shown);
    });

    it("never stops the result when Jira refuses the edit", async () => {
      const world = new FakeWorld();
      world.refuse("setOutcomeLine", 403);
      await applyEvent(world.ports(), demoCheck());
      const [opened] = world.migrationIssues();
      expect(world.issues.get(opened!.key)!.comments).toHaveLength(1);
      expect(world.migrations.get(MIGRATION)?.latestRunKey).toBe(
        "b".repeat(64),
      );
    });
  });

  it("keeps the date on the migration and says so in Health when Jira refuses to set it", async () => {
    const world = new FakeWorld();
    await applyEvent(world.ports(), demoCheck());
    world.refuse("fillDates", 400);
    await applyEvent(world.ports(), demoWatch());
    expect(world.migrations.get(MIGRATION)?.retiredAt).toBe("2027-04-01");
    expect(world.notes).toContainEqual({
      reason: "dates-not-set",
      detail: "400",
    });
  });

  it("never overwrites a title or a due date a person set before the date arrived", async () => {
    const world = new FakeWorld();
    await applyEvent(world.ports(), demoCheck());
    const [opened] = world.migrationIssues();
    const issue = world.issues.get(opened!.key)!;
    issue.summary = "Switch the support bot's model";
    issue.duedate = "2027-03-01";
    await applyEvent(world.ports(), demoWatch());
    expect(world.issues.get(opened!.key)).toMatchObject({
      summary: "Switch the support bot's model",
      duedate: "2027-03-01",
    });
  });

  // QUALITY_REVIEW_4, C-01: a pipeline's work item as complete as the live demo's (KAN-9 against SUP-27, 18 Nov).
  describe("a pipeline's work item as complete as the demo's", () => {
    const text = (key: string, world: FakeWorld) =>
      JSON.stringify(world.issues.get(key)!.description);
    const firstText = (key: string, world: FakeWorld) =>
      (
        (world.issues.get(key)!.description.content[0]?.content ?? []) as {
          text?: string;
        }[]
      )
        .map((t) => t.text ?? "")
        .join("");

    it("a scan after the check gives its work item the retirement facts, under the latest check's line", async () => {
      const world = new FakeWorld();
      await applyEvent(world.ports(), demoCheck());
      const [opened] = world.migrationIssues();
      await applyEvent(world.ports(), demoWatch());
      const described = text(opened!.key, world);
      expect(described).toContain("still uses ");
      expect(described).toContain("Successor named by OpenAI");
      expect(described).toContain("OpenAI deprecations page");
      expect(described).not.toContain("Modelpin checked a model change");
      expect(firstText(opened!.key, world)).toMatch(/^Latest check: /);
      expect(world.logs).toContainEqual(
        expect.objectContaining({
          op: "fill",
          fields: ["summary", "duedate", "description"],
        }),
      );
    });

    it("completes a work item opened before the fill existed, whose migration already has its date (KAN-9)", async () => {
      const world = new FakeWorld();
      await applyEvent(world.ports(), demoCheck());
      const [opened] = world.migrationIssues();
      // As production left it: a scan on 15 Nov dated the migration, but not its work item.
      world.migrations.set(MIGRATION, {
        ...world.migrations.get(MIGRATION)!,
        retiredAt: "2027-04-01",
      });
      await applyEvent(world.ports(), demoWatch());
      expect(world.issues.get(opened!.key)).toMatchObject({
        summary:
          "Migrate support-bot off gpt-5.4-nano-2026-03-17 before 1 Apr 2027",
        duedate: "2027-04-01",
      });
      expect(text(opened!.key, world)).toContain("Successor named by OpenAI");
    });

    it("never fills again a due date a person cleared, nor a description a person changed", async () => {
      const world = new FakeWorld();
      await applyEvent(world.ports(), demoCheck());
      const [opened] = world.migrationIssues();
      const issue = world.issues.get(opened!.key)!;
      issue.descriptionEdited = true;
      const before = structuredClone(issue.description);
      await applyEvent(world.ports(), demoWatch());
      expect(issue.description).toEqual(before);
      expect(issue.duedate).toBe("2027-04-01");
      issue.duedate = undefined;
      issue.changedByPeople = new Set(["duedate"]);
      await applyEvent(
        world.ports(),
        demoWatch(undefined, "2026-11-10T06:00:00Z"),
      );
      expect(issue.duedate).toBeUndefined();
    });

    it("a check that opens the work item once the date is known gives it the dated title, due date and facts", async () => {
      const world = new FakeWorld();
      world.target = null;
      await applyEvent(world.ports(), demoWatch());
      expect(world.migrationIssues()).toHaveLength(0);
      world.target = { projectKey: "SUP", issueTypeId: "10002" };
      await applyEvent(world.ports(), demoCheck());
      const [opened] = world.migrationIssues();
      expect(opened).toMatchObject({
        summary:
          "Migrate support-bot off gpt-5.4-nano-2026-03-17 before 1 Apr 2027",
        duedate: "2027-04-01",
      });
      expect(text(opened!.key, world)).toContain("which retires on 1 Apr 2027");
      expect(text(opened!.key, world)).toContain(
        "modelpin check --from gpt-5.4-nano-2026-03-17 --to gpt-6-luna",
      );
      expect(firstText(opened!.key, world)).toMatch(/^Latest check: /);
    });

    it("never reads a live demo's or the sample's work item to fill it", async () => {
      const world = new FakeWorld();
      const live = demoCheck({ repo_key: LIVE_DEMO_REPO });
      await applyEvent(world.ports(), live);
      const liveWatch = demoWatch();
      liveWatch.source = { ...liveWatch.source, repo_key: LIVE_DEMO_REPO };
      await applyEvent(world.ports(), liveWatch);
      const sample = demoCheck();
      sample.sample = true;
      await applyEvent(world.ports(), sample);
      const sampleWatch = demoWatch();
      sampleWatch.sample = true;
      await applyEvent(world.ports(), sampleWatch);
      expect(world.fillCalls).toBe(0);
    });

    // Code review of release A, 18 Nov 2026 (M1): the same first 10 took every scan's reads, so an 11th never filled.
    it("reads at most 10 work items a scan, each once, so the next scan reaches the rest", async () => {
      const world = new FakeWorld();
      const models = Array.from({ length: 12 }, (_, i) => `model-${i}`);
      for (const [i, model] of models.entries()) {
        const check = demoCheck({}, String(i).padStart(64, "d"));
        check.check.from_model = model;
        await applyEvent(world.ports(), check);
      }
      const watch = (sentAt: string) => {
        const event = demoWatch(undefined, sentAt);
        const template = event.watch.models[0]!;
        event.watch.models = models.map((id) => ({ ...template, id }));
        return event;
      };
      await applyEvent(world.ports(), watch("2026-11-09T06:00:00Z"));
      expect(world.fillCalls).toBe(10);
      await applyEvent(world.ports(), watch("2026-11-10T06:00:00Z"));
      expect(world.fillCalls).toBe(12);
      expect(
        world.migrationIssues().every((i) => i.duedate === "2027-04-01"),
      ).toBe(true);
      await applyEvent(world.ports(), watch("2026-11-11T06:00:00Z"));
      expect(world.fillCalls).toBe(12);
    });

    // Code review of release A (M2): these were retried, and noted as refused, at every scan.
    it("a deleted work item is looked at once, with no note in Health", async () => {
      const world = new FakeWorld();
      await applyEvent(world.ports(), demoCheck());
      world.issues.delete(world.migrationIssues()[0]!.key);
      for (const day of ["09", "10", "11"])
        await applyEvent(
          world.ports(),
          demoWatch(undefined, `2026-11-${day}T06:00:00Z`),
        );
      expect(world.fillCalls).toBe(1);
      expect(world.notes.map((n) => n.reason)).not.toContain("dates-not-set");
    });

    it("a space whose edit screen has no due date still gets the dated title and facts, once", async () => {
      const world = new FakeWorld();
      await applyEvent(world.ports(), demoCheck());
      const [opened] = world.migrationIssues();
      world.issues.get(opened!.key)!.refusesFields = new Set(["duedate"]);
      await applyEvent(world.ports(), demoWatch());
      expect(world.issues.get(opened!.key)).toMatchObject({
        summary:
          "Migrate support-bot off gpt-5.4-nano-2026-03-17 before 1 Apr 2027",
        duedate: undefined,
      });
      expect(text(opened!.key, world)).toContain("Successor named by OpenAI");
      await applyEvent(
        world.ports(),
        demoWatch(undefined, "2026-11-10T06:00:00Z"),
      );
      expect(world.fillCalls).toBe(1);
      expect(world.notes.map((n) => n.reason)).not.toContain("dates-not-set");
    });

    it("tries again at the next scan when Jira refuses for another reason", async () => {
      const world = new FakeWorld();
      await applyEvent(world.ports(), demoCheck());
      world.refuse("fillDates", 403);
      await applyEvent(world.ports(), demoWatch());
      world.allow("fillDates");
      await applyEvent(
        world.ports(),
        demoWatch(undefined, "2026-11-10T06:00:00Z"),
      );
      expect(world.fillCalls).toBe(2);
      expect(world.migrationIssues()[0]!.duedate).toBe("2027-04-01");
    });
  });

  it("add exactly one comment per run, also when delivered twice", async () => {
    const world = new FakeWorld();
    const event = demoCheck();
    await applyEvent(world.ports(), event);
    await applyEvent(world.ports(), event);
    expect(world.migrationIssues()[0]!.comments).toHaveLength(1);
    await applyEvent(world.ports(), demoCheck({}, "c".repeat(64)));
    expect(world.migrationIssues()[0]!.comments).toHaveLength(2);
  });

  it("link the switch work item with Relates, once, and only in the same space", async () => {
    const world = new FakeWorld();
    const event = demoCheck({ jira_keys: ["SUP-4", "OTHER-9", "SUP-999"] });
    await applyEvent(world.ports(), event);
    await applyEvent(
      world.ports(),
      demoCheck({ jira_keys: ["SUP-4"] }, "c".repeat(64)),
    );
    const [issue] = world.migrationIssues();
    expect([...issue!.links]).toEqual(["SUP-4"]);
  });

  it("skip linking when the site has no Relates link type, and say so", async () => {
    const world = new FakeWorld();
    world.relatesExists = false;
    await applyEvent(world.ports(), demoCheck());
    expect(world.migrationIssues()[0]!.links.size).toBe(0);
    expect(world.notes).toContainEqual({
      reason: "no-relates-link-type",
      detail: undefined,
    });
  });

  it("never link from a sample event", async () => {
    const world = new FakeWorld();
    const event = demoCheck();
    event.sample = true;
    await applyEvent(world.ports(), event);
    expect(world.migrationIssues()[0]!.links.size).toBe(0);
  });

  it("store history keys from the same space only", async () => {
    const world = new FakeWorld();
    await applyEvent(world.ports(), demoCheck());
    expect(world.values.get(keys.jiraKeys(MIGRATION))).toMatchObject({
      switchKeys: ["SUP-4"],
      historyKeys: ["SUP-3", "SUP-2"],
    });
  });

  it("never call an error or unmeasurable run a regression", async () => {
    for (const name of ["setup-failure", "edited-scenario"]) {
      const world = new FakeWorld();
      const event = golden(name);
      if (event.kind !== "check") throw new Error("expected a check event");
      await applyEvent(world.ports(), event);
      const body = JSON.stringify(
        world.migrationIssues()[0]!.comments[0]!.body,
      );
      expect(body.toLowerCase()).not.toContain("regression on");
      expect(
        world.migrations.get(
          keys.migrationId(event.source.repo_key, event.check.from_model),
        )?.state,
      ).toBe(event.check.outcome);
    }
  });
});

describe("redelivery after a crash", () => {
  it("never creates a second work item when the create succeeded but the row wasn't stored", async () => {
    const world = new FakeWorld();
    world.failOnce("createIssue"); // the work item exists in Jira, then the function dies
    await expect(applyEvent(world.ports(), demoWatch())).rejects.toThrow();
    expect(world.markers.has(keys.creating(MIGRATION))).toBe(true);
    await applyEvent(world.ports(), demoWatch());
    expect(world.migrationIssues()).toHaveLength(1);
    expect(world.migrations.get(MIGRATION)?.issueKey).toBe(
      world.migrationIssues()[0]!.key,
    );
    expect(world.markers.has(keys.creating(MIGRATION))).toBe(false);
  });

  it("never posts a second comment when the comment was posted but its id wasn't stored", async () => {
    const world = new FakeWorld();
    await applyEvent(world.ports(), demoWatch());
    world.failOnce("addComment");
    await expect(applyEvent(world.ports(), demoCheck())).rejects.toThrow();
    await applyEvent(world.ports(), demoCheck());
    expect(world.migrationIssues()[0]!.comments).toHaveLength(1);
    expect(world.markers.get(keys.comment("b".repeat(64)))).toEqual({
      commentId: "1000",
    });
  });

  it("finishes the row after a crash at the last write", async () => {
    const world = new FakeWorld();
    world.failOnce("putMigration");
    await expect(applyEvent(world.ports(), demoCheck())).rejects.toThrow();
    await applyEvent(world.ports(), demoCheck());
    expect(world.migrationIssues()).toHaveLength(1);
    expect(world.migrationIssues()[0]!.comments).toHaveLength(1);
    expect(world.migrations.get(MIGRATION)?.state).toBe("regression");
  });

  it("stores the row and notes it when Jira refuses the create, then tries again on the next event", async () => {
    const world = new FakeWorld();
    world.refuse("createIssue", 400);
    await applyEvent(world.ports(), demoWatch());
    expect(world.migrationIssues()).toHaveLength(0);
    expect(world.notes).toContainEqual({
      reason: "create-refused",
      detail: "400",
    });
    expect(world.markers.has(keys.creating(MIGRATION))).toBe(false);
    expect(world.migrations.get(MIGRATION)).toMatchObject({
      state: "watching",
    });
    expect(world.migrations.get(MIGRATION)?.issueKey).toBeUndefined();
    const fixed = new FakeWorld();
    fixed.migrations = world.migrations;
    await applyEvent(fixed.ports(), demoCheck());
    expect(fixed.migrationIssues()).toHaveLength(1);
  });

  it("stores the outcome and notes it when Jira refuses the comment or the link", async () => {
    const world = new FakeWorld();
    await applyEvent(world.ports(), demoWatch());
    world.refuse("addComment", 404);
    world.refuse("link", 403);
    await applyEvent(world.ports(), demoCheck({ jira_keys: ["SUP-4"] }));
    expect(world.migrations.get(MIGRATION)?.state).toBe("regression");
    expect(world.notes).toContainEqual({
      reason: "comment-refused",
      detail: "404",
    });
    expect(world.notes).toContainEqual({
      reason: "link-refused",
      detail: "403",
    });
    expect(world.markers.has(keys.comment("b".repeat(64)))).toBe(false);
  });

  it("opens at most 10 work items per watch, notes the rest, and opens them on the next watch", async () => {
    const world = new FakeWorld();
    const models = Array.from({ length: 15 }, (_, i) => `model-${i + 1}`);
    const event = demoWatch(["gpt-5.4-nano-2026-03-17"]);
    const template = event.watch.models[0]!;
    event.watch.models = models.map((id) => ({ ...template, id }));
    await applyEvent(world.ports(), event);
    expect(world.migrationIssues()).toHaveLength(10);
    expect(world.notes).toContainEqual({
      reason: "work-items-deferred",
      detail: "5:10",
    });
    expect(world.migrations.size).toBe(15);
    const next = demoWatch(["gpt-5.4-nano-2026-03-17"], "2026-11-10T06:00:00Z");
    next.watch.models = models.map((id) => ({ ...template, id }));
    await applyEvent(world.ports(), next);
    expect(world.migrationIssues()).toHaveLength(15);
  });
});

// Defect review, 9 Nov 2026: each case below was a way to get a wrong or missing result in Jira.
describe("security review, 10 Nov 2026", () => {
  it("never lets one repository's event take over another repository's run", async () => {
    const world = new FakeWorld();
    const runKey = "e".repeat(64);
    await applyEvent(world.ports(), demoCheck({}, runKey));
    const before = structuredClone(world.values.get(keys.run(runKey)));
    const owner = world.checkruns.get(keys.checkrun(runKey))!.migrationKey;
    // A signed event from another repository reusing the same run key.
    const forged = demoCheck(
      { repo_key: "bitbucket:modelpin-demo/other-bot" },
      runKey,
    );
    forged.event_id = "forged-event";
    await applyEvent(world.ports(), forged);
    expect(world.values.get(keys.run(runKey))).toEqual(before);
    expect(world.checkruns.get(keys.checkrun(runKey))!.migrationKey).toBe(
      owner,
    );
    expect(world.notes.map((n) => n.reason)).toContain("run-key-conflict");
  });
});

describe("defects found in review", () => {
  it("never resolves anything from a scan with no verdict or no models", async () => {
    const world = new FakeWorld();
    await applyEvent(world.ports(), demoWatch());
    const broken = demoWatch([], "2026-11-10T06:00:00Z");
    broken.watch.exit_code = 4;
    await applyEvent(world.ports(), broken);
    expect(world.migrations.get(MIGRATION)?.state).toBe("watching");
    expect(world.migrationIssues()[0]!.comments).toHaveLength(0);
    expect(world.notes).toContainEqual({
      reason: "watch-inconclusive",
      detail: "4",
    });
  });

  it("never resolves a migration from a scan of another branch", async () => {
    const world = new FakeWorld();
    await applyEvent(world.ports(), demoWatch());
    const onBranch = demoWatch(["gpt-6-sol"], "2026-11-10T06:00:00Z");
    onBranch.source.branch = "SUP-4-switch-model";
    await applyEvent(world.ports(), onBranch);
    expect(world.migrations.get(MIGRATION)?.state).toBe("watching");
    const onMain = demoWatch(["gpt-6-sol"], "2026-11-11T06:00:00Z");
    await applyEvent(world.ports(), onMain);
    expect(world.migrations.get(MIGRATION)?.state).toBe("resolved");
  });

  it("never lets a non-sample scan resolve a sample migration", async () => {
    const world = new FakeWorld();
    const sample = demoWatch();
    sample.sample = true;
    await applyEvent(world.ports(), sample);
    await applyEvent(
      world.ports(),
      demoWatch(["gpt-6-sol"], "2026-11-10T06:00:00Z"),
    );
    expect(
      world.migrations.get(keys.migrationId(REPO, NANO, true))?.state,
    ).toBe("watching");
  });

  it("keeps sample data in its own rows, apart from real data for the same repository and model", async () => {
    const world = new FakeWorld();
    await applyEvent(world.ports(), demoWatch());
    const sample = demoWatch();
    sample.sample = true;
    await applyEvent(world.ports(), sample);
    const real = world.migrations.get(MIGRATION)!;
    const fake = world.migrations.get(keys.migrationId(REPO, NANO, true))!;
    expect(real.sample).toBe(false);
    expect(fake.sample).toBe(true);
    expect(real.issueKey).not.toBe(fake.issueKey);
    const titles = world.migrationIssues().map((i) => i.summary);
    expect(titles).toContain(
      `[Sample] ${titles.find((t) => !t.startsWith("[Sample]"))}`,
    );
    // A sample watch never makes a later real watch look older than the last one seen.
    expect(world.markers.get(keys.watchSeen(REPO))).toMatchObject({
      sentAt: "2026-11-09T06:00:00Z",
    });
  });

  it("ignores a check of a model against itself", async () => {
    const world = new FakeWorld();
    await applyEvent(world.ports(), demoWatch());
    const same = demoCheck();
    same.check.to_model = same.check.from_model;
    await applyEvent(world.ports(), same);
    expect(world.migrations.get(MIGRATION)?.state).toBe("watching");
    expect(world.migrationIssues()).toHaveLength(1);
    expect(world.migrationIssues()[0]!.comments).toHaveLength(0);
    expect(world.notes).toContainEqual({ reason: "same-model-check" });
  });

  it("keeps the newest result when an older run arrives late", async () => {
    const world = new FakeWorld();
    await applyEvent(world.ports(), demoWatch());
    const newer = demoCheck({}, "c".repeat(64));
    newer.sent_at = "2026-11-09T12:00:00Z";
    newer.check.outcome = "clean";
    newer.check.counts = { ...newer.check.counts, regression: 0 };
    await applyEvent(world.ports(), newer);
    await applyEvent(world.ports(), demoCheck());
    const row = world.migrations.get(MIGRATION)!;
    expect(row.state).toBe("clean");
    expect(row.latestRunKey).toBe("c".repeat(64));
    // The late run still gets its comment and its place in the history.
    expect(world.migrationIssues()[0]!.comments).toHaveLength(2);
    expect(world.checkruns.get(keys.checkrun("b".repeat(64)))).toBeDefined();
  });

  it("opens a new work item when the old one was deleted, and posts the result there", async () => {
    const world = new FakeWorld();
    await applyEvent(world.ports(), demoWatch());
    const [old] = world.migrationIssues();
    world.issues.delete(old!.key);
    await applyEvent(world.ports(), demoCheck());
    const [fresh] = world.migrationIssues();
    expect(fresh!.key).not.toBe(old!.key);
    expect(fresh!.comments).toHaveLength(1);
    expect(world.migrations.get(MIGRATION)?.issueKey).toBe(fresh!.key);
    expect(world.notes).toContainEqual({
      reason: "work-item-missing",
      detail: old!.key,
    });
  });

  it("keeps applying the event when Jira refuses to describe the create screen", async () => {
    const world = new FakeWorld();
    world.refuse("settable", 404);
    await applyEvent(world.ports(), demoWatch());
    expect(world.migrationIssues()).toHaveLength(0);
    expect(world.migrations.get(MIGRATION)?.state).toBe("watching");
    expect(world.notes).toContainEqual({
      reason: "create-refused",
      detail: "404",
    });
    expect(world.markers.has(keys.creating(MIGRATION))).toBe(false);
  });

  it("waits for Jira's search rather than creating a second work item", async () => {
    const world = new FakeWorld();
    world.failOnce("putMigration");
    await expect(applyEvent(world.ports(), demoWatch())).rejects.toThrow();
    world.searchLags = true;
    await expect(applyEvent(world.ports(), demoWatch())).rejects.toThrow(
      "create-not-searchable-yet",
    );
    expect(world.migrationIssues()).toHaveLength(1);
    world.searchLags = false;
    await applyEvent(world.ports(), demoWatch());
    expect(world.migrationIssues()).toHaveLength(1);
  });
});
