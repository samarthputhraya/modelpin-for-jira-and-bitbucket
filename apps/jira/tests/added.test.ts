// Release B, "Add a model your team calls" (QUALITY_REVIEW_4, C-02): a Jira admin types a model ID, and Modelpin looks
// it up in its registry (domain/registry.ts) and tracks it against the space's releases, with no pipeline. A model
// inside its notice window gets a work item as a scan's would; the panel and the Models table say it's tracked by
// date only, and how to test a replacement.

import { describe, expect, it } from "vitest";
import {
  addModel,
  addedRepoKey,
  isAddedRepo,
  openAddedWorkItem,
  stopTracking,
} from "../src/domain/added";
import { contextRows } from "../src/domain/context";
import { baseSummary } from "../src/domain/migration";
import { keys } from "../src/domain/keys";
import { rowStatus, summarySentence } from "../src/domain/panel";
import { loadRetiring, type RetiringPorts } from "../src/domain/retiring";
import { FakeWorld } from "./fakes";

const KAN = {
  projectKey: "KAN",
  projectName: "My Kanban Space",
  issueTypeId: "10003",
  issueTypeName: "Task",
};

function world(target: typeof KAN | null = KAN) {
  const w = new FakeWorld();
  w.now = Date.parse("2026-11-18T12:00:00Z");
  const claims = new Set<string>();
  const ports = {
    ...w.ports(),
    defaultTarget: async () => target,
    claimAdd: async (id: string) => {
      if (claims.has(id)) return false;
      claims.add(id);
      return true;
    },
    releaseAdd: async (id: string) => {
      claims.delete(id);
    },
    workItemGone: async (key: string) => !w.issues.has(key),
  };
  return { w, ports, claims };
}

const plain = (value: unknown) => JSON.stringify(value);

