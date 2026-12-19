// Sample data (docs/DESIGN_SPEC.md 2 and 4.4; QUALITY_REVIEW section 7; the demo-data skill): real Modelpin results
// for the demo repository support-bot (gpt-5.1-2025-11-13, which retires on 1 Apr 2027, checked against gpt-6-sol),
// loaded on any site from inside the app, without CI or a key. Two checks: 9 Nov 2026, 3 confirmed regressions; and
// 11 Nov 2026, after the prompt fix (PR #5's commit, run locally by SAM), 1 confirmed regression (policy_question).
//
// Rules:
// - The events run through the same domain code as real ones (applyEvent), tagged "sample".
// - Sample data lives in its own namespace: its migration ids and watch marker are separate (keys.ts), and its run
//   keys are re-derived here, so loading or removing it can never touch a real row, run or comment.
// - The work item keys a recorded run carries (branch, commits) belong to the demo site, so they're dropped here: the
//   sample names only its own switch work item.
// - Since 3.0.0 (QUALITY_REVIEW_3 section 8 item 5) step 5 creates two releases in the space, "[Sample] v2.3" before
//   the model retires and "[Sample] v2.4" after it, as the admin (manage:jira-project), and plans the switch work
//   item in the later one, so Move can be tried on real versions. Only those two versions are ever read as the
//   sample's releases, and removal deletes only them. Where Jira won't create them or plan the switch, the sample
//   keeps the bundled example plan below (no Move), as before 3.0.0, and the load says so.
// - Loading is five idempotent steps the page calls in turn (a resolver has 25 seconds); removing is two. The
//   release step comes last, so a sample loaded under 2.x (4 steps) shows as incomplete and is loaded again.
// - Only Jira admins load or remove it (the resolver checks Administer Jira first).

import type { CheckEvent, WatchEvent } from "@modelpin/contract";
import { createHash } from "crypto";
import { doc, paragraph, text, type Doc } from "./adf";
import { applyEvent, SAMPLE_NOTE, type ApplyPorts, type Target } from "./apply";
import type { Release, SwitchItem } from "./deadline";
import { keys } from "./keys";
import type { StoredKeys } from "./context";
import type { CheckrunRow, MigrationRow } from "./migration";

/** The example release plan, used when no release could be created in the space: v2.3 ships before the model
 *  retires, v2.4 after it. Bundled, with no Jira id, so nothing can be moved into them. */
export const SAMPLE_RELEASES: Release[] = [
  { name: "v2.2", releaseDate: "2026-10-01", released: true },
  { name: "v2.3", releaseDate: "2027-03-15", released: false },
  { name: "v2.4", releaseDate: "2027-04-20", released: false },
];

/** Where the example switch work item is planned: v2.4, 19 days after the model retires. */
export const SAMPLE_SWITCH_VERSION = {
  name: "v2.4",
  releaseDate: "2027-04-20",
};

export const SAMPLE_SWITCH_SUMMARY = "[Sample] Switch support-bot to gpt-6-sol";

/** The releases step 5 creates in the space: the first ships before gpt-5.1-2025-11-13 retires (1 Apr 2027), the
 *  second after it, where the switch work item is planned. */
export const SAMPLE_RELEASE_PLAN: { name: string; releaseDate: string }[] = [
  { name: "[Sample] v2.3", releaseDate: "2027-03-15" },
  { name: "[Sample] v2.4", releaseDate: "2027-04-20" },
];

/** Each created release says what it is; removal and an interrupted load recognise their own by it. */
export const SAMPLE_RELEASE_DESCRIPTION =
  "Sample release from Modelpin for Jira. A Jira admin can remove it, with the rest of the sample, in Modelpin, Setup, Sample data.";

/** A release the sample created in the space. */
export interface SampleRelease {
  id: string;
  name: string;
  releaseDate: string;
}

/** How the sample's release plan was made: in the space (Move works) or the bundled example (no Move). */
export type SamplePlan = "space" | "example";

export function sampleSwitchDescription(): Doc {
  return doc(
    paragraph(text(SAMPLE_NOTE)),
    paragraph(
      text(
        "This example work item switches support-bot from gpt-5.1-2025-11-13 to gpt-6-sol. In the sample it's planned for its v2.4 release (20 Apr 2027), after the model retires, so the migration work item warns about it. Where the sample's releases are in this space, Move puts it in v2.3, the last release before the retirement date.",
      ),
    ),
  );
}

