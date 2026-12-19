// Forge side of the sample data (domain/sample.ts) and the Retiring models tab (domain/retiring.ts). The sample's
// work items are created and deleted as the app, which already creates migration work items; everything the tab
// shows is read as the viewer. Endpoints and scopes were checked with the Forge MCP on 10 Nov 2026: POST
// /rest/api/3/issue/bulkfetch (read:jira-work; work items the user can't see are left out of the answer) and DELETE
// /rest/api/3/issue/{key} (write:jira-work).
//
// The sample's releases (3.0.0) are made and removed as the admin who loads the sample, checked with the Forge MCP on
// 13 Nov 2026: GET /rest/api/3/project/{key} (read:jira-work) for the numeric id; POST /rest/api/3/version
// (manage:jira-project; Administer Jira or Administer Projects; takes `projectId`; 201); GET
// /rest/api/3/version/{id} and /relatedIssueCounts (read:jira-work; issuesFixedCount, issuesAffectedCount,
// issueCountWithCustomFieldsShowingVersion); POST /rest/api/3/version/{id}/removeAndSwap (manage:jira-project; the
// replacement for the deprecated DELETE; 204, 404 when gone or not allowed).

import api, { route } from "@forge/api";
import { kvs, Sort } from "@forge/kvs";
import type { CheckEvent, WatchEvent } from "@modelpin/contract";
import type { Doc } from "../domain/adf";
import type { ApplyPorts, Target } from "../domain/apply";
import { keys } from "../domain/keys";
import type { CheckrunRow, MigrationRow } from "../domain/migration";
import type { RetiringPorts } from "../domain/retiring";
import {
  releaseDeleted,
  releaseHeld,
  SAMPLE_RELEASE_DESCRIPTION,
  type SamplePorts,
  type SampleRelease,
  type SampleState,
} from "../domain/sample";
import { asHealth, withNote } from "../domain/health";
import watchEvent from "../sample/watch/event.json";
import checkEvent from "../sample/check-gpt-6-sol/event.json";
import recheckEvent from "../sample/check-gpt-6-sol-after-fix/event.json";
import * as entities from "./entities";
import * as jira from "./jira";
import { appOwnerId, panelPorts } from "./panel";
import { lateSwitchOf } from "../domain/panel";
import { setupPorts } from "./setup";
import { isKeyConflict, readHealth, writeHealth } from "./storage";
import { CHECKRUN, MIGRATION } from "./entities";

const log = (entry: Record<string, unknown>) =>
  console.log(JSON.stringify(entry));

function applyPorts(target: Target): ApplyPorts {
  return {
    ...entities,
    target: async () => target,
    // The sample is never a repository scan.
    scanTarget: async () => null,
    note: async (reason, detail) => {
      try {
        await writeHealth(
          withNote(asHealth(await readHealth()), reason, Date.now(), detail),
        );
      } catch {
        // Health is best effort; the load goes on.
      }
    },
    settable: jira.settable,
    owner: appOwnerId,
    createIssue: jira.createIssue,
    findCreatedIssue: jira.findCreatedIssue,
    addComment: jira.addComment,
    findComment: jira.findComment,
    projectsOf: jira.projectsOf,
    linkedKeys: jira.linkedKeys,
    hasLinkType: jira.hasLinkType,
    link: jira.link,
    nowMs: () => Date.now(),
    log,
  };
}

function isState(value: unknown): value is SampleState {
  const v = value as Partial<SampleState> | null;
  return (
    !!v &&
    typeof v === "object" &&
    typeof v.migrationId === "string" &&
    typeof v.done === "number" &&
    !!v.target &&
    typeof v.target.projectKey === "string" &&
    typeof v.target.issueTypeId === "string"
  );
}

