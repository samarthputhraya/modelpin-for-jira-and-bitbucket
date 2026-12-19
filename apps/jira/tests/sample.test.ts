import type { CheckEvent, WatchEvent } from "@modelpin/contract";
import { describe, expect, it } from "vitest";
import { applyEvent, SAMPLE_NOTE, type Target } from "../src/domain/apply";
import { keys } from "../src/domain/keys";
import { loadPanel, type PanelView, type RunRecord } from "../src/domain/panel";
import {
  chooseSampleTarget,
  LOAD_STEPS,
  loadSampleStep,
  PLAN_RETRY_MS,
  releaseDeleted,
  releaseHeld,
  removeSampleStep,
  SAMPLE_RELEASE_DESCRIPTION,
  SAMPLE_RELEASE_PLAN,
  SAMPLE_SWITCH_SUMMARY,
  sampleRunKey,
  sampleStatus,
  type SamplePorts,
  type SampleState,
} from "../src/domain/sample";
import type { Release } from "../src/domain/deadline";
import watchJson from "../src/sample/watch/event.json";
import checkJson from "../src/sample/check-gpt-6-sol/event.json";
import recheckJson from "../src/sample/check-gpt-6-sol-after-fix/event.json";
import { FakeWorld } from "./fakes";

const WATCH = watchJson as unknown as WatchEvent;
const CHECK = checkJson as unknown as CheckEvent;
const RECHECK = recheckJson as unknown as CheckEvent;
const REPO = WATCH.source.repo_key;
const MODEL = "gpt-5.1-2025-11-13";
const SAMPLE_ID = keys.migrationId(REPO, MODEL, true);
const REAL_ID = keys.migrationId(REPO, MODEL);
const SPACE: Target = { projectKey: "SUP", issueTypeId: "10002" };

/** The space's versions in the fake: id to release, with its description and the work items planned in it. */
interface FakeVersion {
  id: string;
  name: string;
  releaseDate: string;
  description: string;
  fixedIn: Set<string>;
}

/** Versions live on the world object, so a second set of ports (a later request) sees the same space. */
function versionsOf(world: FakeWorld): Map<string, FakeVersion> {
  const w = world as FakeWorld & { versions?: Map<string, FakeVersion> };
  w.versions ??= new Map();
  return w.versions;
}

/** The space's Releases feature (jsw.agility.releases), on unless a test turns it off. */
function releasesFeatureOf(world: FakeWorld): { on: boolean } {
  const w = world as FakeWorld & { releasesFeature?: { on: boolean } };
  w.releasesFeature ??= { on: true };
  return w.releasesFeature;
}