/** The switch work item as the deadline sees it with the example plan: its key, planned in the example v2.4. */
export function sampleSwitch(key: string): SwitchItem {
  return { key, fixVersions: [{ ...SAMPLE_SWITCH_VERSION }] };
}

/**
 * The sample's releases as the deadline and Move read them: with release ids stored (step 5 created them), only those
 * versions of the space, read as the viewer, so a real release is never mixed in; without, the bundled example
 * plan. Null when the space's versions couldn't be read.
 */
export function sampleReleases(
  ids: readonly string[] | undefined,
  space: Release[] | null,
): Release[] | null {
  if (!ids || ids.length === 0) return SAMPLE_RELEASES;
  return space ? space.filter((r) => !!r.id && ids.includes(r.id)) : null;
}

/** The switch work item's plan: its own fix versions among the sample's releases, or the example plan without them. */
export function sampleSwitchPlan(
  ids: readonly string[] | undefined,
  item: SwitchItem,
): SwitchItem {
  if (!ids || ids.length === 0) return sampleSwitch(item.key);
  return {
    key: item.key,
    fixVersions: item.fixVersions.filter((v) => !!v.id && ids.includes(v.id)),
  };
}

/** The sample's own run key, so its run, history row and comment marker never share a key with a real run. */
export function sampleRunKey(runKey: string): string {
  return createHash("sha256").update(`sample|${runKey}`, "utf8").digest("hex");
}

export interface SampleEvents {
  watch: WatchEvent;
  /** The first check, 9 Nov 2026. */
  check: CheckEvent;
  /** The check after the prompt fix, 11 Nov 2026: the newer one, so the panel shows it. */
  recheck: CheckEvent;
}

/** A recorded check as the sample applies it: marked sample, its own run key, and no demo-site work item keys. */
function preparedCheck(event: CheckEvent): CheckEvent {
  return {
    ...event,
    sample: true,
    source: {
      ...event.source,
      jira_keys: [],
      history_keys: [],
      code_refs: [],
      branch: null,
    },
    check: { ...event.check, run_key: sampleRunKey(event.check.run_key) },
  };
}

/** The bundled events as they are applied: marked sample, with the sample's own run keys. */
export function prepared(events: SampleEvents): SampleEvents {
  return {
    watch: { ...events.watch, sample: true },
    check: preparedCheck(events.check),
    recheck: preparedCheck(events.recheck),
  };
}

/** Progress of a load, stored under `sample:loaded`. */
export interface SampleState {
  target: Target;
  migrationId: string;
  /** Steps finished, 0 to 5. A sample loaded before 11 Nov 2026 stopped at 3, and one loaded under 2.x at 4: both
   *  show as incomplete. */
  done: number;
  /** The migration work item, once created. */
  issueKey?: string;
  /** The example switch work item, once created. */
  switchKey?: string;
  /** Releases step 5 created in the space and hasn't deleted, recorded as each is made, so a retry or removal finds
   *  them. */
  releases?: SampleRelease[];
  /** Step 5's outcome. */
  plan?: SamplePlan;
  /** Step 5 turned on the space's Releases feature, so removal turns it off again once no release is left. */
  releasesTurnedOn?: boolean;
  at: number;
}

export const LOAD_STEPS = 5;
export const REMOVE_STEPS = 2;
/** Waits before each new read of a release Jira still counts work items in, during removal: 5 seconds in all. */
export const RELEASE_RECHECK_MS = [1_000, 1_500, 2_500];

/** One wait before planning the switch again, right after the sample turned on the space's Releases feature. */
export const PLAN_RETRY_MS = 2_000;

/** Jira's per-release counts of the work items in a release (GET /rest/api/3/version/{id}/relatedIssueCounts). */
export interface ReleaseCounts {
  fixed: number;
  affected: number;
  customFields: number;
}

/**
 * Whether a sample release still holds work items, so removal keeps it. Jira's per-release counts lag a deletion by
 * minutes (19 Nov 2026, production: 1 fixed work item counted in [Sample] v2.3 about 2 minutes after its only one was
 * deleted, while a search found none), so when they count fixed or affected work items, a search for work items in the
 * release decides (`searched`: how many it found, null when it couldn't run). A version custom field is only in the
 * counts, so one that shows the release always keeps it.
 */
