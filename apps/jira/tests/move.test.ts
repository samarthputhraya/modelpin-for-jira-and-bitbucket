import type { CheckEvent } from "@modelpin/contract";
import { describe, expect, it } from "vitest";
import { applyEvent } from "../src/domain/apply";
import type { Release, SwitchItem } from "../src/domain/deadline";
import { keys } from "../src/domain/keys";
import { LIVE_DEMO_REPO } from "../src/domain/live";
import { moveSwitch, type MovePorts } from "../src/domain/move";
import type { RunRecord } from "../src/domain/panel";
import { demoCheck, demoWatch, FakeWorld } from "./fakes";

const REPO = "bitbucket:modelpin-demo/support-bot";
const NANO = "gpt-5.4-nano-2026-03-17";
const MIGRATION = keys.migrationId(REPO, NANO);

// The demo: NANO retires on 1 Apr 2027; SUP-4, the switch the check named, is in v2.4 (20 Apr 2027); v2.3 is on
// 15 Mar 2027.
const RELEASES: Release[] = [
  { id: "10099", name: "v2.2", releaseDate: "2026-10-01", released: true },
  { id: "10100", name: "v2.3", releaseDate: "2027-03-15", released: false },
  { id: "10101", name: "v2.4", releaseDate: "2027-04-20", released: false },
];

async function storedWorld(...checks: CheckEvent[]): Promise<FakeWorld> {
  const world = new FakeWorld();
  await applyEvent(world.ports(), demoWatch());
  for (const check of checks.length > 0 ? checks : [demoCheck()]) {
    world.now += 60_000;
    await applyEvent(world.ports(), check);
  }
  return world;
}

interface Edit {
  issueKey: string;
  remove: string[];
  add: string | null;
}

function ports(
  world: FakeWorld,
  options: {
    fixVersions?: SwitchItem["fixVersions"];
    releases?: Release[] | null;
    canEdit?: boolean;
    answer?: "done" | "forbidden" | "rejected" | "conflict" | "gone" | "failed";
    browsable?: boolean;
    stored?: { switchKeys?: string[]; releaseIds?: string[] } | null;
  } = {},
): MovePorts & { edits: Edit[] } {
  const edits: Edit[] = [];
  let fix = options.fixVersions ?? [
    { id: "10101", name: "v2.4", releaseDate: "2027-04-20" },
  ];
  return {
    edits,
    canBrowse: async () => options.browsable ?? true,
    migrationForIssue: async (key) => {
      for (const [id, row] of world.migrations)
        if (row.issueKey === key) return { id, row };
      return null;
    },
    migrationIdFromProperty: async () => null,
    migrationById: async (id) => world.migrations.get(id) ?? null,
    sameWorkItem: async () => false,
    runRecord: async (runKey) =>
      (world.values.get(keys.run(runKey)) as RunRecord) ?? null,
    storedKeys: async () => options.stored ?? null,
    releases: async () =>
      options.releases === undefined ? RELEASES : options.releases,
    fixVersions: async (key) =>
      key === "SUP-4" ? { key, fixVersions: fix } : null,
    canEdit: async () => options.canEdit ?? true,
    setFixVersions: async (issueKey, remove, add) => {
      const answer = options.answer ?? "done";
      if (answer !== "done") return answer;
      edits.push({ issueKey, remove, add });
      fix = [
        ...fix.filter((v) => !remove.includes(v.id ?? "")),
        ...RELEASES.filter((r) => r.id === add),
      ];
      return "done";
    },
    nowMs: () => world.now,
  };
}

const issueKeyOf = (world: FakeWorld) =>
  world.migrations.get(MIGRATION)!.issueKey!;