function ports(
  world: FakeWorld,
  options: {
    /** Jira won't change the space's Releases feature. */
    refuseFeature?: boolean;
    /**
     * Jira reads a release it made a moment ago as missing, once: seen 18 Nov 2026 on production, where the load's
     * clean-up dropped [Sample] v2.4 from its record and the release stayed in the space.
     */
    goneOnFirstRead?: boolean;
    /** The first plan after Releases is turned on is refused, as if Jira hadn't added the Fix versions field yet. */
    fieldLag?: boolean;
    canCreate?: boolean;
    refuseDelete?: string[];
    busy?: boolean;
    /** Jira refuses to create releases in the space (for example, releases turned off). */
    refuseReleases?: boolean;
    /** Jira refuses to set the switch work item's fix version. */
    refusePlan?: boolean;
    /** Releases Jira won't delete. */
    refuseDeleteRelease?: string[];
    /**
     * Release reads during which a work item deleted by these ports still counts in its release: Jira counts a
     * release's work items from its search index, which lags a deletion (seen 15 Nov 2026 on a fresh production
     * install, where Remove sample data after Move kept [Sample] v2.3).
     */
    indexLagReads?: number;
  } = {},
): SamplePorts & {
  deleted: string[];
  releasesDeleted: string[];
  pauses: number[];
} {
  const deleted: string[] = [];
  const releasesDeleted: string[] = [];
  const pauses: number[] = [];
  const versions = versionsOf(world);
  let next = 90;
  let held = options.busy ?? false;
  let lag = options.indexLagReads ?? 0;
  const feature = releasesFeatureOf(world);
  const readOnce = new Set<string>();
  let fieldLag = options.fieldLag ?? false;
  return {
    deleted,
    releasesDeleted,
    pauses,
    pause: async (ms) => {
      pauses.push(ms);
    },
    projectId: async () => "10235",
    releasesFeature: async () => (feature.on ? "on" : "off"),
    setReleasesFeature: async (_projectKey, on) => {
      if (options.refuseFeature) return "refused";
      feature.on = on;
      return "done";
    },
    releaseCount: async () => versionsOf(world).size,
    createRelease: async (_projectId, release) => {
      if (options.refuseReleases) return "refused";
      if ([...versions.values()].some((v) => v.name === release.name))
        return "taken";
      const id = String(20100 + versions.size);
      versions.set(id, { id, ...release, fixedIn: new Set() });
      return { id };
    },
    findRelease: async (_projectKey, name) => {
      const found = [...versions.values()].find((v) => v.name === name);
      return found ? { id: found.id, description: found.description } : null;
    },
    planSwitch: async (issueKey, versionId) => {
      // With Releases off, a team-managed space's work items have no Fix versions field to set.
      if (options.refusePlan || !feature.on) return "refused";
      if (fieldLag) {
        fieldLag = false;
        return "refused";
      }
      versions.get(versionId)?.fixedIn.add(issueKey);
      return "done";
    },
    deleteRelease: async (release) => {
      const found = versions.get(release.id);
      if (!found) return "gone";
      if (options.goneOnFirstRead && !readOnce.has(release.id)) {
        readOnce.add(release.id);
        return "gone";
      }
      if (
        options.refuseDeleteRelease?.includes(release.id) ||
        found.name !== release.name ||
        found.description !== SAMPLE_RELEASE_DESCRIPTION
      )
        return "refused";
      const stale = lag > 0;
      if (stale) lag -= 1;
      if (
        [...found.fixedIn].some(
          (key) => world.issues.has(key) || (stale && deleted.includes(key)),
        )
      )
        return "in-use";
      versions.delete(release.id);
      releasesDeleted.push(release.name);
      return "deleted";
    },
    claim: async () => {
      if (held) return false;
      held = true;
      return true;
    },
    release: async () => {
      held = false;
    },
    events: () => ({
      watch: structuredClone(WATCH),
      check: structuredClone(CHECK),
      recheck: structuredClone(RECHECK),
    }),
    applyPorts: (target) => ({ ...world.ports(), target: async () => target }),
    readState: async () =>
      (world.values.get(keys.sampleLoaded) as SampleState) ?? null,
    writeState: async (state) => {
      world.values.set(keys.sampleLoaded, state);
    },
    deleteState: async () => {
      world.values.delete(keys.sampleLoaded);
    },
    canCreateIn: async () => options.canCreate ?? true,
    createSampleIssue: async (target, summary, description) => {
      const key = `${target.projectKey}-${next++}`;
      world.issues.set(key, {
        key,
        projectKey: target.projectKey,
        summary,
        description,
        migrationId: "",
        createdAt: world.now,
        links: new Set(),
        comments: [],
      });
      return key;
    },
    deleteIssue: async (key) => {
      if (options.refuseDelete?.includes(key)) return "refused";
      deleted.push(key);
      return world.issues.delete(key) ? "deleted" : "gone";
    },
    getMigration: async (id) => world.migrations.get(id),
    sampleMigrations: async (repoKey) =>
      [...world.migrations.entries()]
        .filter(([, row]) => row.repoKey === repoKey && row.sample)
        .map(([id, row]) => ({ id, row })),
    checkruns: async (id) =>
      [...world.checkruns.values()].filter((r) => r.migrationKey === id),
    putValue: async (key, value) => {
      world.values.set(key, value);
    },
    deleteValue: async (key) => {
      world.values.delete(key);
      world.markers.delete(key);
    },
    deleteMigration: async (id) => {
      world.migrations.delete(id);
    },
    deleteCheckrun: async (key) => {
      world.checkruns.delete(key);
    },
    nowMs: () => world.now,
  };
}

async function loadAll(p: SamplePorts) {
  let result = await loadSampleStep(p, 1, SPACE);
  for (let step = 2; step <= LOAD_STEPS; step += 1)
    result = await loadSampleStep(p, step, null);
  return result;
}

/** A real watch of the same repository and model, as SAM's own site has. */
function realWatch(): WatchEvent {
  return { ...structuredClone(WATCH), sample: false, event_id: "real-watch" };
}