export function releaseHeld(
  counts: ReleaseCounts,
  searched: number | null,
): boolean {
  if (counts.customFields > 0) return true;
  if (counts.fixed + counts.affected === 0) return false;
  return searched === null || searched > 0;
}

/**
 * What deleting a sample release came to, from Jira's answer to the deletion as the admin and, when that wasn't a
 * deletion, as the app (`asApp`, null until it's sent). A Jira admin who isn't a space admin can create a release but
 * not delete it (20 Nov 2026, production, a company-managed space: 400 "This user does not have permission to complete
 * this operation."), while the space gives apps' role Administer Projects. Only a release the adapter has already
 * matched to the sample (name, description, no work items) gets this far, and only for a Jira admin, so the app
 * deletes only what its own sample made. A 404 can mean no permission too (the docs), so the app reads it again.
 */
export function releaseDeleted(
  asAdmin: number,
  asApp: number | null,
): "deleted" | "gone" | "refused" | "again-as-app" {
  const deleted = (status: number) => status === 200 || status === 204;
  if (deleted(asAdmin)) return "deleted";
  if (asApp === null) return "again-as-app";
  if (deleted(asApp)) return "deleted";
  return asApp === 404 ? "gone" : "refused";
}

export interface SamplePorts {
  events(): SampleEvents;
  /** The consumer's ports, with new work items going to `target`. */
  applyPorts(target: Target): ApplyPorts;
  readState(): Promise<SampleState | null>;
  writeState(state: SampleState): Promise<void>;
  deleteState(): Promise<void>;
  /** One load or removal step at a time (KVS FAIL_IF_EXISTS with a TTL): false when another is running. */
  claim(): Promise<boolean>;
  release(): Promise<void>;
  /** Whether the calling user can create work items of this type in the space. */
  canCreateIn(target: Target): Promise<boolean>;
  /** Creates a work item as the app with only a `modelpin-sample` property (no `modelpin` one, so no panel). */
  createSampleIssue(
    target: Target,
    summary: string,
    description: Doc,
  ): Promise<string>;
  /** Deletes a work item as the app: "gone" when it no longer exists, "refused" when Jira won't. */
  deleteIssue(issueKey: string): Promise<"deleted" | "gone" | "refused">;
  /** The space's numeric id, read as the user; null when it can't be read. */
  projectId(projectKey: string): Promise<string | null>;
  /**
   * The space's Releases feature (jsw.agility.releases), read as the user: "off" in a space created with it off, where
   * work items have no Fix versions field; null when it can't be read (a company-managed space has none to read).
   */
  releasesFeature(projectKey: string): Promise<"on" | "off" | null>;
  /** Turns the space's Releases feature on or off as the user (manage:jira-project). */
  setReleasesFeature(
    projectKey: string,
    on: boolean,
  ): Promise<"done" | "refused">;
  /** How many releases the space has, read as the user; null when it can't be read. */
  releaseCount(projectKey: string): Promise<number | null>;
  /**
   * Creates a release in the space as the user (manage:jira-project; the admin has Administer Jira): its id, "taken"
   * when Jira refuses the request as invalid (most likely the name is in use), or "refused" for anything else.
   */
  createRelease(
    projectId: string,
    release: { name: string; releaseDate: string; description: string },
  ): Promise<{ id: string } | "taken" | "refused">;
  /** The space's release of this name, as the user, with its description; null when there's none. */
  findRelease(
    projectKey: string,
    name: string,
  ): Promise<{ id: string; description: string } | null>;
  /** Adds a fix version to a work item as the user: "refused" when Jira won't (no Fix versions field, permission). */
  planSwitch(issueKey: string, versionId: string): Promise<"done" | "refused">;
  /**
   * Deletes a release the sample created, as the user, only while it still has the sample's name and no work item in
   * it: "gone" when it no longer exists, "in-use" when Jira counts work items in it, "refused" when it changed or
   * Jira won't.
   */
  deleteRelease(
    release: SampleRelease,
  ): Promise<"deleted" | "gone" | "in-use" | "refused">;
  /** Waits, so Jira's count of a release's work items can catch up with a deletion. */
  pause(ms: number): Promise<void>;
  getMigration(id: string): Promise<MigrationRow | undefined>;
  /** Sample rows of a repository (the by-repo index, filtered on `sample`). */
  sampleMigrations(
    repoKey: string,
  ): Promise<{ id: string; row: MigrationRow }[]>;
  checkruns(migrationId: string): Promise<CheckrunRow[]>;
  putValue(key: string, value: unknown): Promise<void>;
  deleteValue(key: string): Promise<void>;
  deleteMigration(id: string): Promise<void>;
  deleteCheckrun(key: string): Promise<void>;
  nowMs(): number;
}

