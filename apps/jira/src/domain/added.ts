// "Add a model your team calls" (release B; QUALITY_REVIEW_4, C-02): a Jira admin types a model ID, and Modelpin
// looks it up in its copy of Modelpin's registry (registry.ts) and tracks it in the default space, against that
// space's releases, with no pipeline. A model inside its notice window (deprecated, retired, or retiring within 90
// days) gets a work item as a scan's would: the dated title, the due date and the facts. One with no date in sight is
// tracked without one. Pure behind ports; the admin check is the resolver's.

import { watchDescription } from "./adf";
import { ensureWorkItem, type ApplyPorts, type WorkItemPorts } from "./apply";
import { ADDED_PREFIX, isAddedRepo } from "./copy";
import { keys } from "./keys";
import {
  newRow,
  watchSummary,
  withWatchFacts,
  type MigrationRow,
} from "./migration";
import { viewerToday } from "./panel";
import type { WatchModel } from "@modelpin/contract";
import { registryModel } from "./registry";

export { isAddedRepo };

/** The repository key of the models added in a space: one migration per space and model (keys.migrationId). */
export function addedRepoKey(projectKey: string): string {
  return `${ADDED_PREFIX}${projectKey}`;
}

/** A model ID as vendors write them: letters, digits and . _ : / @ -, at most 100 characters, no spaces. */
export const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,99}$/;

export interface AddTarget {
  projectKey: string;
  projectName: string;
  issueTypeId: string;
  issueTypeName: string;
}

export type AddPorts = WorkItemPorts &
  Pick<ApplyPorts, "getMigration"> & {
    /** Setup's default space and work type, else the first the admin can use (the sample's rule). */
    defaultTarget(): Promise<AddTarget | null>;
    /** Holds the migration while it's added; false when another add holds it. Atomic (the create marker is a read,
     *  then a write, so two adds at once could both create: code review of release B, 19 Nov 2026). */
    claimAdd(migrationId: string): Promise<boolean>;
    releaseAdd(migrationId: string): Promise<void>;
    /** True only when Jira says the work item doesn't exist (404); any other answer keeps it. */
    workItemGone(issueKey: string): Promise<boolean>;
  };

export type AddResult =
  | {
      ok: true;
      /** "already": the space tracks this model already; its work item is opened now if it was refused before.
       *  "resumed": a Jira admin had stopped tracking it (stopTracking), and it's tracked again. */
      status: "added" | "already" | "resumed";
      model: string;
      /** yyyy-mm-dd, or null when no date is published. */
      retires: string | null;
      daysLeft: number | null;
      /** Inside its notice window, so it gets a work item. */
      affected: boolean;
      /** Its status today, read as Modelpin reads it (registry.ts): why a model with no date got a work item. */
      vendorStatus: "active" | "deprecated" | "retired" | null;
      /** Null when it gets none, or Jira refused it (Setup's Health says why). */
      issueKey: string | null;
      projectName: string;
      /** The successor the vendor names, if any (registry.ts). */
      successor?: string | null;
    }
  | {
      ok: false;
      /** "busy": another add of the same model in the same space is running now; nothing was done. */
      error: "invalid" | "not-in-registry" | "no-space" | "busy";
    };

export async function addModel(
  ports: AddPorts,
  payload: unknown,
): Promise<AddResult> {
  const args = payload as
    { model?: unknown; today?: unknown } | null | undefined;
  const raw = args?.model;
  const input = typeof raw === "string" ? raw.trim() : "";
  if (!MODEL_ID.test(input)) return { ok: false, error: "invalid" };
  const now = ports.nowMs();
  // Days left, retired or not, and the title's date follow the viewer's calendar, as the Models table's do; stored
  // times stay the server's clock.
  const day = Date.parse(`${viewerToday(now, args?.today)}T12:00:00Z`);
  const model = registryModel(input, day);
  // Nothing to track without a date or a status: the admin hears so, and nothing is stored.
  if (!model.known) return { ok: false, error: "not-in-registry" };
  const target = await ports.defaultTarget();
  if (!target) return { ok: false, error: "no-space" };
  const repoKey = addedRepoKey(target.projectKey);
  const id = keys.migrationId(repoKey, model.id);
  if (!(await ports.claimAdd(id))) return { ok: false, error: "busy" };
  try {
    return await track(ports, id, repoKey, model, target, now, day);
  } finally {
    await ports.releaseAdd(id);
  }
}