describe("sample data: loading", () => {
  it("opens a [Sample] migration work item with the recorded verdict and an example switch work item", async () => {
    const world = new FakeWorld();
    const p = ports(world);
    const result = await loadAll(p);
    const row = world.migrations.get(SAMPLE_ID)!;
    expect(result).toEqual({
      ok: true,
      done: 5,
      total: 5,
      issueKey: row.issueKey,
      plan: "space",
    });
    expect(row.sample).toBe(true);
    // The check after the prompt fix is the newer one: 1 confirmed regression (policy_question).
    expect(row.state).toBe("regression");
    expect(row.latestRegressions).toBe(1);
    const item = world.issues.get(row.issueKey!)!;
    expect(item.summary).toBe(
      "[Sample] Migrate support-bot off gpt-5.1-2025-11-13 before 1 Apr 2027",
    );
    expect(JSON.stringify(item.description.content[0])).toContain(SAMPLE_NOTE);
    expect(item.comments).toHaveLength(2);
    const switchItem = [...world.issues.values()].find(
      (i) => i.summary === SAMPLE_SWITCH_SUMMARY,
    )!;
    // Two [Sample] releases in the space, the switch planned in the later one, and their ids stored for the panel.
    const versions = [...versionsOf(world).values()];
    expect(versions.map((v) => [v.name, v.releaseDate, v.description])).toEqual(
      SAMPLE_RELEASE_PLAN.map((r) => [
        r.name,
        r.releaseDate,
        SAMPLE_RELEASE_DESCRIPTION,
      ]),
    );
    expect([...versions[1].fixedIn]).toEqual([switchItem.key]);
    expect(world.values.get(keys.jiraKeys(SAMPLE_ID))).toEqual({
      switchKeys: [switchItem.key],
      historyKeys: [],
      branch: null,
      commit: RECHECK.source.commit,
      codeRefs: [],
      sample: true,
      releaseIds: versions.map((v) => v.id),
    });
    expect(await sampleStatus(p)).toEqual({
      loaded: true,
      partial: false,
      issueKey: row.issueKey,
      plan: "space",
    });
  });

  it("keeps the sample's runs apart from the recorded runs they came from, the newer one shown", async () => {
    const world = new FakeWorld();
    await loadAll(ports(world));
    for (const original of [CHECK.check.run_key, RECHECK.check.run_key]) {
      expect(world.values.has(keys.run(original))).toBe(false);
      expect(world.values.has(keys.run(sampleRunKey(original)))).toBe(true);
    }
    expect(world.migrations.get(SAMPLE_ID)!.latestRunKey).toBe(
      sampleRunKey(RECHECK.check.run_key),
    );
  });

  it("drops the demo site's work item keys a recorded run carries, and keeps naming its own switch", async () => {
    // The 11 Nov run was recorded on a branch that names SUP-4 and commits that name SUP-2 and SUP-3.
    expect(RECHECK.source.jira_keys).toContain("SUP-4");
    const world = new FakeWorld();
    await loadAll(ports(world));
    const record = world.values.get(
      keys.run(sampleRunKey(RECHECK.check.run_key)),
    ) as { source: CheckEvent["source"] };
    expect(record.source).toMatchObject({
      jira_keys: [],
      history_keys: [],
      code_refs: [],
      branch: null,
    });
    const switchKey = [...world.issues.values()].find(
      (i) => i.summary === SAMPLE_SWITCH_SUMMARY,
    )!.key;
    expect(world.values.get(keys.jiraKeys(SAMPLE_ID))).toEqual({
      switchKeys: [switchKey],
      historyKeys: [],
      branch: null,
      commit: RECHECK.source.commit,
      codeRefs: [],
      sample: true,
      releaseIds: [...versionsOf(world).keys()],
    });
  });

  it("shows a sample loaded before the second check as incomplete, so it's removed and loaded again", async () => {
    const world = new FakeWorld();
    const p = ports(world);
    for (let step = 1; step <= 3; step += 1)
      await loadSampleStep(p, step, step === 1 ? SPACE : null);
    expect(await sampleStatus(p)).toMatchObject({
      loaded: false,
      partial: true,
    });
  });

  it("never touches a real migration of the same repository and model", async () => {
    const world = new FakeWorld();
    await applyEvent(world.ports(), realWatch());
    const before = structuredClone(world.migrations.get(REAL_ID));
    const realKey = before!.issueKey!;
    await loadAll(ports(world));
    expect(world.migrations.get(REAL_ID)).toEqual(before);
    expect(world.issues.get(realKey)!.comments).toHaveLength(0);
    expect(world.migrations.get(SAMPLE_ID)!.issueKey).not.toBe(realKey);
  });

  it("repeats nothing when a step is called again, and refuses steps out of order", async () => {
    const world = new FakeWorld();
    const p = ports(world);
    expect(await loadSampleStep(p, 2, null)).toEqual({
      ok: false,
      error: "not-loaded",
    });
    await loadSampleStep(p, 1, SPACE);
    expect(await loadSampleStep(p, 3, null)).toEqual({
      ok: false,
      error: "invalid",
    });
    await loadSampleStep(p, 2, null);
    await loadSampleStep(p, 2, null);
    expect(await loadSampleStep(p, 4, null)).toEqual({
      ok: false,
      error: "invalid",
    });
    await loadSampleStep(p, 3, null);
    await loadSampleStep(p, 4, null);
    await loadSampleStep(p, 4, null);
    await loadSampleStep(p, 5, null);
    await loadSampleStep(p, 5, null);
    expect(versionsOf(world).size).toBe(SAMPLE_RELEASE_PLAN.length);
    const row = world.migrations.get(SAMPLE_ID)!;
    expect(world.issues.get(row.issueKey!)!.comments).toHaveLength(2);
    expect(
      [...world.issues.values()].filter((i) =>
        i.summary.startsWith("[Sample]"),
      ),
    ).toHaveLength(2);
    expect(await loadSampleStep(p, 1, SPACE)).toEqual({
      ok: false,
      error: "already-loaded",
    });
  });

  it("checks the space first and loads nothing where the admin can't create work items", async () => {
    const world = new FakeWorld();
    const p = ports(world, { canCreate: false });
    expect(await loadSampleStep(p, 1, SPACE)).toEqual({
      ok: false,
      error: "no-space",
    });
    expect(
      await loadSampleStep(p, 1, { projectKey: "sup", issueTypeId: "x" }),
    ).toEqual({ ok: false, error: "invalid" });
    expect(world.issues.size).toBe(4);
  });

  it("says so, and leaves nothing behind, when Jira refuses the app's create in that space", async () => {
    const world = new FakeWorld();
    world.refuse("createIssue", 400);
    const p = ports(world);
    expect(await loadSampleStep(p, 1, SPACE)).toEqual({
      ok: false,
      error: "not-created",
    });
    // Nothing stored, so the next load can use another space instead of resuming in this one.
    expect(world.migrations.has(SAMPLE_ID)).toBe(false);
    expect(await sampleStatus(p)).toEqual({
      loaded: false,
      partial: false,
      issueKey: null,
      plan: null,
    });
  });

  it("runs one step at a time: a second load or removal while one runs changes nothing", async () => {
    const world = new FakeWorld();
    const busy = ports(world, { busy: true });
    expect(await loadSampleStep(busy, 1, SPACE)).toEqual({
      ok: false,
      error: "in-progress",
    });
    expect(await removeSampleStep(busy, 1)).toEqual({
      ok: false,
      error: "in-progress",
    });
    expect(world.migrations.has(SAMPLE_ID)).toBe(false);
    // The claim is released after each step, so a normal load still runs to the end.
    expect(await loadAll(ports(world))).toMatchObject({ ok: true, done: 5 });
  });

  it("shows a sample loaded under 2.x (4 steps, no releases) as incomplete, so it's removed and loaded again", async () => {
    const world = new FakeWorld();
    const p = ports(world);
    for (let step = 1; step <= 4; step += 1)
      await loadSampleStep(p, step, step === 1 ? SPACE : null);
    expect(await sampleStatus(p)).toMatchObject({
      loaded: false,
      partial: true,
    });
  });

  it("keeps the example plan, and says so, when Jira won't create the releases", async () => {
    const world = new FakeWorld();
    const result = await loadAll(ports(world, { refuseReleases: true }));
    expect(result).toMatchObject({ ok: true, done: 5, plan: "example" });
    expect(versionsOf(world).size).toBe(0);
    const stored = world.values.get(keys.jiraKeys(SAMPLE_ID)) as {
      releaseIds?: string[];
    };
    expect(stored.releaseIds).toBeUndefined();
  });

  it("takes back the releases it made when Jira won't plan the switch in one, so no Move is offered that can't work", async () => {
    const world = new FakeWorld();
    const p = ports(world, { refusePlan: true });
    expect(await loadAll(p)).toMatchObject({ ok: true, plan: "example" });
    expect(versionsOf(world).size).toBe(0);
    expect(p.releasesDeleted).toEqual(SAMPLE_RELEASE_PLAN.map((r) => r.name));
    const state = world.values.get(keys.sampleLoaded) as SampleState;
    expect(state.releases).toEqual([]);
  });

  // Seen 18 Nov 2026 on production: a Kanban space with Releases off had no Fix versions field, so the switch couldn't
  // be planned and Move wasn't offered.
  it("turns on Releases in a space that has them off, plans the switch there, and records that it did", async () => {
    const world = new FakeWorld();
    releasesFeatureOf(world).on = false;
    expect(await loadAll(ports(world))).toMatchObject({ plan: "space" });
    expect(releasesFeatureOf(world).on).toBe(true);
    expect(versionsOf(world).size).toBe(SAMPLE_RELEASE_PLAN.length);
    const state = world.values.get(keys.sampleLoaded) as SampleState;
    expect(state.releasesTurnedOn).toBe(true);
  });

  it("plans the switch again once, after a wait, when Jira hasn't added the field yet", async () => {
    const world = new FakeWorld();
    releasesFeatureOf(world).on = false;
    const p = ports(world, { fieldLag: true });
    expect(await loadAll(p)).toMatchObject({ plan: "space" });
    expect(p.pauses).toEqual([PLAN_RETRY_MS]);
  });

  it("makes no release, and keeps the example plan, when Jira won't turn Releases on", async () => {
    const world = new FakeWorld();
    releasesFeatureOf(world).on = false;
    const p = ports(world, { refuseFeature: true });
    expect(await loadAll(p)).toMatchObject({ plan: "example" });
    expect(versionsOf(world).size).toBe(0);
    expect(p.releasesDeleted).toEqual([]);
    expect(releasesFeatureOf(world).on).toBe(false);
    const state = world.values.get(keys.sampleLoaded) as SampleState;
    expect(state.releasesTurnedOn).toBeUndefined();
  });

  it("leaves Releases alone in a space that has them on", async () => {
    const world = new FakeWorld();
    await loadAll(ports(world, { refuseFeature: true }));
    const state = world.values.get(keys.sampleLoaded) as SampleState;
    expect(state).toMatchObject({ plan: "space" });
    expect(state.releasesTurnedOn).toBeUndefined();
  });

  it("keeps a release Jira reads as missing just after making it in its record, so removal still deletes it", async () => {
    const world = new FakeWorld();
    const p = ports(world, { refusePlan: true, goneOnFirstRead: true });
    expect(await loadAll(p)).toMatchObject({ plan: "example" });
    const state = world.values.get(keys.sampleLoaded) as SampleState;
    expect(state.releases?.map((r) => r.name)).toEqual(
      SAMPLE_RELEASE_PLAN.map((r) => r.name),
    );
    expect(await removeSampleStep(ports(world), 1)).toMatchObject({
      keptReleases: [],
    });
    expect(versionsOf(world).size).toBe(0);
  });

  it("takes over a release of the same name only when it says it's the sample's", async () => {
    // An interrupted load left its first release behind: it carries on with it instead of failing.
    const resumed = new FakeWorld();
    versionsOf(resumed).set("20999", {
      id: "20999",
      ...SAMPLE_RELEASE_PLAN[0],
      description: SAMPLE_RELEASE_DESCRIPTION,
      fixedIn: new Set(),
    });
    expect(await loadAll(ports(resumed))).toMatchObject({ plan: "space" });
    expect(
      (resumed.values.get(keys.jiraKeys(SAMPLE_ID)) as { releaseIds: string[] })
        .releaseIds[0],
    ).toBe("20999");
    // The space's own release of that name is never used.
    const owned = new FakeWorld();
    versionsOf(owned).set("30000", {
      id: "30000",
      ...SAMPLE_RELEASE_PLAN[0],
      description: "Our real release",
      fixedIn: new Set(),
    });
    expect(await loadAll(ports(owned))).toMatchObject({ plan: "example" });
    expect([...versionsOf(owned).keys()]).toEqual(["30000"]);
  });
});