export type SampleResult =
  | {
      ok: true;
      /** Steps finished so far, and how many there are. */
      done: number;
      total: number;
      /** The migration work item to open when the load is finished. */
      issueKey: string | null;
      /** Work items Jira wouldn't delete (removal only); they need deleting by hand. */
      kept?: string[];
      /** Releases removal kept (names): someone put work items in them, changed them, or Jira refused. */
      keptReleases?: string[];
      /** The space whose Releases feature the sample turned on and removal couldn't turn off again: Jira refused, or
       *  its releases couldn't be read (code review of release A, 18 Nov 2026, L1). */
      releasesLeftOn?: string;
      /** How the release plan was made, once the release step has run. */
      plan?: SamplePlan;
    }
  | {
      ok: false;
      error:
        | "invalid"
        | "no-space"
        | "not-created"
        | "already-loaded"
        | "not-loaded"
        | "in-progress"
        | "failed";
    };

const TARGET_KEY = /^[A-Z][A-Z0-9_]{1,49}$/;
const TYPE_ID = /^[0-9]{1,18}$/;

function sampleMigrationId(events: SampleEvents): string {
  const model =
    events.watch.watch.models[0]?.id ?? events.check.check.from_model;
  return keys.migrationId(events.watch.source.repo_key, model, true);
}

/** Runs one step under the sample's claim, so a double click or a second tab can't load or remove at once. */
async function claimed(
  ports: SamplePorts,
  run: () => Promise<SampleResult>,
): Promise<SampleResult> {
  if (!(await ports.claim())) return { ok: false, error: "in-progress" };
  try {
    return await run();
  } finally {
    await ports.release().catch(() => undefined);
  }
}

/**
 * One step of loading the sample. Step 1 applies the recorded watch (opens the [Sample] migration work item), step 2
 * the first recorded check (its verdict comment), step 3 creates the example switch work item and names it as the
 * switch, step 4 applies the check after the prompt fix (a second comment; the panel now shows it) and names the
 * switch again, since applying a newer check replaces the stored keys, and step 5 creates the two [Sample] releases
 * and plans the switch in the later one (or keeps the example plan). A step already done is skipped, so a retried
 * call never creates a second work item, comment or release.
 */
export async function loadSampleStep(
  ports: SamplePorts,
  step: unknown,
  target: unknown,
): Promise<SampleResult> {
  return claimed(ports, () => loadStep(ports, step, target));
}