async function createSampleIssue(
  target: Target,
  summary: string,
  description: Doc,
): Promise<string> {
  const response = await api.asApp().requestJira(route`/rest/api/3/issue`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      fields: {
        project: { key: target.projectKey },
        issuetype: { id: target.issueTypeId },
        summary,
        description,
      },
      properties: [{ key: "modelpin-sample", value: { role: "switch" } }],
    }),
  });
  if (!response.ok)
    throw new jira.JiraError("create sample work item", response.status);
  const key = ((await response.json()) as { key?: unknown }).key;
  if (typeof key !== "string")
    throw new jira.JiraError("create sample work item", 200);
  return key;
}

/**
 * Deletes a [Sample] or [Live demo] work item as the app. It reads the work item first and deletes it only when its
 * summary still starts with the label and it has no subtasks: anything else someone added or changed is kept and
 * reported, so an admin decides (security review, 10 Nov 2026).
 */
export async function deleteLabelledIssue(
  issueKey: string,
  label: string,
): Promise<"deleted" | "gone" | "refused"> {
  const read = await api
    .asApp()
    .requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary,subtasks`, {
      headers: { Accept: "application/json" },
    });
  if (read.status === 404) return "gone";
  if (!read.ok) throw new jira.JiraError("read sample work item", read.status);
  const fields = (
    (await read.json()) as {
      fields?: { summary?: unknown; subtasks?: unknown[] };
    }
  ).fields;
  if (
    typeof fields?.summary !== "string" ||
    !fields.summary.startsWith(label) ||
    (fields.subtasks?.length ?? 0) > 0
  )
    return "refused";
  const response = await api
    .asApp()
    .requestJira(route`/rest/api/3/issue/${issueKey}`, {
      method: "DELETE",
    });
  if (response.status === 204) return "deleted";
  if (response.status === 404) return "gone";
  if (
    response.status === 400 ||
    response.status === 401 ||
    response.status === 403
  )
    return "refused";
  throw new jira.JiraError("delete sample work item", response.status);
}

async function migrationsOfRepo(
  repoKey: string,
): Promise<{ id: string; row: MigrationRow }[]> {
  return (await entities.listMigrations(repoKey)).filter((r) => r.row.sample);
}

export async function checkrunsOf(migrationId: string): Promise<CheckrunRow[]> {
  const found: CheckrunRow[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 10; page += 1) {
    let query = kvs
      .entity<CheckrunRow>(CHECKRUN)
      .query()
      .index("by-migration", { partition: [migrationId] })
      .limit(100);
    if (cursor) query = query.cursor(cursor);
    const result = await query.getMany();
    for (const item of result.results) found.push(item.value);
    cursor = result.nextCursor;
    if (!cursor) break;
  }
  return found;
}

const JSON_HEADERS = {
  Accept: "application/json",
  "Content-Type": "application/json",
};

async function projectId(projectKey: string): Promise<string | null> {
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/project/${projectKey}`, {
      headers: { Accept: "application/json" },
    });
  if (response.status === 403 || response.status === 404) return null;
  if (!response.ok) throw new jira.JiraError("read space", response.status);
  const id = ((await response.json()) as { id?: unknown }).id;
  return typeof id === "string" && /^[0-9]{1,18}$/.test(id) ? id : null;
}

async function createRelease(
  space: string,
  release: { name: string; releaseDate: string; description: string },
): Promise<{ id: string } | "taken" | "refused"> {
  const response = await api.asUser().requestJira(route`/rest/api/3/version`, {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ ...release, projectId: Number(space) }),
  });
  // An invalid request: with this body, most likely the name is in use. The domain checks before taking one over.
  if (response.status === 400) return "taken";
  if (!response.ok) return "refused";
  const id = ((await response.json()) as { id?: unknown }).id;
  return typeof id === "string" && /^[0-9]{1,18}$/.test(id)
    ? { id }
    : "refused";
}