describe("sample data: removing", () => {
  it("deletes the two [Sample] work items, then every stored sample row, and leaves real data alone", async () => {
    const world = new FakeWorld();
    await applyEvent(world.ports(), realWatch());
    const real = structuredClone(world.migrations.get(REAL_ID));
    const p = ports(world);
    await loadAll(p);
    expect(await removeSampleStep(p, 1)).toEqual({
      ok: true,
      done: 1,
      total: 2,
      issueKey: null,
      kept: [],
      keptReleases: [],
    });
    expect(p.deleted).toHaveLength(2);
    // The releases go after the work items, once nothing is planned in them.
    expect(p.releasesDeleted).toEqual(SAMPLE_RELEASE_PLAN.map((r) => r.name));
    expect(versionsOf(world).size).toBe(0);
    expect(p.pauses).toEqual([]);
    expect(await removeSampleStep(p, 2)).toMatchObject({ ok: true, done: 2 });
    expect(world.migrations.has(SAMPLE_ID)).toBe(false);
    expect(world.migrations.get(REAL_ID)).toEqual(real);
    const left = [...world.values.keys(), ...world.markers.keys()].filter(
      (key) =>
        key.includes(SAMPLE_ID) ||
        key.includes(sampleRunKey(CHECK.check.run_key)) ||
        key.includes(sampleRunKey(RECHECK.check.run_key)) ||
        key === keys.sampleLoaded ||
        key === keys.watchSeen(REPO, true),
    );
    expect(left).toEqual([]);
    expect(world.markers.get(keys.watchSeen(REPO))).toBeDefined();
    expect(await removeSampleStep(p, 1)).toEqual({
      ok: false,
      error: "not-loaded",
    });
  });

  it("turns Releases off again when it turned them on and no release is left in the space", async () => {
    const world = new FakeWorld();
    releasesFeatureOf(world).on = false;
    await loadAll(ports(world));
    expect(await removeSampleStep(ports(world), 1)).toMatchObject({
      keptReleases: [],
    });
    expect(releasesFeatureOf(world).on).toBe(false);
  });

  // Code review of release A, 18 Nov 2026 (L1): a refusal here used to pass silently, against the confirmation's word.
  it("says so when Jira won't turn Releases off again", async () => {
    const world = new FakeWorld();
    releasesFeatureOf(world).on = false;
    await loadAll(ports(world));
    expect(
      await removeSampleStep(ports(world, { refuseFeature: true }), 1),
    ).toMatchObject({ keptReleases: [], releasesLeftOn: "SUP" });
    expect(releasesFeatureOf(world).on).toBe(true);
  });

  it("leaves Releases on when the space had them on, or when another release is left", async () => {
    const already = new FakeWorld();
    await loadAll(ports(already));
    await removeSampleStep(ports(already), 1);
    expect(releasesFeatureOf(already).on).toBe(true);

    const used = new FakeWorld();
    releasesFeatureOf(used).on = false;
    await loadAll(ports(used));
    versionsOf(used).set("40000", {
      id: "40000",
      name: "v1.0",
      releaseDate: "2027-01-10",
      description: "Our real release",
      fixedIn: new Set(),
    });
    await removeSampleStep(ports(used), 1);
    expect(releasesFeatureOf(used).on).toBe(true);
    expect([...versionsOf(used).keys()]).toEqual(["40000"]);
  });

  it("names a work item Jira wouldn't delete, so an admin can delete it by hand", async () => {
    const world = new FakeWorld();
    const first = ports(world);
    await loadAll(first);
    const key = world.migrations.get(SAMPLE_ID)!.issueKey!;
    const p = ports(world, { refuseDelete: [key] });
    expect(await removeSampleStep(p, 1)).toMatchObject({ kept: [key] });
  });

  it("keeps a sample release someone put their own work item in, and names it", async () => {
    const world = new FakeWorld();
    await loadAll(ports(world));
    const later = [...versionsOf(world).values()][1];
    world.issues.set("SUP-500", {
      key: "SUP-500",
      projectKey: "SUP",
      summary: "Real work",
      description: { type: "doc", version: 1, content: [] },
      migrationId: "",
      createdAt: world.now,
      links: new Set(),
      comments: [],
    });
    later.fixedIn.add("SUP-500");
    const p = ports(world);
    expect(await removeSampleStep(p, 1)).toMatchObject({
      kept: [],
      keptReleases: [later.name],
    });
    expect(versionsOf(world).has(later.id)).toBe(true);
    expect(p.deleted).not.toContain("SUP-500");
    // It's read again in case Jira's count lags, for 5 seconds at most.
    expect(p.pauses.reduce((sum, ms) => sum + ms, 0)).toBeLessThanOrEqual(
      5_000,
    );
  });

  // Seen 15 Nov 2026 on a fresh production install: after Move, Remove sample data deleted both [Sample] work items
  // and [Sample] v2.4, but kept [Sample] v2.3, which had held only the switch work item it had just deleted.
  it("deletes a release that held only a [Sample] work item it just deleted, while Jira's count still lags", async () => {
    const world = new FakeWorld();
    await loadAll(ports(world));
    const p = ports(world, { indexLagReads: 2 });
    expect(await removeSampleStep(p, 1)).toMatchObject({
      kept: [],
      keptReleases: [],
    });
    expect(versionsOf(world).size).toBe(0);
    expect(p.pauses.length).toBeGreaterThan(0);
    expect(p.pauses.reduce((sum, ms) => sum + ms, 0)).toBeLessThanOrEqual(
      5_000,
    );
  });

  it("deletes it after Move too, when the switch work item was moved to the earlier release", async () => {
    const world = new FakeWorld();
    await loadAll(ports(world));
    const [earlier, later] = [...versionsOf(world).values()];
    const switchKey = [...later.fixedIn][0]!;
    later.fixedIn.delete(switchKey);
    earlier.fixedIn.add(switchKey);
    const p = ports(world, { indexLagReads: 3 });
    expect(await removeSampleStep(p, 1)).toMatchObject({ keptReleases: [] });
    expect(versionsOf(world).size).toBe(0);
  });
});