/**
 * The daily date check (datecheck.ts, release C): an added model that came into its notice window since it was added
 * gets its work item now, as an add would have opened it, in its space with Setup's work type. Unchanged when it's
 * still outside the window, already has one, or has no space.
 */
export async function openAddedWorkItem(
  ports: WorkItemPorts & Pick<ApplyPorts, "putMigration">,
  id: string,
  row: MigrationRow,
  issueTypeId: string,
): Promise<MigrationRow> {
  if (row.issueKey || !row.projectKey || row.sample) return row;
  const now = ports.nowMs();
  const model = registryModel(row.currentModel, now);
  if (!model.known || !model.affected) return row;
  const current = withWatchFacts(row, model, now);
  await ports.putMigration(id, current);
  return ensureWorkItem(
    ports,
    id,
    current,
    watchSummary(row.repoKey, model, now),
    watchDescription(row.repoKey, model, now),
    model.retired_at ?? undefined,
    { projectKey: row.projectKey, issueTypeId },
  );
}

/** A space key as Jira writes them: an upper-case letter, then upper-case letters, digits or underscores. */
const SPACE_KEY = /^[A-Z][A-Z0-9_]{0,9}$/;

export type StopPorts = Pick<
  AddPorts,
  "getMigration" | "putMigration" | "claimAdd" | "releaseAdd" | "nowMs"
>;

export type StopResult =
  | { ok: true; model: string; issueKey: string | null }
  | { ok: false; error: "invalid" | "not-found" | "busy" };

/**
 * Stops tracking a model a Jira admin added (overnight 19 Nov 2026: one couldn't be removed). It's marked no longer
 * used, as a model a repository stops calling is: it leaves the grid and the list (Show models no longer used shows
 * it), its work item stays in Jira untouched, and adding it again tracks it on the same work item. Only the row of
 * that model added in that space is reached: a pipeline's or a scan's row of the same model has its own id.
 */
export async function stopTracking(
  ports: StopPorts,
  payload: unknown,
): Promise<StopResult> {
  const args = payload as { model?: unknown; space?: unknown } | null;
  const model = typeof args?.model === "string" ? args.model.trim() : "";
  const space = typeof args?.space === "string" ? args.space : "";
  if (!MODEL_ID.test(model) || !SPACE_KEY.test(space))
    return { ok: false, error: "invalid" };
  const repoKey = addedRepoKey(space);
  const id = keys.migrationId(repoKey, model);
  if (!(await ports.claimAdd(id))) return { ok: false, error: "busy" };
  try {
    const row = await ports.getMigration(id);
    if (!row || row.repoKey !== repoKey || row.sample)
      return { ok: false, error: "not-found" };
    if (row.state !== "resolved")
      await ports.putMigration(id, {
        ...row,
        state: "resolved",
        updatedAt: ports.nowMs(),
      });
    return {
      ok: true,
      model: row.currentModel,
      issueKey: row.issueKey ?? null,
    };
  } finally {
    await ports.releaseAdd(id);
  }
}

async function track(
  ports: AddPorts,
  id: string,
  repoKey: string,
  model: WatchModel,
  target: AddTarget,
  now: number,
  day: number,
): Promise<AddResult> {
  const found = await ports.getMigration(id);
  // A work item deleted in Jira (the stop message says that's fine) is forgotten, so a new one opens if it's due and
  // the row isn't left tracked but hidden behind a key nobody can see (review of dd7e251, 19 Nov 2026).
  const stored =
    found?.issueKey && (await ports.workItemGone(found.issueKey))
      ? { ...found, issueKey: undefined }
      : found;
  let row: MigrationRow = withWatchFacts(
    stored ?? {
      ...newRow(repoKey, model.id, false, now),
      // The space is known before any work item, so the Models table can plan against its releases at once.
      projectKey: target.projectKey,
    },
    model,
    now,
  );
  await ports.putMigration(id, row);
  if (model.affected && !row.issueKey)
    row = await ensureWorkItem(
      ports,
      id,
      row,
      watchSummary(repoKey, model, day),
      watchDescription(repoKey, model, day),
      model.retired_at ?? undefined,
      { projectKey: target.projectKey, issueTypeId: target.issueTypeId },
    );
  return {
    ok: true,
    status: !stored
      ? "added"
      : stored.state === "resolved"
        ? "resumed"
        : "already",
    model: model.id,
    retires: model.retired_at,
    daysLeft: model.days_remaining,
    affected: model.affected,
    vendorStatus: model.effective_status,
    issueKey: row.issueKey ?? null,
    projectName: target.projectName,
    successor: model.replacement_id ?? null,
  };
}