async function loadStep(
  ports: SamplePorts,
  step: unknown,
  target: unknown,
): Promise<SampleResult> {
  if (
    typeof step !== "number" ||
    !Number.isInteger(step) ||
    step < 1 ||
    step > LOAD_STEPS
  )
    return { ok: false, error: "invalid" };
  const events = prepared(ports.events());
  const migrationId = sampleMigrationId(events);
  let state = await ports.readState();

  if (step === 1) {
    if (state && state.done >= LOAD_STEPS)
      return { ok: false, error: "already-loaded" };
    const t = target as Partial<Target> | null;
    if (
      !t ||
      typeof t.projectKey !== "string" ||
      !TARGET_KEY.test(t.projectKey) ||
      typeof t.issueTypeId !== "string" ||
      !TYPE_ID.test(t.issueTypeId)
    )
      return { ok: false, error: "invalid" };
    const chosen = { projectKey: t.projectKey, issueTypeId: t.issueTypeId };
    if (!(await ports.canCreateIn(chosen)))
      return { ok: false, error: "no-space" };
    // A load that stopped part way resumes in the space it started in.
    state = state ?? {
      target: chosen,
      migrationId,
      done: 0,
      at: ports.nowMs(),
    };
    await ports.writeState(state);
  }
  if (!state) return { ok: false, error: "not-loaded" };
  if (state.done >= step) return progress(state);
  if (state.done !== step - 1) return { ok: false, error: "invalid" };

  const apply = ports.applyPorts(state.target);
  if (step === 1) {
    await applyEvent(apply, events.watch);
    // The consumer notes a refused create and carries on, so check: a required field, a missing Description field or
    // the app's own permission can stop it in this space. Clear what step 1 stored, so the next load can use another
    // space instead of resuming here (defect audit, 10 Nov 2026).
    if (!(await ports.getMigration(migrationId))?.issueKey) {
      await removeStep(ports, 2);
      return { ok: false, error: "not-created" };
    }
  }
  if (step === 2) await applyEvent(apply, events.check);
  if (step === 3) {
    const row = await ports.getMigration(migrationId);
    if (!row?.issueKey) return { ok: false, error: "failed" };
    const switchKey =
      state.switchKey ??
      (await ports.createSampleIssue(
        state.target,
        SAMPLE_SWITCH_SUMMARY,
        sampleSwitchDescription(),
      ));
    state = { ...state, switchKey };
    await ports.writeState(state);
    await nameSwitch(ports, migrationId, switchKey, events.check);
  }
  if (step === 4) {
    if (!state.switchKey) return { ok: false, error: "failed" };
    await applyEvent(apply, events.recheck);
    await nameSwitch(ports, migrationId, state.switchKey, events.recheck);
  }
  if (step === 5) {
    if (!state.switchKey) return { ok: false, error: "failed" };
    state = await releaseStep(ports, state, state.switchKey);
    await ports.writeState(state);
    await nameSwitch(
      ports,
      migrationId,
      state.switchKey!,
      events.recheck,
      state.plan === "space" ? (state.releases ?? []).map((r) => r.id) : [],
    );
  }
  const row = await ports.getMigration(migrationId);
  state = { ...state, done: step, issueKey: row?.issueKey ?? state.issueKey };
  await ports.writeState(state);
  return progress(state);
}

/**
 * Creates the sample's two releases in the space, as the user, and plans the switch work item in the later one.
 * Each release is recorded as soon as it exists, so a retry carries on instead of making a second. A name already
 * in use is taken over only when that release says it's the sample's (an interrupted load). Where anything is
 * refused, what was created is deleted again and the sample keeps the bundled example plan: a half-made plan would
 * offer a Move that can't work.
 */
async function releaseStep(
  ports: SamplePorts,
  start: SampleState,
  switchKey: string,
): Promise<SampleState> {
  let state = start;
  const created = [...(state.releases ?? [])];
  const projectId = await ports.projectId(state.target.projectKey);
  let ok = projectId !== null;
  // A space with Releases off has no Fix versions field, so the switch couldn't be planned (seen 18 Nov 2026 on
  // production, in a Kanban space). Turn it on, and say so, or make no release at all.
  let turnedOnNow = false;
  if (ok && !state.releasesTurnedOn) {
    const feature = await ports.releasesFeature(state.target.projectKey);
    if (feature === "off") {
      if (
        (await ports.setReleasesFeature(state.target.projectKey, true)) ===
        "done"
      ) {
        turnedOnNow = true;
        state = { ...state, releasesTurnedOn: true };
        await ports.writeState(state);
      } else ok = false;
    }
  }
  for (const plan of SAMPLE_RELEASE_PLAN) {
    if (!ok || !projectId) break;
    if (created.some((r) => r.name === plan.name)) continue;
    let made = await ports.createRelease(projectId, {
      ...plan,
      description: SAMPLE_RELEASE_DESCRIPTION,
    });
    if (made === "taken") {
      const found = await ports.findRelease(state.target.projectKey, plan.name);
      made =
        found && found.description === SAMPLE_RELEASE_DESCRIPTION
          ? { id: found.id }
          : "refused";
    }
    if (made === "refused") {
      ok = false;
      break;
    }
    created.push({ id: made.id, ...plan });
    state = { ...state, releases: [...created] };
    await ports.writeState(state);
  }
  const later = created.find(
    (r) => r.name === SAMPLE_RELEASE_PLAN[SAMPLE_RELEASE_PLAN.length - 1].name,
  );
  if (ok && later && created.length === SAMPLE_RELEASE_PLAN.length) {
    let planned = await ports.planSwitch(switchKey, later.id);
    // Jira can take a moment to give work items the Fix versions field after Releases is turned on.
    if (planned !== "done" && turnedOnNow) {
      await ports.pause(PLAN_RETRY_MS);
      planned = await ports.planSwitch(switchKey, later.id);
    }
    if (planned === "done")
      return { ...state, releases: created, plan: "space" };
  }
  const kept: SampleRelease[] = [];
  for (const release of created) {
    const outcome = await ports
      .deleteRelease(release)
      .catch(() => "refused" as const);
    // "gone" stays recorded too: Jira can read a release made a moment ago as missing (seen 18 Nov 2026, when
    // [Sample] v2.4 stayed in the space), and removal finds it again; one that's really gone is skipped there.
    if (outcome !== "deleted") kept.push(release);
  }
  return { ...state, releases: kept, plan: "example" };
}