async function findRelease(
  projectKey: string,
  name: string,
): Promise<{ id: string; description: string } | null> {
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/project/${projectKey}/versions`, {
      headers: { Accept: "application/json" },
    });
  if (!response.ok) return null;
  const body = (await response.json()) as {
    id?: unknown;
    name?: unknown;
    description?: unknown;
  }[];
  const found = (Array.isArray(body) ? body : []).find((v) => v.name === name);
  return found && typeof found.id === "string"
    ? {
        id: found.id,
        description:
          typeof found.description === "string" ? found.description : "",
      }
    : null;
}

const RELEASES_FEATURE = "jsw.agility.releases";

/**
 * The space's Releases feature, as the user (GET /rest/api/3/project/{key}/features, read:jira-work): null when it
 * can't be read or the space lists no such feature (a company-managed space has releases built in).
 */
async function releasesFeature(
  projectKey: string,
): Promise<"on" | "off" | null> {
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/project/${projectKey}/features`, {
      headers: { Accept: "application/json" },
    });
  if (!response.ok) return null;
  const body = (await response.json()) as {
    features?: { feature?: unknown; state?: unknown }[];
  };
  const found = (body.features ?? []).find(
    (f) => f.feature === RELEASES_FEATURE,
  );
  if (!found) return null;
  return found.state === "ENABLED"
    ? "on"
    : found.state === "DISABLED"
      ? "off"
      : null;
}

/** Turns the space's Releases feature on or off, as the user (manage:jira-project; Administer Projects). */
async function setReleasesFeature(
  projectKey: string,
  on: boolean,
): Promise<"done" | "refused"> {
  const response = await api
    .asUser()
    .requestJira(
      route`/rest/api/3/project/${projectKey}/features/${RELEASES_FEATURE}`,
      {
        method: "PUT",
        headers: JSON_HEADERS,
        body: JSON.stringify({ state: on ? "ENABLED" : "DISABLED" }),
      },
    );
  return response.ok ? "done" : "refused";
}

/** How many releases the space has, as the user; null when Jira won't say. */
async function releaseCount(projectKey: string): Promise<number | null> {
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/project/${projectKey}/versions`, {
      headers: { Accept: "application/json" },
    });
  if (!response.ok) return null;
  const body = (await response.json()) as unknown;
  return Array.isArray(body) ? body.length : null;
}

/** Plans the switch work item in a release, as the user: adds the fix version and keeps any other. */
async function planSwitch(
  issueKey: string,
  versionId: string,
): Promise<"done" | "refused"> {
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${issueKey}`, {
      method: "PUT",
      headers: JSON_HEADERS,
      body: JSON.stringify({
        update: { fixVersions: [{ add: { id: versionId } }] },
      }),
    });
  return response.status === 204 || response.status === 200
    ? "done"
    : "refused";
}

/**
 * How many work items Jira's search finds with the release as a fix or affected version (at most 1 is asked for), as
 * the app, which can browse every space; null when the search fails. POST /rest/api/3/search/jql, read:jira-work
 * (checked with the Forge MCP on 19 Nov 2026).
 */
async function workItemsIn(
  versionId: string,
  who: "app" | "user",
): Promise<number | null> {
  if (!/^\d+$/.test(versionId)) return null;
  const response = await (
    who === "app" ? api.asApp() : api.asUser()
  ).requestJira(route`/rest/api/3/search/jql`, {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({
      jql: `fixVersion = ${versionId} OR affectedVersion = ${versionId}`,
      fields: ["id"],
      maxResults: 1,
    }),
  });
  if (!response.ok) return null;
  const body = (await response.json()) as { issues?: unknown };
  return Array.isArray(body.issues) ? body.issues.length : null;
}

/**
 * Deletes a release the sample created, as the admin, only while it is still the sample's: the same name and
 * description, and no work item in it in any version field. Anything else is kept and reported, as for work items.
 */
