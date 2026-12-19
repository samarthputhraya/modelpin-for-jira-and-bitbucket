// Release C (QUALITY_REVIEW_4, C-13): the plan is watched. When a release in a space changes (created, moved,
// released, unreleased or deleted), each tracked model in that space is planned again with the grid's own rule
// (grid.ts), and when its plan differs from the one Modelpin last saw, one comment on its work item mentions the owner
// and says the new plan. What Modelpin keeps of a plan is a hash of it, never a release's name or date.

import { describe, expect, it } from "vitest";
import type { Doc } from "../src/domain/adf";
import type { Owner } from "../src/domain/context";
import type { Release } from "../src/domain/deadline";
import type { MigrationRow } from "../src/domain/migration";
import {
  planHash,
  watchPlans,
  type PlanWatchPorts,
} from "../src/domain/planwatch";

const NOV = "2026-11-19";

function row(overrides: Partial<MigrationRow>): MigrationRow {
  return {
    repoKey: "added:KAN",
    currentModel: "gpt-4o",
    state: "watching",
    sample: false,
    updatedAt: 1,
    issueKey: "KAN-10",
    projectKey: "KAN",
    vendorStatus: "deprecated",
    registryKnown: true,
    retiredAt: "2027-01-14",
    ...overrides,
  };
}

const BEFORE: Release[] = [
  { name: "v2.3", releaseDate: "2027-01-10", released: false },
];
const AFTER: Release[] = [
  { name: "v2.3", releaseDate: "2027-01-20", released: false },
];

function world(
  rows: { id: string; row: MigrationRow }[],
  releases: Release[] | null,
  extra: Partial<PlanWatchPorts> = {},
) {
  const comments: { issueKey: string; body: Doc }[] = [];
  const plans = new Map<string, { hash: string; issueKey: string }>();
  const markers = new Map<string, Record<string, unknown>>();
  const claims = new Set<string>();
  const ports: PlanWatchPorts = {
    projectKeyOf: async (id) => (id === "10000" ? "KAN" : null),
    migrations: async () => rows,
    releases: async () => releases,
    owner: async (): Promise<Owner | null> => ({
      accountId: "712020:lead",
      source: "project",
    }),
    getPlan: async (id) => plans.get(id),
    setPlan: async (id, value) => {
      plans.set(id, value);
    },
    getMarker: async (key) => markers.get(key),
    setMarker: async (key, value) => {
      markers.set(key, value);
    },
    deleteMarker: async (key) => {
      markers.delete(key);
    },
    findComment: async () => null,
    addComment: async (issueKey, body) => {
      comments.push({ issueKey, body });
      return String(comments.length);
    },
    note: async () => undefined,
    nowMs: () => Date.parse(`${NOV}T06:00:00Z`),
    claimPlan: async (id) => {
      if (claims.has(id)) return false;
      claims.add(id);
      return true;
    },
    releasePlan: async (id) => {
      claims.delete(id);
    },
    ...extra,
  };
  return { ports, comments, plans, claims };
}

const sentences = (d: Doc) =>
  d.content.map((p) =>
    (p.content ?? [])
      .map((n) =>
        n.type === "mention"
          ? `@${String((n.attrs as { id: string }).id)}`
          : (n as { text?: string }).text,
      )
      .join(""),
  );

const EVENT = {
  projectId: "10000",
  version: { name: "v2.3" },
  kind: "updated" as const,
};