describe("adding a model your team calls", () => {
  it("one inside its notice window: tracked in the default space, with a work item dated as a scan's", async () => {
    const { w, ports } = world();
    const result = await addModel(ports, { model: " GPT-4o " });
    const id = keys.migrationId(addedRepoKey("KAN"), "gpt-4o");
    expect(result).toEqual({
      ok: true,
      status: "added",
      model: "gpt-4o",
      retires: "2027-01-14",
      daysLeft: 57,
      affected: true,
      vendorStatus: "deprecated",
      issueKey: "KAN-10",
      projectName: "My Kanban Space",
      successor: "gpt-6-luna",
    });
    expect(w.migrations.get(id)).toMatchObject({
      repoKey: "added:KAN",
      currentModel: "gpt-4o",
      state: "watching",
      projectKey: "KAN",
      issueKey: "KAN-10",
      retiredAt: "2027-01-14",
      successor: "gpt-6-luna",
      registryKnown: true,
    });
    const [issue] = w.migrationIssues();
    expect(issue).toMatchObject({
      key: "KAN-10",
      projectKey: "KAN",
      summary: "Migrate off gpt-4o before 14 Jan 2027",
      duedate: "2027-01-14",
      labels: ["modelpin", "model-migration"],
    });
    const description = plain(issue!.description);
    expect(description).toContain("A Jira admin added ");
    expect(description).toContain(
      " in Modelpin for Jira as a model your team calls. It retires on 14 Jan 2027.",
    );
    expect(description).toContain("Successor named by OpenAI");
    expect(description).toContain("OpenAI deprecations page");
    expect(description).toContain("Setup, step 3 Pipeline snippets");
    // Nothing found it in code, so the work item names no file and points to no evidence.
    expect(description).not.toContain("Found in");
    expect(description).not.toContain("View evidence");
  });

  it("one with no date in sight: tracked against the space's releases, with no work item", async () => {
    const { w, ports } = world();
    const result = await addModel(ports, { model: "gpt-5.6-sol" });
    expect(result).toMatchObject({
      ok: true,
      status: "added",
      affected: false,
      retires: null,
      issueKey: null,
    });
    expect(w.migrationIssues()).toHaveLength(0);
    expect(
      w.migrations.get(keys.migrationId(addedRepoKey("KAN"), "gpt-5.6-sol")),
    ).toMatchObject({ projectKey: "KAN", state: "watching" });
  });

  it("the same model again: already tracked, never a second work item", async () => {
    const { w, ports } = world();
    await addModel(ports, { model: "gpt-4o" });
    expect(await addModel(ports, { model: "gpt-4o" })).toMatchObject({
      ok: true,
      status: "already",
      issueKey: "KAN-10",
    });
    expect(w.migrationIssues()).toHaveLength(1);
  });

  it("when Jira refuses the work item, the model is still tracked, and adding it again tries again", async () => {
    const { w, ports } = world();
    w.refuse("createIssue", 400);
    expect(await addModel(ports, { model: "gpt-4o" })).toMatchObject({
      ok: true,
      status: "added",
      affected: true,
      issueKey: null,
    });
    expect(w.notes).toContainEqual({ reason: "create-refused", detail: "400" });
    w.allow("createIssue");
    expect(await addModel(ports, { model: "gpt-4o" })).toMatchObject({
      status: "already",
      issueKey: "KAN-10",
    });
  });

  it("a model the registry doesn't list, or no ID at all, is refused and nothing is stored", async () => {
    const { w, ports } = world();
    expect(await addModel(ports, { model: "our-fine-tune-v2" })).toEqual({
      ok: false,
      error: "not-in-registry",
    });
    for (const model of ["", "   ", "x".repeat(101), "gpt 4o", 42, null])
      expect(await addModel(ports, { model })).toEqual({
        ok: false,
        error: "invalid",
      });
    expect(await addModel(ports, undefined)).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(w.migrations.size).toBe(0);
  });

  it("with no space to put it in, says so and stores nothing", async () => {
    const { w, ports } = world(null);
    expect(await addModel(ports, { model: "gpt-4o" })).toEqual({
      ok: false,
      error: "no-space",
    });
    expect(w.migrations.size).toBe(0);
  });

  it("counts days on the viewer's calendar, as the Models table does (seen on one-atlas-qnon, 19 Nov 2026, 00:30 IST: 71 days beside the table's 70)", async () => {
    // 18 Nov 20:00 UTC is already 19 Nov in India.
    const { w, ports } = world();
    w.now = Date.parse("2026-11-18T20:00:00Z");
    const result = await addModel(ports, {
      model: "gpt-4o",
      today: "2026-11-19",
    });
    expect(result).toMatchObject({ ok: true, daysLeft: 56 });
    // Stored times stay the server's clock: only the calendar day follows the viewer.
    const id = keys.migrationId(addedRepoKey("KAN"), "gpt-4o");
    expect(w.migrations.get(id)?.updatedAt).toBe(w.now);
  });

  it("ignores a viewer's date more than a day from the server's, or none at all", async () => {
    const { ports } = world();
    expect(
      await addModel(ports, { model: "gpt-4o", today: "2026-12-25" }),
    ).toMatchObject({ ok: true, daysLeft: 57 });
    const again = world();
    expect(
      await addModel(again.ports, { model: "gpt-4o", today: 42 }),
    ).toMatchObject({ ok: true, daysLeft: 57 });
  });

  // Code review of release B, 19 Nov 2026 (finding 3): the work item's create marker is a read then a write, so two
  // adds at once (a double click, two tabs, two admins) could both create. One holds the model while it's added.
  it("one add at a time per model: a second at the same moment opens nothing and says so", async () => {
    const { w, ports, claims } = world();
    const id = keys.migrationId(addedRepoKey("KAN"), "gpt-4o");
    claims.add(id);
    expect(await addModel(ports, { model: "gpt-4o" })).toEqual({
      ok: false,
      error: "busy",
    });
    expect(w.migrations.size).toBe(0);
    expect(w.migrationIssues()).toHaveLength(0);
    claims.delete(id);
    expect(await addModel(ports, { model: "gpt-4o" })).toMatchObject({
      ok: true,
      issueKey: "KAN-10",
    });
    // Let go once it's done, and after a failure too.
    expect(claims.size).toBe(0);
    const failing = {
      ...ports,
      createIssue: async () => {
        throw new Error("Jira is down");
      },
    };
    await expect(addModel(failing, { model: "gpt-4o-mini" })).rejects.toThrow();
    expect(claims.size).toBe(0);
  });

  // Overnight 19 Nov 2026: an added model couldn't be removed, so the judge guide's "To undo" wasn't true for it.
  it("stop tracking: it leaves the grid and the list, its work item stays in Jira, and adding it again picks it up", async () => {
    const { w, ports } = world();
    await addModel(ports, { model: "gpt-4o" });
    const id = keys.migrationId(addedRepoKey("KAN"), "gpt-4o");
    expect(
      await stopTracking(ports, { model: "gpt-4o", space: "KAN" }),
    ).toEqual({ ok: true, model: "gpt-4o", issueKey: "KAN-10" });
    expect(w.migrations.get(id)).toMatchObject({
      state: "resolved",
      issueKey: "KAN-10",
    });
    // Nothing is deleted in Jira, and nothing is posted there.
    expect(w.migrationIssues()).toHaveLength(1);
    expect(w.migrationIssues()[0]!.comments).toHaveLength(0);
    // Again: nothing more to do, and it says so the same way.
    expect(
      await stopTracking(ports, { model: "gpt-4o", space: "KAN" }),
    ).toEqual({ ok: true, model: "gpt-4o", issueKey: "KAN-10" });
    // Added again: tracked once more, on the same work item, and it says so.
    expect(await addModel(ports, { model: "gpt-4o" })).toMatchObject({
      ok: true,
      status: "resumed",
      issueKey: "KAN-10",
    });
    expect(w.migrations.get(id)?.state).toBe("watching");
    expect(w.migrationIssues()).toHaveLength(1);
  });

  // Review of dd7e251 (High): the stop message says to delete the work item if it isn't needed; adding the model
  // again then kept the deleted key, so the row was tracked but hidden and the message linked to nothing.
  it("added again after its work item was deleted in Jira: a new work item, never the deleted one", async () => {
    const { w, ports } = world();
    await addModel(ports, { model: "gpt-4o" });
    await stopTracking(ports, { model: "gpt-4o", space: "KAN" });
    w.issues.delete("KAN-10");
    expect(await addModel(ports, { model: "gpt-4o" })).toMatchObject({
      ok: true,
      status: "resumed",
      issueKey: "KAN-11",
    });
    const id = keys.migrationId(addedRepoKey("KAN"), "gpt-4o");
    expect(w.migrations.get(id)).toMatchObject({
      state: "watching",
      issueKey: "KAN-11",
      projectKey: "KAN",
    });
    // A work item Jira still has is kept, whatever else it answers.
    const { w: w2, ports: p2 } = world();
    await addModel(p2, { model: "gpt-4o" });
    await addModel(
      { ...p2, workItemGone: async () => false },
      { model: "gpt-4o" },
    );
    expect(w2.migrationIssues()).toHaveLength(1);
  });

  it("stop tracking reaches only a model a Jira admin added, in the space named", async () => {
    const { w, ports, claims } = world();
    await addModel(ports, { model: "gpt-4o" });
    expect(
      await stopTracking(ports, { model: "gpt-4o", space: "OPS" }),
    ).toEqual({ ok: false, error: "not-found" });
    expect(
      await stopTracking(ports, { model: "gpt-4o-mini", space: "KAN" }),
    ).toEqual({ ok: false, error: "not-found" });
    for (const bad of [
      { model: "gpt 4o", space: "KAN" },
      { model: "gpt-4o", space: "kan" },
      { model: "gpt-4o", space: "../KAN" },
      { model: 42, space: "KAN" },
      null,
    ])
      expect(await stopTracking(ports, bad)).toEqual({
        ok: false,
        error: "invalid",
      });
    // A pipeline's row for the same model has its own id, so it can't be reached from here.
    const pipeline = keys.migrationId("github:acme/bot", "gpt-4o");
    w.migrations.set(pipeline, {
      repoKey: "github:acme/bot",
      currentModel: "gpt-4o",
      state: "watching",
      sample: false,
      updatedAt: 1,
    });
    await stopTracking(ports, { model: "gpt-4o", space: "KAN" });
    expect(w.migrations.get(pipeline)?.state).toBe("watching");
    // While an add of the same model runs, it waits its turn.
    const id = keys.migrationId(addedRepoKey("KAN"), "gpt-4o");
    await addModel(ports, { model: "gpt-4o" });
    claims.add(id);
    expect(
      await stopTracking(ports, { model: "gpt-4o", space: "KAN" }),
    ).toEqual({ ok: false, error: "busy" });
    expect(w.migrations.get(id)?.state).toBe("watching");
  });

  // Release C (C-06): added more than 90 days out, a model got no work item, and nothing opened one later.
  it("the daily date check opens an added model's work item once it's inside its 90 days, dated as a scan's", async () => {
    const { w, ports } = world();
    w.now = Date.parse("2026-11-19T12:00:00Z");
    expect(
      await addModel(ports, { model: "gemini-3.1-flash-lite" }),
    ).toMatchObject({ ok: true, affected: false, issueKey: null });
    const id = keys.migrationId(addedRepoKey("KAN"), "gemini-3.1-flash-lite");
    // Still more than 90 days out: unchanged.
    const early = await openAddedWorkItem(
      ports,
      id,
      w.migrations.get(id)!,
      "10003",
    );
    expect(early.issueKey).toBeUndefined();
    expect(w.migrationIssues()).toHaveLength(0);
    // 86 days before 7 May 2027.
    w.now = Date.parse("2027-02-10T12:00:00Z");
    const opened = await openAddedWorkItem(
      ports,
      id,
      w.migrations.get(id)!,
      "10003",
    );
    expect(opened.issueKey).toBe("KAN-10");
    expect(w.migrations.get(id)).toMatchObject({
      issueKey: "KAN-10",
      affected: true,
    });
    expect(w.migrationIssues()[0]).toMatchObject({
      summary: "Migrate off gemini-3.1-flash-lite before 7 May 2027",
      duedate: "2027-05-07",
    });
    // Once open, never a second.
    await openAddedWorkItem(ports, id, w.migrations.get(id)!, "10003");
    expect(w.migrationIssues()).toHaveLength(1);
  });

  it("only an added model's key starts with added:, which no pipeline can send (the contract's repo_key pattern)", () => {
    expect(isAddedRepo(addedRepoKey("KAN"))).toBe(true);
    expect(isAddedRepo("github:acme/added")).toBe(false);
    expect(baseSummary(addedRepoKey("KAN"), "gpt-4o")).toBe(
      "Migrate off gpt-4o",
    );
  });
});