describe("Move the switch to the last release before retirement", () => {
  it("moves SUP-4 from v2.4 to v2.3 as the user, and says so once when asked again", async () => {
    const world = await storedWorld();
    const p = ports(world);
    const first = await moveSwitch(p, issueKeyOf(world), {
      issueKey: "SUP-4",
      to: "v2.3",
    });
    expect(first).toEqual({
      ok: true,
      issueKey: "SUP-4",
      to: "v2.3",
      already: false,
    });
    expect(p.edits).toEqual([
      { issueKey: "SUP-4", remove: ["10101"], add: "10100" },
    ]);
    // A retry after a lost reply changes nothing.
    const again = await moveSwitch(p, issueKeyOf(world), {
      issueKey: "SUP-4",
      to: "v2.3",
    });
    expect(again).toMatchObject({ ok: true, already: true });
    expect(p.edits).toHaveLength(1);
  });

  it("removes only late fix versions and keeps any other", async () => {
    const world = await storedWorld();
    const p = ports(world, {
      fixVersions: [
        { id: "10100", name: "v2.3", releaseDate: "2027-03-15" },
        { id: "10101", name: "v2.4", releaseDate: "2027-04-20" },
        { id: "10200", name: "Backlog", releaseDate: null },
      ],
    });
    await moveSwitch(p, issueKeyOf(world), { issueKey: "SUP-4", to: "v2.3" });
    expect(p.edits).toEqual([
      { issueKey: "SUP-4", remove: ["10101"], add: null },
    ]);
  });

  it("moves only a switch work item the latest check named", async () => {
    const world = await storedWorld();
    const p = ports(world);
    const result = await moveSwitch(p, issueKeyOf(world), {
      issueKey: "SUP-5",
      to: "v2.3",
    });
    expect(result).toEqual({ ok: false, error: "not-switch" });
    expect(p.edits).toEqual([]);
  });

  it("still moves the switch on a migration whose model is gone, since merged isn't shipped", async () => {
    const world = await storedWorld();
    const row = world.migrations.get(MIGRATION)!;
    world.migrations.set(MIGRATION, { ...row, state: "resolved" });
    const p = ports(world);
    expect(
      await moveSwitch(p, issueKeyOf(world), { issueKey: "SUP-4", to: "v2.3" }),
    ).toEqual({ ok: true, issueKey: "SUP-4", to: "v2.3", already: false });
    expect(p.edits).toEqual([
      { issueKey: "SUP-4", remove: ["10101"], add: "10100" },
    ]);
  });

  it("takes switch work only from a record of this migration's own repository and model", async () => {
    const world = await storedWorld();
    const runKey = world.migrations.get(MIGRATION)!.latestRunKey!;
    const record = world.values.get(keys.run(runKey)) as RunRecord;
    world.values.set(keys.run(runKey), {
      ...record,
      source: { ...record.source, repo_key: "bitbucket:someone/else" },
    });
    const p = ports(world);
    expect(
      await moveSwitch(p, issueKeyOf(world), { issueKey: "SUP-4", to: "v2.3" }),
    ).toEqual({ ok: false, error: "not-switch" });
    expect(p.edits).toEqual([]);
  });

  // Audit 16 Nov 2026 (D3-7): a key in the live demo's commit (the shared demo repository's, never this site's) could
  // name this site's work item as switch work; the stored keys already left it out, the deadline and Move didn't.
  it("takes no switch work from the live demo's run, whose keys belong to the demo repository", async () => {
    const world = await storedWorld();
    const row = world.migrations.get(MIGRATION)!;
    world.migrations.set(MIGRATION, { ...row, repoKey: LIVE_DEMO_REPO });
    const record = world.values.get(keys.run(row.latestRunKey!)) as RunRecord;
    world.values.set(keys.run(row.latestRunKey!), {
      ...record,
      source: { ...record.source, repo_key: LIVE_DEMO_REPO },
    });
    const p = ports(world);
    expect(
      await moveSwitch(p, issueKeyOf(world), { issueKey: "SUP-4", to: "v2.3" }),
    ).toEqual({ ok: false, error: "not-switch" });
    expect(p.edits).toEqual([]);
  });

  it("refuses when the release confirmed is no longer the last one before retirement", async () => {
    const world = await storedWorld();
    const later = [
      ...RELEASES,
      {
        id: "10102",
        name: "v2.3.1",
        releaseDate: "2027-03-25",
        released: false,
      },
    ];
    const p = ports(world, { releases: later });
    expect(
      await moveSwitch(p, issueKeyOf(world), { issueKey: "SUP-4", to: "v2.3" }),
    ).toEqual({ ok: false, error: "changed" });
    expect(p.edits).toEqual([]);
  });

  it("checks Edit issues first and changes nothing without it", async () => {
    const world = await storedWorld();
    const p = ports(world, { canEdit: false });
    expect(
      await moveSwitch(p, issueKeyOf(world), { issueKey: "SUP-4", to: "v2.3" }),
    ).toEqual({ ok: false, error: "cannot-edit" });
    expect(p.edits).toEqual([]);
  });

  it("maps Jira's answers: 403 can't edit, 400 rejected, 404 no access, 409 conflict", async () => {
    const world = await storedWorld();
    for (const [answer, error] of [
      ["forbidden", "cannot-edit"],
      ["rejected", "rejected"],
      ["gone", "no-access"],
      ["conflict", "conflict"],
      ["failed", "failed"],
    ] as const) {
      const result = await moveSwitch(
        ports(world, { answer }),
        issueKeyOf(world),
        { issueKey: "SUP-4", to: "v2.3" },
      );
      expect(result).toEqual({ ok: false, error });
    }
  });

  it("says when there's nothing late, no release to move to, or bad input", async () => {
    const world = await storedWorld();
    const key = issueKeyOf(world);
    expect(
      await moveSwitch(
        ports(world, {
          fixVersions: [{ id: "10200", name: "Backlog", releaseDate: null }],
        }),
        key,
        { issueKey: "SUP-4", to: "v2.3" },
      ),
    ).toEqual({ ok: false, error: "not-late" });
    expect(
      await moveSwitch(ports(world, { releases: [RELEASES[2]!] }), key, {
        issueKey: "SUP-4",
        to: "v2.3",
      }),
    ).toEqual({ ok: false, error: "no-release" });
    expect(
      await moveSwitch(ports(world, { releases: null }), key, {
        issueKey: "SUP-4",
        to: "v2.3",
      }),
    ).toEqual({ ok: false, error: "no-release" });
    for (const input of [
      { issueKey: "sup-4", to: "v2.3" },
      { issueKey: "SUP-4" },
      { issueKey: "SUP-4", to: "" },
      null,
    ])
      expect(await moveSwitch(ports(world), key, input)).toEqual({
        ok: false,
        error: "invalid",
      });
  });

  it("tells someone who can't browse the migration nothing", async () => {
    const world = await storedWorld();
    const p = ports(world, { browsable: false });
    const result = await moveSwitch(p, issueKeyOf(world), {
      issueKey: "SUP-4",
      to: "v2.3",
    });
    expect(result.ok).toBe(false);
    expect(p.edits).toEqual([]);
  });

  it("never moves real switch work into a release the sample created", async () => {
    const world = await storedWorld();
    const p = ports(world, {
      releases: [
        ...RELEASES,
        {
          id: "20100",
          name: "[Sample] v2.3",
          releaseDate: "2027-03-20",
          released: false,
          sample: true,
        },
      ],
    });
    expect(
      await moveSwitch(p, issueKeyOf(world), { issueKey: "SUP-4", to: "v2.3" }),
    ).toMatchObject({ ok: true, to: "v2.3" });
    expect(p.edits).toEqual([
      { issueKey: "SUP-4", remove: ["10101"], add: "10100" },
    ]);
  });

  it("never moves a sample with the example plan: there is no release in the space to move to", async () => {
    const world = await storedWorld();
    const row = world.migrations.get(MIGRATION)!;
    world.migrations.set(MIGRATION, { ...row, sample: true });
    const p = ports(world, { stored: { switchKeys: ["SUP-4"] } });
    expect(
      await moveSwitch(p, issueKeyOf(world), { issueKey: "SUP-4", to: "v2.3" }),
    ).toEqual({ ok: false, error: "sample" });
    expect(p.edits).toEqual([]);
  });

  it("moves a sample's switch only between the releases its load created, named by their ids", async () => {
    const world = await storedWorld();
    const row = world.migrations.get(MIGRATION)!;
    world.migrations.set(MIGRATION, { ...row, sample: true });
    // The space has its own v2.3 (10100) too: the sample's move never lands there.
    const releases: Release[] = [
      ...RELEASES,
      {
        id: "20100",
        name: "[Sample] v2.3",
        releaseDate: "2027-03-10",
        released: false,
      },
      {
        id: "20101",
        name: "[Sample] v2.4",
        releaseDate: "2027-04-20",
        released: false,
      },
    ];
    const p = ports(world, {
      releases,
      fixVersions: [
        { id: "20101", name: "[Sample] v2.4", releaseDate: "2027-04-20" },
      ],
      stored: { switchKeys: ["SUP-4"], releaseIds: ["20100", "20101"] },
    });
    // The space's own last release before the date is v2.3 (15 Mar); the sample's is [Sample] v2.3.
    expect(
      await moveSwitch(p, issueKeyOf(world), { issueKey: "SUP-4", to: "v2.3" }),
    ).toEqual({ ok: false, error: "changed" });
    expect(
      await moveSwitch(p, issueKeyOf(world), {
        issueKey: "SUP-4",
        to: "[Sample] v2.3",
      }),
    ).toEqual({
      ok: true,
      issueKey: "SUP-4",
      to: "[Sample] v2.3",
      already: false,
    });
    expect(p.edits).toEqual([
      { issueKey: "SUP-4", remove: ["20101"], add: "20100" },
    ]);
    // Only the work item the sample's load created is its switch work.
    const other = ports(world, {
      releases,
      stored: { switchKeys: ["SUP-9"], releaseIds: ["20100", "20101"] },
    });
    expect(
      await moveSwitch(other, issueKeyOf(world), {
        issueKey: "SUP-4",
        to: "[Sample] v2.3",
      }),
    ).toEqual({ ok: false, error: "not-switch" });
  });
});