async function deleteRelease(
  release: SampleRelease,
): Promise<"deleted" | "gone" | "in-use" | "refused"> {
  const read = await api
    .asUser()
    .requestJira(route`/rest/api/3/version/${release.id}`, {
      headers: { Accept: "application/json" },
    });
  if (read.status === 404) return "gone";
  if (!read.ok) return "refused";
  const version = (await read.json()) as {
    name?: unknown;
    description?: unknown;
  };
  if (
    version.name !== release.name ||
    version.description !== SAMPLE_RELEASE_DESCRIPTION
  )
    return "refused";
  const counted = await api
    .asUser()
    .requestJira(route`/rest/api/3/version/${release.id}/relatedIssueCounts`, {
      headers: { Accept: "application/json" },
    });
  if (!counted.ok) return "refused";
  const counts = (await counted.json()) as Record<string, unknown>;
  const fields = [
    "issuesFixedCount",
    "issuesAffectedCount",
    "issueCountWithCustomFieldsShowingVersion",
  ];
  if (fields.some((k) => typeof counts[k] !== "number")) return "refused";
  const inRelease = {
    fixed: counts.issuesFixedCount as number,
    affected: counts.issuesAffectedCount as number,
    customFields: counts.issueCountWithCustomFieldsShowingVersion as number,
  };
  // Jira's counts lag a deletion by minutes, so a search decides when they say work items are in it (releaseHeld);
  // the domain still reads an in-use release again before keeping it.
  // As the app and as the admin: a work item either can't see (issue security) keeps the release, and a failed search
  // keeps it too (audit 21 Nov 2026, B3).
  const searched =
    inRelease.fixed + inRelease.affected > 0
      ? await Promise.all([
          workItemsIn(release.id, "app").catch(() => null),
          workItemsIn(release.id, "user").catch(() => null),
        ]).then(([app, user]) =>
          app === null || user === null ? null : Math.max(app, user),
        )
      : null;
  if (releaseHeld(inRelease, searched)) return "in-use";
  // As the admin first; a Jira admin who isn't a space admin can't delete a release, so then as the app, which the
  // space's apps role lets (domain/sample.ts releaseDeleted; production, 20 Nov 2026).
  const remove = (who: "user" | "app") =>
    (who === "app" ? api.asApp() : api.asUser()).requestJira(
      route`/rest/api/3/version/${release.id}/removeAndSwap`,
      { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({}) },
    );
  const asAdmin = (await remove("user")).status;
  const first = releaseDeleted(asAdmin, null);
  if (first !== "again-as-app") return first;
  const outcome = releaseDeleted(asAdmin, (await remove("app")).status);
  return outcome === "again-as-app" ? "refused" : outcome;
}

export async function canCreateIn(target: Target): Promise<boolean> {
  if (!(await setupPorts.project(target.projectKey))) return false;
  const types = await setupPorts.workTypes(target.projectKey);
  return !!types?.some((t) => t.id === target.issueTypeId);
}

export const samplePorts: SamplePorts = {
  events: () => ({
    watch: watchEvent as unknown as WatchEvent,
    check: checkEvent as unknown as CheckEvent,
    recheck: recheckEvent as unknown as CheckEvent,
  }),
  applyPorts,
  readState: async () => {
    const value = await kvs.get(keys.sampleLoaded);
    return isState(value) ? value : null;
  },
  writeState: async (state) => kvs.set(keys.sampleLoaded, state),
  deleteState: async () => kvs.delete(keys.sampleLoaded),
  claim: async () => {
    try {
      // A step makes a few Jira calls; two minutes covers a slow one, and a crashed step frees itself.
      await kvs.set(keys.sampleClaim, 1, {
        ttl: { value: 120, unit: "SECONDS" },
        keyPolicy: "FAIL_IF_EXISTS",
      });
      return true;
    } catch (error) {
      if (isKeyConflict(error)) return false;
      throw error;
    }
  },
  release: async () => kvs.delete(keys.sampleClaim),
  canCreateIn,
  createSampleIssue,
  deleteIssue: (key) => deleteLabelledIssue(key, "[Sample]"),
  projectId,
  releasesFeature,
  setReleasesFeature,
  releaseCount,
  createRelease,
  findRelease,
  planSwitch,
  deleteRelease,
  pause: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  getMigration: entities.getMigration,
  sampleMigrations: migrationsOfRepo,
  checkruns: checkrunsOf,
  putValue: entities.putValue,
  deleteValue: async (key) => kvs.delete(key),
  deleteMigration: async (id) => kvs.entity(MIGRATION).delete(id),
  deleteCheckrun: async (key) => kvs.entity(CHECKRUN).delete(key),
  nowMs: () => Date.now(),
};

