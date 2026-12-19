// The daily date check's ports (domain/datecheck.ts; release C, C-06). Jira is read and written as the app: the
// scheduled trigger runs with no user, and the button's run says the same as the schedule's. The last run's record
// (when, by whom: the schedule or a Jira admin, and counts; no names or model IDs) is kept for the tab and Health.

import { kvs } from "@forge/kvs";
import { openAddedWorkItem } from "../domain/added";
import type { DateCheckPorts, DateCheckRun } from "../domain/datecheck";
import { asHealth, withNote } from "../domain/health";
import { keys } from "../domain/keys";
import * as entities from "./entities";
import * as jira from "./jira";
import { appOwner, appOwnerId, appReleases, decisionRecord } from "./panel";
import {
  claimAdd,
  isKeyConflict,
  readConfig,
  readHealth,
  releaseAdd,
  writeHealth,
} from "./storage";

/** Longer than the scheduled run's 300 seconds, so a run in progress is never overtaken. */
const CLAIM_TTL = { unit: "MINUTES", value: 6 } as const;

async function note(reason: string, detail?: string): Promise<void> {
  try {
    await writeHealth(
      withNote(asHealth(await readHealth()), reason, Date.now(), detail),
    );
  } catch {
    // Health is best effort.
  }
}

export function dateCheckPorts(): DateCheckPorts {
  const workItemPorts = {
    getMigration: entities.getMigration,
    putMigration: entities.putMigration,
    getMarker: entities.getMarker,
    setMarker: entities.setMarker,
    deleteMarker: entities.deleteMarker,
    findCreatedIssue: jira.findCreatedIssue,
    settable: jira.settable,
    owner: appOwnerId,
    createIssue: jira.createIssue,
    // An added model's space is its own; a repository's mapping never applies to it.
    target: async () => null,
    note,
    nowMs: () => Date.now(),
  };
  return {
    migrations: entities.newestMigrations,
    releases: appReleases,
    owner: appOwner,
    decision: decisionRecord,
    getMarker: entities.getMarker,
    setMarker: entities.setMarker,
    deleteMarker: entities.deleteMarker,
    findComment: jira.findComment,
    addComment: jira.addComment,
    refreshRetired: jira.refreshRetired,
    note,
    nowMs: () => Date.now(),
    // Setup's work type for the default space; an added model in another space waits for "add it again".
    openAdded: async (id, row) => {
      const config = await readConfig();
      if (
        config.defaultProjectKey !== row.projectKey ||
        !config.defaultIssueTypeId
      )
        return row;
      // An admin's add or stop holds the same claim (domain/added.ts), so the two can't both open a work item, and
      // the row is read again once it's held (code review, 21 Nov 2026).
      if (!(await claimAdd(id))) return row;
      try {
        const current = (await entities.getMigration(id)) ?? row;
        // Stopped while this run waited: it stays stopped, with no work item.
        if (current.state === "resolved") return current;
        return await openAddedWorkItem(
          workItemPorts,
          id,
          current,
          config.defaultIssueTypeId,
        );
      } finally {
        await releaseAdd(id).catch(() => undefined);
      }
    },
    writeLast: async (run) => {
      await kvs.set(keys.dateCheckLast, run);
    },
    readLast: () => readLastDateCheck(),
    claimRun: async () => {
      try {
        await kvs.set(keys.dateCheckClaim, 1, {
          ttl: CLAIM_TTL,
          keyPolicy: "FAIL_IF_EXISTS",
        });
        return true;
      } catch (error) {
        if (isKeyConflict(error)) return false;
        throw error;
      }
    },
    releaseRun: async () => {
      await kvs.delete(keys.dateCheckClaim);
    },
  };
}

/** The last run's record, or null before the first. */
export async function readLastDateCheck(): Promise<DateCheckRun | null> {
  const value = await kvs.get<DateCheckRun>(keys.dateCheckLast);
  return value &&
    typeof value === "object" &&
    typeof value.at === "number" &&
    (value.by === "schedule" || value.by === "hand")
    ? value
    : null;
}