/**
 * Names the example switch work item as the migration's switch work, with the latest applied check's commit, and
 * the releases the sample created (none with the example plan).
 */
async function nameSwitch(
  ports: SamplePorts,
  migrationId: string,
  switchKey: string,
  latest: CheckEvent,
  releaseIds: string[] = [],
): Promise<void> {
  const stored: StoredKeys & { sample: true } = {
    switchKeys: [switchKey],
    historyKeys: [],
    branch: null,
    commit: latest.source.commit,
    codeRefs: latest.source.code_refs,
    sample: true,
    ...(releaseIds.length > 0 ? { releaseIds } : {}),
  };
  await ports.putValue(keys.jiraKeys(migrationId), stored);
}

function progress(state: SampleState): SampleResult {
  return {
    ok: true,
    done: state.done,
    total: LOAD_STEPS,
    issueKey: state.done >= LOAD_STEPS ? (state.issueKey ?? null) : null,
    ...(state.plan ? { plan: state.plan } : {}),
  };
}

/**
 * One step of removing the sample. Step 1 deletes the [Sample] work items (as the app; a work item Jira won't delete
 * is reported so an admin can delete it by hand), then the [Sample] releases the load created (as the admin; one
 * that holds other work items or was changed is kept and reported), step 2 deletes every stored sample row, run,
 * comment marker and decision, then the progress marker. Real data is never read for deletion: only sample ids,
 * sample rows and the release ids the load recorded.
 */
export async function removeSampleStep(
  ports: SamplePorts,
  step: unknown,
): Promise<SampleResult> {
  return claimed(ports, () => removeStep(ports, step));
}