describe("an added model on the work item and in the Models table", () => {
  const row = {
    repoKey: "added:KAN",
    currentModel: "gpt-4o",
    state: "watching" as const,
    sample: false,
    updatedAt: 1,
    issueKey: "KAN-10",
    projectKey: "KAN",
    vendorStatus: "deprecated" as const,
    registryKnown: true,
    retiredAt: "2027-01-14",
    successor: "gpt-6-luna",
    sourceUrl: "https://developers.openai.com/api/docs/deprecations",
  };
  const now = Date.parse("2026-11-18T12:00:00Z");

  it("once a Jira admin stops tracking it, says so and how to track it again", () => {
    const stopped = { ...row, state: "resolved" as const };
    expect(rowStatus(stopped, 0)).toEqual({
      text: "Not tracked",
      appearance: "default",
    });
    expect(summarySentence(stopped, null, now)).toBe(
      "A Jira admin stopped tracking gpt-4o in Modelpin, so Modelpin no longer plans its switch. To track it again, add it again under Add a model your team calls.",
    );
  });

  it("says it's tracked by date only, and how to test a replacement", () => {
    expect(rowStatus(row, 0)).toEqual({
      text: "Registry only",
      appearance: "default",
    });
    expect(summarySentence(row, null, now)).toBe(
      "gpt-4o retires on 14 Jan 2027. A Jira admin added it as a model your team calls, so Modelpin has only the registry's facts for it. To test a replacement, add Modelpin to a pipeline you control (Modelpin, Setup, step 3 Pipeline snippets). That pipeline's results go to a separate work item.",
    );
  });

  it("is listed as added in Modelpin, planned against the space's releases", async () => {
    // Code review of release B, 19 Nov 2026 (finding 8): no component is looked up by the space key's name.
    const asked: (string | null)[] = [];
    const ports: RetiringPorts = {
      migrations: async () => [row],
      visibleIssues: async (k) => new Map(k.map((x) => [x, x])),
      isAdmin: async () => true,
      releases: async () => [
        { name: "v2.3", releaseDate: "2027-01-10", released: false },
      ],
      owner: async (_project, component) => {
        asked.push(component);
        return { accountId: "712020:lead", source: "project" };
      },
      nowMs: () => now,
    };
    const view = await loadRetiring(ports, false, "2026-11-18");
    expect(view.rows[0]).toMatchObject({
      model: "gpt-4o",
      repository: "Added by a Jira admin",
      origin: "added",
      mustShip: "v2.3 on 10 Jan 2027",
      mustShipSource: "From KAN releases",
      owner: { accountId: "712020:lead", source: "Space lead of KAN" },
      workItem: "KAN-10",
      outcome: { text: "Registry only", appearance: "default" },
      // So an admin can stop tracking it from its row.
      addedSpace: "KAN",
    });
    expect(asked).toEqual([null]);
  });

  // No pipeline names branches, commits or files for it, so the box says only who owns it.
  it("in the box: the owner only, never branches or commits", () => {
    const owned = contextRows({
      repoKey: "added:KAN",
      projectKey: "KAN",
      owner: { accountId: "712020:lead", source: "project" },
      stored: null,
      visible: new Map(),
    });
    expect(owned).toEqual([
      { label: "Owner", user: "712020:lead", source: "Space lead of KAN" },
    ]);
    const none = contextRows({
      repoKey: "added:KAN",
      projectKey: "KAN",
      owner: null,
      stored: null,
      visible: new Map(),
    });
    expect(none).toEqual([
      {
        label: "Owner",
        empty:
          "No owner found. A space admin can check the space lead for KAN.",
        source: null,
      },
    ]);
  });
});