describe("sample data: the panel", () => {
  it("with the example plan, shows it, the late switch and its source, never the space's own releases", async () => {
    const world = new FakeWorld();
    await loadAll(ports(world, { refuseReleases: true }));
    const row = world.migrations.get(SAMPLE_ID)!;
    const switchKey = [...world.issues.values()].find(
      (i) => i.summary === SAMPLE_SWITCH_SUMMARY,
    )!.key;
    const result = await loadPanel(
      {
        canBrowse: async () => true,
        migrationForIssue: async (key) =>
          key === row.issueKey ? { id: SAMPLE_ID, row } : null,
        migrationIdFromProperty: async () => null,
        migrationById: async (id) => world.migrations.get(id) ?? null,
        sameWorkItem: async () => false,
        releases: async () => {
          throw new Error("the space's releases are never read for a sample");
        },
        fixVersions: async (key) => ({ key, fixVersions: [] }),
        storedKeys: async (id) =>
          (world.values.get(keys.jiraKeys(id)) as never) ?? null,
        owner: async () => null,
        summary: async (key) => world.issues.get(key)?.summary ?? null,
        runRecord: async (runKey) =>
          (world.values.get(keys.run(runKey)) as RunRecord) ?? null,
        checkruns: async (id) =>
          [...world.checkruns.values()].filter((r) => r.migrationKey === id),
        decisionRecord: async () => null,
        commentAuthor: async () => null,
        nowMs: () => Date.UTC(2026, 10, 10, 8),
      },
      row.issueKey,
    );
    const view = (result as { view: PanelView }).view;
    expect(view.sample).toBe(true);
    expect(view.deadline?.caption).toBe("From the sample's example releases");
    expect(view.deadline?.plan).toBe("example");
    expect(view.deadline?.sentence).toBe(
      `The switch must ship by v2.3 (15 Mar 2027), the last sample release before ${MODEL} retires on 1 Apr 2027.`,
    );
    expect(view.deadline?.late[0]?.body).toContain(
      `${switchKey} is planned for v2.4 on 20 Apr 2027, 19 days after`,
    );
    expect(view.deadline?.late[0]?.source).toBe(
      `Sample: the example plan for ${switchKey}`,
    );
    // The sample's plan is an example with no real version, so no move is offered.
    expect(view.deadline?.late[0]?.move).toBeNull();
    expect(view.context?.find((r) => r.label === "Switch work")).toMatchObject({
      items: [{ key: switchKey, summary: SAMPLE_SWITCH_SUMMARY }],
      source: "Sample: an example work item created with the sample data",
    });
    expect(view.check?.message?.title).toBe("What regressed");
  });

  it("with its releases in the space, reads only those, and offers Move into the last one before the date", async () => {
    const world = new FakeWorld();
    await loadAll(ports(world));
    const row = world.migrations.get(SAMPLE_ID)!;
    const switchKey = [...world.issues.values()].find(
      (i) => i.summary === SAMPLE_SWITCH_SUMMARY,
    )!.key;
    const versions = [...versionsOf(world).values()];
    // The space also has its own releases, one of them later than [Sample] v2.3 and before the date.
    const space: Release[] = [
      { id: "10100", name: "v9.0", releaseDate: "2027-03-30", released: false },
      ...versions.map((v) => ({
        id: v.id,
        name: v.name,
        releaseDate: v.releaseDate,
        released: false,
      })),
    ];
    const result = await loadPanel(
      {
        canBrowse: async () => true,
        migrationForIssue: async (key) =>
          key === row.issueKey ? { id: SAMPLE_ID, row } : null,
        migrationIdFromProperty: async () => null,
        migrationById: async (id) => world.migrations.get(id) ?? null,
        sameWorkItem: async () => false,
        releases: async () => space,
        fixVersions: async (key) => ({
          key,
          fixVersions: versions
            .filter((v) => v.fixedIn.has(key))
            .map((v) => ({
              id: v.id,
              name: v.name,
              releaseDate: v.releaseDate,
            })),
        }),
        storedKeys: async (id) =>
          (world.values.get(keys.jiraKeys(id)) as never) ?? null,
        owner: async () => null,
        summary: async (key) => world.issues.get(key)?.summary ?? null,
        runRecord: async (runKey) =>
          (world.values.get(keys.run(runKey)) as RunRecord) ?? null,
        checkruns: async (id) =>
          [...world.checkruns.values()].filter((r) => r.migrationKey === id),
        decisionRecord: async () => null,
        commentAuthor: async () => null,
        nowMs: () => Date.UTC(2026, 10, 10, 8),
      },
      row.issueKey,
    );
    const view = (result as { view: PanelView }).view;
    expect(view.deadline?.caption).toBe("From the sample's releases in SUP");
    expect(view.deadline?.plan).toBe("space");
    expect(view.deadline?.sentence).toBe(
      `The switch must ship by [Sample] v2.3 (15 Mar 2027), the last sample release before ${MODEL} retires on 1 Apr 2027.`,
    );
    expect(view.deadline?.late[0]).toMatchObject({
      source: `From the fix version of ${switchKey} (a sample release)`,
      move: { issueKey: switchKey, from: "[Sample] v2.4", to: "[Sample] v2.3" },
    });
    // The space's own v9.0 is never on the sample's strip.
    expect(view.deadline?.strip.map((s) => s.label)).not.toContain("v9.0");
  });
});