async function removeStep(
  ports: SamplePorts,
  step: unknown,
): Promise<SampleResult> {
  if (
    typeof step !== "number" ||
    !Number.isInteger(step) ||
    step < 1 ||
    step > REMOVE_STEPS
  )
    return { ok: false, error: "invalid" };
  const events = prepared(ports.events());
  const repoKey = events.watch.source.repo_key;
  const state = await ports.readState();
  const rows = (await ports.sampleMigrations(repoKey)).filter(
    (r) => r.row.sample,
  );
  if (!state && rows.length === 0) return { ok: false, error: "not-loaded" };

  if (step === 1) {
    const issueKeys = [
      ...new Set(
        [
          ...rows.map((r) => r.row.issueKey),
          state?.issueKey,
          state?.switchKey,
        ].filter((k): k is string => typeof k === "string"),
      ),
    ];
    const kept: string[] = [];
    let deletedAny = false;
    for (const key of issueKeys) {
      const outcome = await ports.deleteIssue(key);
      if (outcome === "refused") kept.push(key);
      if (outcome === "deleted") deletedAny = true;
    }
    // After the work items, so the switch work item no longer holds the release. Jira counts a release's work items
    // from its search index, which lags a deletion: on 15 Nov 2026 a fresh production install kept [Sample] v2.3,
    // which held only the switch work item deleted a moment before. So a release still counted as in use is read
    // again, for RELEASE_RECHECK_MS in all, before it's kept; and since the counts can lag for minutes (19 Nov 2026),
    // the adapter lets a search decide when they say it's in use (releaseHeld).
    let pending = state?.releases ?? [];
    const keptReleases: string[] = [];
    for (let round = 0; pending.length > 0; round += 1) {
      const inUse: SampleRelease[] = [];
      for (const release of pending) {
        const outcome = await ports.deleteRelease(release);
        if (outcome === "refused") keptReleases.push(release.name);
        if (outcome === "in-use") inUse.push(release);
      }
      const wait = RELEASE_RECHECK_MS[round];
      if (inUse.length === 0 || !deletedAny || wait === undefined) {
        keptReleases.push(...inUse.map((r) => r.name));
        break;
      }
      await ports.pause(wait);
      pending = inUse;
    }
    // Releases go back off only if the sample turned them on and the space has no release left of anyone's. When
    // Jira won't, or the releases can't be read, the result says so, as the load's confirmation promised.
    let releasesLeftOn: string | undefined;
    if (state?.releasesTurnedOn && keptReleases.length === 0) {
      const projectKey = state.target.projectKey;
      const count = await ports.releaseCount(projectKey).catch(() => null);
      const off =
        count === 0
          ? await ports
              .setReleasesFeature(projectKey, false)
              .catch(() => "refused" as const)
          : null;
      if (count === null || (count === 0 && off !== "done"))
        releasesLeftOn = projectKey;
    }
    return {
      ok: true,
      done: 1,
      total: REMOVE_STEPS,
      issueKey: null,
      kept,
      keptReleases,
      ...(releasesLeftOn ? { releasesLeftOn } : {}),
    };
  }

  for (const { id } of rows) {
    for (const run of await ports.checkruns(id)) {
      await ports.deleteValue(keys.run(run.runKey));
      await ports.deleteValue(keys.comment(run.runKey));
      await ports.deleteCheckrun(keys.checkrun(run.runKey));
    }
    await ports.deleteValue(keys.jiraKeys(id));
    await ports.deleteValue(keys.decision(id));
    await ports.deleteValue(keys.decisionClaim(id));
    await ports.deleteValue(keys.creating(id));
    await ports.deleteMigration(id);
  }
  await ports.deleteValue(keys.watchSeen(repoKey, true));
  await ports.deleteState();
  return { ok: true, done: REMOVE_STEPS, total: REMOVE_STEPS, issueKey: null };
}

export interface TargetChoice {
  projectKey: string;
  projectName: string;
  issueTypeId: string;
  issueTypeName: string;
}

/**
 * Where Load sample puts its work items: Setup's default space and work type when it is set, else the first space
 * the admin can create work items in, with its "Task" work type (or its first). The confirm names it, so nothing
 * lands anywhere unannounced.
 */
export async function chooseSampleTarget(ports: {
  defaults(): Promise<TargetChoice | null>;
  projects(): Promise<{ key: string; name: string; service?: boolean }[]>;
  workTypes(projectKey: string): Promise<{ id: string; name: string }[] | null>;
}): Promise<TargetChoice | null> {
  const defaults = await ports.defaults();
  if (defaults) return defaults;
  // Never a service space unless the admin chose it in Setup: there a work item is a customer request, with an SLA
  // running and Modelpin's comments as public replies (Before It Breaks, PM 104849 post 3, 18 Dec 2026: the first space
  // by name was a service space, and the live check's work item became a Critical request assigned to its lead).
  const spaces = (await ports.projects()).filter((p) => !p.service);
  for (const project of spaces.slice(0, 5)) {
    const types = await ports.workTypes(project.key);
    const type =
      types?.find((t) => t.name.toLowerCase() === "task") ?? types?.[0];
    if (type)
      return {
        projectKey: project.key,
        projectName: project.name,
        issueTypeId: type.id,
        issueTypeName: type.name,
      };
  }
  return null;
}

/** Whether the sample is loaded, the work item to open, and how its release plan was made, for the page. */
export async function sampleStatus(
  ports: Pick<SamplePorts, "readState">,
): Promise<{
  loaded: boolean;
  partial: boolean;
  issueKey: string | null;
  plan: SamplePlan | null;
}> {
  const state = await ports.readState();
  if (!state)
    return { loaded: false, partial: false, issueKey: null, plan: null };
  const loaded = state.done >= LOAD_STEPS;
  return {
    loaded,
    partial: !loaded,
    issueKey: loaded ? (state.issueKey ?? null) : null,
    plan: loaded ? (state.plan ?? null) : null,
  };
}