describe("the plan, watched", () => {
  it("a release moved past the date: one comment that mentions the owner and says the new plan", async () => {
    const rows = [{ id: "m:added", row: row({}) }];
    // What the tab or the date check saw before: v2.3 ships before the date.
    const seen = world(rows, BEFORE);
    await watchPlans(seen.ports, null, NOV);
    expect(seen.comments).toEqual([]);
    // v2.3 moved to 20 Jan.
    const moved = world(rows, AFTER, {
      getPlan: seen.ports.getPlan,
      setPlan: seen.ports.setPlan,
    });
    const answer = await watchPlans(moved.ports, EVENT, NOV);
    expect(answer.commented).toEqual(["KAN-10"]);
    expect(sentences(moved.comments[0]!.body)).toEqual([
      "@712020:lead (space lead of KAN): a change to the release v2.3 in KAN changed the plan for gpt-4o, which retires on 14 Jan 2027.",
      "No release in KAN ships before 14 Jan 2027. Add one, or ship the switch without a release.",
      "From Modelpin's release watch, which posts when a change to a release in this space changes a tracked model's plan.",
    ]);
    // The same answer again says nothing.
    const again = await watchPlans(moved.ports, EVENT, NOV);
    expect(again.commented).toEqual([]);
    expect(moved.comments).toHaveLength(1);
  });

  // Audit 21 Nov 2026, D1: the tab's read recorded the new plan, so a reload before the release trigger ran took the
  // change the trigger compares with, and the comment never came. The tab now only records a plan with none yet.
  it("the tab's read only records a plan with none yet, so the release change still gets its comment", async () => {
    const rows = [{ id: "m:added", row: row({}) }];
    const seen = world(rows, BEFORE);
    await watchPlans(seen.ports, null, NOV, { seedOnly: true });
    const before = seen.plans.get("m:added");
    expect(before).toBeDefined();
    let reads = 0;
    // v2.3 moved to 20 Jan; the tab reloads before the trigger runs.
    const tab = world(rows, AFTER, {
      getPlan: seen.ports.getPlan,
      setPlan: seen.ports.setPlan,
      releases: async () => {
        reads += 1;
        return AFTER;
      },
    });
    await watchPlans(tab.ports, null, NOV, { seedOnly: true });
    expect(seen.plans.get("m:added")).toEqual(before);
    expect(reads).toBe(0);
    const moved = world(rows, AFTER, {
      getPlan: seen.ports.getPlan,
      setPlan: seen.ports.setPlan,
    });
    expect((await watchPlans(moved.ports, EVENT, NOV)).commented).toEqual([
      "KAN-10",
    ]);
  });

  // Code review, 21 Nov 2026: a plan that came back to one it had before was never told again.
  it("a plan that moves away and comes back is told each time", async () => {
    const rows = [{ id: "m:added", row: row({}) }];
    const seen = world(rows, BEFORE);
    await watchPlans(seen.ports, null, NOV);
    const shared = { getPlan: seen.ports.getPlan, setPlan: seen.ports.setPlan };
    const markers = new Map<string, Record<string, unknown>>();
    const store = {
      getMarker: async (k: string) => markers.get(k),
      setMarker: async (k: string, v: Record<string, unknown>) => {
        markers.set(k, v);
      },
      deleteMarker: async (k: string) => {
        markers.delete(k);
      },
    };
    const after = world(rows, AFTER, { ...shared, ...store });
    const before = world(rows, BEFORE, { ...shared, ...store });
    expect((await watchPlans(after.ports, EVENT, NOV)).commented).toEqual([
      "KAN-10",
    ]);
    expect((await watchPlans(before.ports, EVENT, NOV)).commented).toEqual([
      "KAN-10",
    ]);
    expect((await watchPlans(after.ports, EVENT, NOV)).commented).toEqual([
      "KAN-10",
    ]);
    expect(after.comments).toHaveLength(2);
    expect(before.comments).toHaveLength(1);
  });

  // Code review, 21 Nov 2026: one model's failed comment stopped the watch for every model after it.
  it("one model's failure leaves the others watched", async () => {
    const rows = [
      { id: "m:a", row: row({ issueKey: "KAN-10" }) },
      { id: "m:b", row: row({ issueKey: "KAN-11", currentModel: "gpt-4.1" }) },
    ];
    const seen = world(rows, BEFORE);
    await watchPlans(seen.ports, null, NOV);
    const moved = world(rows, AFTER, {
      getPlan: seen.ports.getPlan,
      setPlan: seen.ports.setPlan,
      addComment: async (issueKey) => {
        if (issueKey === "KAN-10") throw new Error("Jira 500");
        return "1";
      },
    });
    const answer = await watchPlans(moved.ports, EVENT, NOV);
    expect(answer.commented).toEqual(["KAN-11"]);
    expect(answer.failed).toBe(1);
  });

  // Audit 21 Nov 2026, B4: two release changes at once both saw the old plan and both posted the same comment.
  it("two release changes at once post one comment", async () => {
    const rows = [{ id: "m:added", row: row({}) }];
    const seen = world(rows, BEFORE);
    await watchPlans(seen.ports, null, NOV);
    const moved = world(rows, AFTER, {
      getPlan: seen.ports.getPlan,
      setPlan: seen.ports.setPlan,
    });
    const answers = await Promise.all([
      watchPlans(moved.ports, EVENT, NOV),
      watchPlans(moved.ports, { ...EVENT, kind: "released" as const }, NOV),
    ]);
    expect(answers.flatMap((a) => a.commented)).toEqual(["KAN-10"]);
    expect(moved.comments).toHaveLength(1);
    expect(moved.claims.size).toBe(0);
  });

  it("a change that leaves the plan as it was says nothing, and the first sight of a plan only records it", async () => {
    const rows = [{ id: "m:added", row: row({}) }];
    const first = world(rows, BEFORE);
    expect((await watchPlans(first.ports, EVENT, NOV)).commented).toEqual([]);
    expect(first.plans.get("m:added")).toEqual({
      hash: planHash(
        "Ship the switch in v2.3 on 10 Jan 2027, 4 days before it retires.",
      ),
      issueKey: "KAN-10",
    });
    expect((await watchPlans(first.ports, EVENT, NOV)).commented).toEqual([]);
  });

  it("keeps a hash of the plan, never a release's name or date", async () => {
    const { ports, plans } = world([{ id: "m:added", row: row({}) }], BEFORE);
    await watchPlans(ports, null, NOV);
    const stored = JSON.stringify([...plans.values()]);
    expect(stored).not.toContain("v2.3");
    expect(stored).not.toContain("2027");
    expect(plans.get("m:added")?.hash).toMatch(/^[0-9a-f]{32}$/);
  });

  it("only models in the space whose release changed, with a work item, tracked and dated; the sample says so", async () => {
    const rows = [
      { id: "m:other", row: row({ projectKey: "OPS", issueKey: "OPS-1" }) },
      { id: "m:resolved", row: row({ state: "resolved" }) },
      {
        id: "m:scan",
        row: row({ repoKey: "github:a/b", scan: true, issueKey: "KAN-11" }),
      },
      { id: "m:none", row: row({ issueKey: undefined }) },
      {
        id: "m:sample",
        row: row({
          repoKey: "bitbucket:modelpin-demo/support-bot",
          sample: true,
          issueKey: "KAN-16",
        }),
      },
    ];
    const seen = world(rows, BEFORE);
    await watchPlans(seen.ports, null, NOV);
    expect([...seen.plans.keys()].sort()).toEqual(["m:other", "m:sample"]);
    const moved = world(rows, AFTER, {
      getPlan: seen.ports.getPlan,
      setPlan: seen.ports.setPlan,
    });
    const answer = await watchPlans(moved.ports, EVENT, NOV);
    // OPS's release didn't change; the sample plans against [Sample] releases only, which this isn't.
    expect(answer.commented).toEqual([]);
  });

  // forge-verifier, 19 Nov 2026: a product trigger's function should finish within 25 seconds, so one release change
  // posts at most a few comments; the rest keep their old record and are said at the next change.
  it("one release change posts at most 5 comments", async () => {
    const rows = Array.from({ length: 7 }, (_, n) => ({
      id: `m:${n}`,
      row: row({ currentModel: `m${n}`, issueKey: `KAN-${n + 1}` }),
    }));
    const seen = world(rows, BEFORE);
    await watchPlans(seen.ports, null, NOV);
    const moved = world(rows, AFTER, {
      getPlan: seen.ports.getPlan,
      setPlan: seen.ports.setPlan,
    });
    const answer = await watchPlans(moved.ports, EVENT, NOV);
    expect(answer.commented).toHaveLength(5);
    expect(answer.more).toBe(2);
  });

  it("a release Jira can't read, or a space it can't name, changes nothing and records nothing", async () => {
    const rows = [{ id: "m:added", row: row({}) }];
    const unread = world(rows, null);
    expect((await watchPlans(unread.ports, EVENT, NOV)).commented).toEqual([]);
    expect(unread.plans.size).toBe(0);
    const nowhere = world(rows, AFTER, { projectKeyOf: async () => null });
    expect(
      (await watchPlans(nowhere.ports, { ...EVENT, projectId: "999" }, NOV))
        .commented,
    ).toEqual([]);
    // The logs say which, in counts only (seen on development, 19 Nov: a change recorded nothing, and nothing said why).
    expect(
      await watchPlans(nowhere.ports, { ...EVENT, projectId: "999" }, NOV),
    ).toMatchObject({ space: false, considered: 0 });
    expect(await watchPlans(unread.ports, EVENT, NOV)).toMatchObject({
      space: true,
      considered: 1,
      unread: 1,
      recorded: 0,
    });
  });
});