// ---- Retiring models ---------------------------------------------------------------------------------------------

/** The newest 200 rows, two pages of 100: a query page holds at most 100 (a limit of 200 is refused). */
async function newestMigrations(): Promise<MigrationRow[]> {
  const rows: MigrationRow[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 2; page += 1) {
    let query = kvs
      .entity<MigrationRow>(MIGRATION)
      .query()
      .index("by-updated")
      .sort(Sort.DESC)
      .limit(100);
    if (cursor) query = query.cursor(cursor);
    const result = await query.getMany();
    for (const item of result.results) rows.push(item.value);
    cursor = result.nextCursor;
    if (!cursor) break;
  }
  return rows;
}

/**
 * The keys among these the user can browse, each with its key today: bulk fetch as the user leaves out the rest (at
 * most 100 per call). A moved work item answers bulk fetch under its new key, so the stored key is missing from the
 * answer; up to 10 such keys are read one by one, as the user, which follows the move (red team, 11 Nov 2026).
 */
async function visibleIssues(
  issueKeys: string[],
): Promise<Map<string, string>> {
  const visible = new Map<string, string>();
  const missing: string[] = [];
  for (let i = 0; i < issueKeys.length && i < 200; i += 100) {
    const batch = issueKeys.slice(i, i + 100);
    // A read sent as POST, so sent again on a 503 (adapters/jira.ts): the tab fails without it.
    const response = await jira.requestAs(
      "user",
      route`/rest/api/3/issue/bulkfetch`,
      {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ issueIdsOrKeys: batch, fields: ["summary"] }),
      },
      true,
    );
    if (!response.ok) throw new jira.JiraError("bulk fetch", response.status);
    const body = (await response.json()) as { issues?: { key?: unknown }[] };
    // A moved work item answers with its new key; the stored one is what the row holds.
    const answered = new Set(
      (body.issues ?? [])
        .map((issue) => issue.key)
        .filter((k): k is string => typeof k === "string"),
    );
    for (const key of batch)
      if (answered.has(key)) visible.set(key, key);
      else missing.push(key);
  }
  // In parallel: a viewer who can't browse many of them would otherwise wait on each 404 in turn.
  const followed = await Promise.all(
    missing.slice(0, 10).map(async (key) => {
      const response = await api
        .asUser()
        .requestJira(route`/rest/api/3/issue/${key}?fields=summary`, {
          headers: { Accept: "application/json" },
        });
      if (!response.ok) return null; // Deleted, or the user can't browse it: left out, as before.
      const now = ((await response.json()) as { key?: unknown }).key;
      return typeof now === "string" ? ([key, now] as const) : null;
    }),
  );
  for (const pair of followed) if (pair) visible.set(pair[0], pair[1]);
  return visible;
}

export const retiringPorts: RetiringPorts = {
  migrations: newestMigrations,
  visibleIssues,
  isAdmin: () => setupPorts.isAdmin(),
  releases: panelPorts.releases,
  owner: panelPorts.owner,
  lateSwitch: (row, nowMs, releases) =>
    lateSwitchOf(panelPorts, row, nowMs, releases),
  storedKeys: panelPorts.storedKeys,
  nowMs: () => Date.now(),
};