describe("sample data: where it goes", () => {
  const space = { key: "OPS", name: "Operations" };
  it("uses Setup's default space when it is set", async () => {
    const defaults = {
      projectKey: "SUP",
      projectName: "Support Bot",
      issueTypeId: "10002",
      issueTypeName: "Task",
    };
    expect(
      await chooseSampleTarget({
        defaults: async () => defaults,
        projects: async () => [space],
        workTypes: async () => [],
      }),
    ).toEqual(defaults);
  });

  it("else the first space the admin can create in, with its Task work type", async () => {
    expect(
      await chooseSampleTarget({
        defaults: async () => null,
        projects: async () => [space],
        workTypes: async () => [
          { id: "1", name: "Epic" },
          { id: "2", name: "Task" },
        ],
      }),
    ).toEqual({
      projectKey: "OPS",
      projectName: "Operations",
      issueTypeId: "2",
      issueTypeName: "Task",
    });
    expect(
      await chooseSampleTarget({
        defaults: async () => null,
        projects: async () => [],
        workTypes: async () => [],
      }),
    ).toBeNull();
  });

  // Before It Breaks, PM 104849 post 3, 18 Dec 2026: with no default, the live check's work item went to the first
  // space by name, a service space, and became a Critical customer request with an SLA running.
  it("passes over service spaces, and finds none when only service spaces are left", async () => {
    const desk = { key: "HELP", name: "Help desk", service: true };
    const asked: string[] = [];
    const workTypes = async (key: string) => {
      asked.push(key);
      return [{ id: "2", name: "Task" }];
    };
    expect(
      await chooseSampleTarget({
        defaults: async () => null,
        projects: async () => [desk, space],
        workTypes,
      }),
    ).toMatchObject({ projectKey: "OPS" });
    expect(asked).toEqual(["OPS"]);
    expect(
      await chooseSampleTarget({
        defaults: async () => null,
        projects: async () => [desk],
        workTypes,
      }),
    ).toBeNull();
  });
});

