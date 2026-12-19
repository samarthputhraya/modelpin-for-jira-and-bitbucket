// "Move SUP-4 to v2.3" (QUALITY_REVIEW section 7; DESIGN_SPEC 3.3): from the "Planned after retirement" warning,
// the viewer moves the switch work item's fix version from the release after retirement to the last release before
// it. Pure behind ports, like the decision.
//
// Everything is worked out again on the server, as the viewer, at the moment of the move: the migration comes from
// the module's context; the switch work item must be one the latest check named; the release to move to must still
// be the one the viewer confirmed. Jira edits the work item as the viewer (Edit issues), so its history shows who
// moved it. Only fix versions dated on or after the retirement are removed; any other fix version stays.
//
// Sample data moves only within its own plan (3.0.0): the switch work item its load created, between the [Sample]
// releases its load created in the space, named by the ids it stored. A sample with the bundled example plan has no
// such version, so nothing is moved ("sample").

import type { StoredKeys } from "./context";
import {
  mustShipRelease,
  ownReleases,
  type Release,
  type SwitchItem,
} from "./deadline";
import {
  belongsTo,
  findMigration,
  ISSUE_KEY,
  type LookupPorts,
} from "./lookup";
import { isLiveRepo } from "./live";
import type { RunRecord } from "./panel";
import { viewerToday } from "./panel";
import { sampleReleases, sampleSwitchPlan } from "./sample";

export interface MovePorts extends LookupPorts {
  runRecord(runKey: string): Promise<RunRecord | null>;
  /** What the sample loader stored for a sample migration: its switch work item and release ids. */
  storedKeys(migrationId: string): Promise<StoredKeys | null>;
  /** The space's versions with their ids, read as the user; null when they can't be read. */
  releases(projectKey: string): Promise<Release[] | null>;
  /** A work item's fix versions with their ids, read as the user; null when they can't browse it. */
  fixVersions(issueKey: string): Promise<SwitchItem | null>;
  /** Whether the user has Edit issues on the work item (GET mypermissions, as the user). */
  canEdit(issueKey: string): Promise<boolean>;
  /** Edits the work item's fix versions as the user: removes `remove`, then adds `add` when it isn't null. */
  setFixVersions(
    issueKey: string,
    remove: string[],
    add: string | null,
  ): Promise<
    "done" | "forbidden" | "rejected" | "conflict" | "gone" | "failed"
  >;
  nowMs(): number;
}

export interface MoveInput {
  issueKey?: unknown;
  to?: unknown;
  today?: unknown;
}

export type MoveError =
  | "invalid"
  | "no-access"
  | "not-migration"
  | "sample"
  | "not-switch"
  | "no-release"
  | "changed"
  | "not-late"
  | "cannot-edit"
  | "rejected"
  | "conflict"
  | "failed";

export type MoveResult =
  | { ok: true; issueKey: string; to: string; already: boolean }
  | { ok: false; error: MoveError };

const VERSION_NAME = /^.{1,255}$/s;

export async function moveSwitch(
  ports: MovePorts,
  migrationIssueKey: unknown,
  input: MoveInput | null | undefined,
): Promise<MoveResult> {
  const switchKey = input?.issueKey;
  const to = input?.to;
  if (
    typeof switchKey !== "string" ||
    !ISSUE_KEY.test(switchKey) ||
    typeof to !== "string" ||
    !VERSION_NAME.test(to)
  )
    return { ok: false, error: "invalid" };

  const found = await findMigration(ports, migrationIssueKey);
  if (!found.ok) return found;
  const row = found.row;
  // A sample moves only between the releases its load created; with the example plan there are none.
  const sample = row.sample ? await ports.storedKeys(found.id) : null;
  const sampleIds = sample?.releaseIds;
  if (row.sample && !sampleIds?.length) return { ok: false, error: "sample" };
  const projectKey = row.projectKey;
  const retiredAt = row.retiredAt;
  if (!projectKey || !retiredAt || !/^\d{4}-\d{2}-\d{2}$/.test(retiredAt))
    return { ok: false, error: "no-release" };

  // Only a switch work item the latest check named (for a sample, the one its load created), in the migration's
  // space, as the panel lists them.
  const stored =
    !row.sample && row.latestRunKey
      ? await ports.runRecord(row.latestRunKey)
      : null;
  // Only the record of this migration's own repository and model names its switch work (security review, 10 Nov).
  const latest = stored && belongsTo(stored, row) ? stored : null;
  // Never from the live demo's run: its keys are the shared demo repository's, never this site's (audit 16 Nov, D3-7).
  const named = (
    row.sample
      ? (sample?.switchKeys ?? [])
      : isLiveRepo(row.repoKey)
        ? []
        : (latest?.source.jira_keys ?? [])
  )
    .filter((k) => k.startsWith(`${projectKey}-`) && ISSUE_KEY.test(k))
    .slice(0, 3);
  if (!named.includes(switchKey)) return { ok: false, error: "not-switch" };

  const today = viewerToday(ports.nowMs(), input?.today);
  if (retiredAt < today) return { ok: false, error: "no-release" };
  const read = await ports.releases(projectKey);
  const releases = row.sample
    ? sampleReleases(sampleIds, read)
    : read && ownReleases(read);
  if (!releases) return { ok: false, error: "no-release" };
  const target = mustShipRelease(releases, retiredAt, today);
  if (!target?.id) return { ok: false, error: "no-release" };
  // The viewer confirmed a release by name; if the plan changed since, they confirm again.
  if (target.name !== to) return { ok: false, error: "changed" };

  const fixed = await ports.fixVersions(switchKey);
  if (!fixed) return { ok: false, error: "no-access" };
  // A sample's switch work item is read only among the sample's releases, as the panel shows it.
  const item = row.sample ? sampleSwitchPlan(sampleIds, fixed) : fixed;
  const late = item.fixVersions.filter(
    (v) => v.releaseDate !== null && v.releaseDate >= retiredAt,
  );
  const has = item.fixVersions.some((v) => v.id === target.id);
  // Already moved (by this action, a retry, or by hand): nothing to change.
  if (late.length === 0)
    return has
      ? { ok: true, issueKey: switchKey, to, already: true }
      : { ok: false, error: "not-late" };
  const lateIds = late
    .map((v) => v.id)
    .filter((id): id is string => typeof id === "string");
  if (lateIds.length !== late.length) return { ok: false, error: "failed" };

  if (!(await ports.canEdit(switchKey)))
    return { ok: false, error: "cannot-edit" };
  const done = await ports.setFixVersions(
    switchKey,
    lateIds,
    has ? null : target.id,
  );
  if (done === "done")
    return { ok: true, issueKey: switchKey, to, already: false };
  if (done === "forbidden") return { ok: false, error: "cannot-edit" };
  if (done === "rejected") return { ok: false, error: "rejected" };
  if (done === "gone") return { ok: false, error: "no-access" };
  if (done === "conflict") return { ok: false, error: "conflict" };
  return { ok: false, error: "failed" };
}
