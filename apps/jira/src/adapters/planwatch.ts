// The release watch's ports (domain/planwatch.ts; release C, C-13). Jira is read as the app: the product trigger runs
// with no user, and the tab's and the date check's records must compare with the trigger's like for like.

import api, { route } from "@forge/api";
import { kvs } from "@forge/kvs";
import { asHealth, withNote } from "../domain/health";
import { keys } from "../domain/keys";
import type { PlanSeen, PlanWatchPorts } from "../domain/planwatch";
import * as entities from "./entities";
import * as jira from "./jira";
import { appOwner, appReleases } from "./panel";
import { isKeyConflict, readHealth, writeHealth } from "./storage";

async function projectKeyOf(projectId: string): Promise<string | null> {
  if (!/^\d{1,18}$/.test(projectId)) return null;
  const response = await api
    .asApp()
    .requestJira(route`/rest/api/3/project/${projectId}`, {
      headers: { Accept: "application/json" },
    });
  if (!response.ok) return null;
  const key = ((await response.json()) as { key?: unknown }).key;
  return typeof key === "string" && /^[A-Z][A-Z0-9_]+$/.test(key) ? key : null;
}

function asPlan(value: unknown): PlanSeen | undefined {
  const v = value as Partial<PlanSeen> | null | undefined;
  return v &&
    typeof v.hash === "string" &&
    /^[0-9a-f]{32}$/.test(v.hash) &&
    typeof v.issueKey === "string"
    ? { hash: v.hash, issueKey: v.issueKey }
    : undefined;
}

export const planWatchPorts: PlanWatchPorts = {
  projectKeyOf,
  migrations: entities.newestMigrations,
  releases: appReleases,
  owner: appOwner,
  getPlan: async (id) => asPlan(await kvs.get(keys.plan(id))),
  setPlan: async (id, value) => {
    await kvs.set(keys.plan(id), value);
  },
  claimPlan: async (id) => {
    try {
      await kvs.set(keys.planClaim(id), 1, {
        ttl: { unit: "MINUTES", value: 1 },
        keyPolicy: "FAIL_IF_EXISTS",
      });
      return true;
    } catch (error) {
      if (isKeyConflict(error)) return false;
      throw error;
    }
  },
  releasePlan: async (id) => {
    await kvs.delete(keys.planClaim(id));
  },
  getMarker: entities.getMarker,
  setMarker: entities.setMarker,
  deleteMarker: entities.deleteMarker,
  findComment: jira.findComment,
  addComment: jira.addComment,
  note: async (reason, detail) => {
    try {
      await writeHealth(
        withNote(asHealth(await readHealth()), reason, Date.now(), detail),
      );
    } catch {
      // Health is best effort.
    }
  },
  nowMs: () => Date.now(),
};