describe("sample data: whether a release still holds work items", () => {
  // 19 Nov 2026, production: after Move and Remove sample data, Jira's per-release count still gave 1 fixed work item
  // in [Sample] v2.3 about 2 minutes after its only one was deleted, while a search found none; the count caught up
  // about 4 minutes after the deletion. The removal's 5 seconds of rechecks kept the release.
  const none = { fixed: 0, affected: 0, customFields: 0 };

  it("is free when Jira counts nothing in it", () => {
    expect(releaseHeld(none, null)).toBe(false);
  });

  it("lets a search decide when the count says fixed or affected work items are in it", () => {
    expect(releaseHeld({ ...none, fixed: 1 }, 0)).toBe(false);
    expect(releaseHeld({ ...none, affected: 2 }, 0)).toBe(false);
    expect(releaseHeld({ ...none, fixed: 1 }, 1)).toBe(true);
  });

  it("keeps the release when the search couldn't run", () => {
    expect(releaseHeld({ ...none, fixed: 1 }, null)).toBe(true);
  });

  it("keeps the release when a version custom field shows it, which a search for fix and affected versions can't see", () => {
    expect(releaseHeld({ ...none, customFields: 1 }, 0)).toBe(true);
  });
});

describe("sample data: deleting a release the admin can't", () => {
  // 20 Nov 2026, production on one-atlas-qnon: in Tally Dev, a company-managed space where the Jira admin isn't a space
  // admin, Jira answered the deletion as the admin with 400 "This user does not have permission to complete this
  // operation." (it had let the same admin create the release); the space gives apps' role Administer Projects.
  it("is done as the admin when Jira lets them", () => {
    expect(releaseDeleted(204, null)).toBe("deleted");
    expect(releaseDeleted(200, null)).toBe("deleted");
  });

  it("is sent again as the app when Jira refuses the admin, and counts as deleted when the app may", () => {
    expect(releaseDeleted(400, null)).toBe("again-as-app");
    expect(releaseDeleted(403, null)).toBe("again-as-app");
    expect(releaseDeleted(400, 204)).toBe("deleted");
  });

  it("is kept and named when Jira refuses the app too", () => {
    expect(releaseDeleted(400, 400)).toBe("refused");
    expect(releaseDeleted(400, 403)).toBe("refused");
  });

  // The docs give 404 for a missing release and for one the caller may not delete, so the app reads it too.
  it("is gone only when the app also finds no release", () => {
    expect(releaseDeleted(404, null)).toBe("again-as-app");
    expect(releaseDeleted(404, 404)).toBe("gone");
    expect(releaseDeleted(404, 204)).toBe("deleted");
  });
});
