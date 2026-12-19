// Release C (QUALITY_REVIEW_4, C-13): the plan, watched. A product trigger on release changes (created, updated,
// released, unreleased, deleted; the app's own changes left out) plans each tracked model in that space again with
// the grid's own rule (grid.ts nextStepText). When the plan differs from the one Modelpin last saw, one comment on the
// model's work item mentions the owner and says the new plan: "a change to the release v2.3 in KAN changed the plan
// for gpt-4o …". What's kept of a plan is a hash of its step, never a release's name or date; the Retiring models
// tab's read and the daily date check record it (`event` null), so there's a plan to compare with. Only models whose
// date is still ahead: once retired, the step is "ship now" whatever the releases say. Pure behind ports.

import { createHash } from "crypto";
import { doc, mention, paragraph, text, type Doc, type Node } from "./adf";
import { commentOnce, type CommentPorts } from "./apply";
import type { Owner } from "./context";
import { displayDate, isAddedRepo, repoName } from "./copy";
import { ownReleases, type Release } from "./deadline";
import { nextStepText, type GridInput } from "./grid";
import { keys } from "./keys";
import { isLiveRepo, originNote } from "./live";
import type { MigrationRow } from "./migration";

export type PlanWatchPorts = CommentPorts & {
  /** The space key of a project id (the event names the id); null when it can't be read. */
  projectKeyOf(projectId: string): Promise<string | null>;
  /** The newest tracked migrations, with their ids. */
  migrations(): Promise<{ id: string; row: MigrationRow }[]>;
  /** The space's versions, as the app; null when they can't be read. */
  releases(projectKey: string): Promise<Release[] | null>;
  owner(
    projectKey: string,
    componentName: string | null,
  ): Promise<Owner | null>;
  getPlan(migrationId: string): Promise<PlanSeen | undefined>;
  setPlan(migrationId: string, value: PlanSeen): Promise<void>;
  /** Holds a migration's plan for a minute while one release change comments on it: false when another holds it. */
  claimPlan(migrationId: string): Promise<boolean>;
  releasePlan(migrationId: string): Promise<void>;
};

/** What Modelpin keeps of a plan it saw: a hash of the step, and the work item it was for. */
export interface PlanSeen {
  hash: string;
  issueKey: string;
}

export interface ReleaseEvent {
  projectId: string;
  version: { name?: string };
  kind: "created" | "updated" | "released" | "unreleased" | "deleted";
}

/** The first 32 hex characters of SHA-256 of the step: equal steps, equal hashes; nothing readable kept. */
export function planHash(step: string): string {
  return createHash("sha256").update(step, "utf8").digest("hex").slice(0, 32);
}

const DAY_MS = 86_400_000;
/** Comments one release change may post (forge-verifier, 19 Nov 2026: a product trigger has 25 seconds). */
export const PLAN_COMMENTS_PER_EVENT = 5;

function inScope(row: MigrationRow, today: string): boolean {
  return (
    row.state !== "resolved" &&
    !!row.retiredAt &&
    row.registryKnown !== false &&
    !row.scan &&
    !!row.issueKey &&
    !!row.projectKey &&
    // Only while the date is ahead: a retired model ships now whatever the releases say.
    Math.round((Date.parse(row.retiredAt) - Date.parse(today)) / DAY_MS) > 0
  );
}

/** The model's step against its space's releases (the sample's against its own [Sample] releases). */
export function planStep(
  row: MigrationRow,
  releases: Release[],
  today: string,
): string {
  const input: GridInput = {
    model: row.currentModel,
    repository: repoName(row.repoKey),
    workItem: row.issueKey ?? null,
    sample: row.sample,
    origin: row.sample
      ? null
      : isLiveRepo(row.repoKey)
        ? "live"
        : isAddedRepo(row.repoKey)
          ? "added"
          : null,
    retiredAt: row.retiredAt!,
    space: row.projectKey ?? null,
    releases: row.sample
      ? releases.filter((r) => r.sample)
      : ownReleases(releases),
    releasesLabel: `Releases in ${row.projectKey}`,
    late: null,
    lateUnread: false,
  };
  return nextStepText(input, today);
}

function ownerText(owner: Owner, row: MigrationRow, space: string): string {
  return owner.source === "component"
    ? `component lead of ${repoName(row.repoKey)}`
    : `space lead of ${space}`;
}

export function planComment(input: {
  row: MigrationRow;
  space: string;
  owner: Owner | null;
  ownerUnread: boolean;
  event: ReleaseEvent;
  step: string;
}): Doc {
  const { row, space, owner, ownerUnread, event, step } = input;
  const name = event.version.name
    ? `the release ${event.version.name}`
    : "a release";
  const what = `${event.kind === "deleted" ? `deleting ${name}` : `a change to ${name}`} in ${space} changed the plan for ${row.currentModel}, which retires on ${displayDate(row.retiredAt!)}.`;
  const first: Node[] = originNote(row);
  if (owner)
    first.push(
      mention(owner.accountId),
      text(` (${ownerText(owner, row, space)}): ${what}`),
    );
  else
    first.push(
      text(
        `${what.charAt(0).toUpperCase()}${what.slice(1)} ${ownerUnread ? `Modelpin couldn't read the component lead or space lead in ${space}, so nobody is mentioned.` : `No component lead or space lead was found in ${space}, so nobody is mentioned. A space admin can set one.`}`,
      ),
    );
  return doc(
    paragraph(...first),
    paragraph(text(step)),
    paragraph(
      text(
        "From Modelpin's release watch, which posts when a change to a release in this space changes a tracked model's plan.",
      ),
    ),
  );
}

/**
 * With an event: plans the models in its space again, comments where the plan changed, and records each plan. With
 * none (`event` null): records the plan of every tracked model, comments on nothing. `today` is the UTC day.
 */
export async function watchPlans(
  ports: PlanWatchPorts,
  event: ReleaseEvent | null,
  today: string,
  /** The tab's read: only records a plan with none yet, so it can't take the change a release event is about to
   *  compare with (audit 21 Nov 2026, D1). The daily run, without it, keeps every record current. */
  { seedOnly = false }: { seedOnly?: boolean } = {},
): Promise<{
  commented: string[];
  recorded: number;
  more: number;
  /** For the logs, counts only: whether the event's space was found, the models read, the ones whose releases weren't. */
  space: boolean;
  considered: number;
  unread: number;
  /** Models whose comment or record failed (Jira or storage); the others carry on. */
  failed: number;
}> {
  const answer = {
    commented: [] as string[],
    recorded: 0,
    more: 0,
    space: true,
    considered: 0,
    unread: 0,
    failed: 0,
  };
  const space = event ? await ports.projectKeyOf(event.projectId) : null;
  if (event && !space) return { ...answer, space: false };
  const tracked = (await ports.migrations()).filter(
    ({ row }) =>
      inScope(row, today) && (space === null || row.projectKey === space),
  );
  answer.considered = tracked.length;
  const releases = new Map<string, Promise<Release[] | null>>();
  // The tab's read seeds only missing records: every record is read first, all at once, so the tab spends no release
  // read and no waiting on a model already recorded (audit 21 Nov 2026, D1; code review, 21 Nov).
  const todo = seedOnly
    ? (
        await Promise.all(
          tracked.map(async (t) =>
            (await ports.getPlan(t.id).catch(() => null)) === undefined
              ? t
              : null,
          ),
        )
      ).filter((t): t is (typeof tracked)[number] => t !== null)
    : tracked;
  // The key of a comment about one plan, and its marker: cleared when the plan moves on, so a return is told again.
  const commentKeyOf = (id: string, issueKey: string, hash: string) =>
    createHash("sha256")
      .update(`plan|${id}|${issueKey}|${hash}`, "utf8")
      .digest("hex");
  const markerOf = (id: string, issueKey: string, hash: string) =>
    keys.comment(commentKeyOf(id, issueKey, hash));
  for (const { id, row } of todo) {
    // One model's failure (Jira or storage) leaves the others watched (code review, 21 Nov 2026).
    try {
      const key = row.projectKey!;
      if (!releases.has(key))
        releases.set(
          key,
          ports.releases(key).catch(() => null),
        );
      const read = await releases.get(key)!;
      // Nothing read, nothing known: neither a comment nor a record that could later compare wrongly.
      if (!read) {
        answer.unread += 1;
        continue;
      }
      const step = planStep(row, read, today);
      const hash = planHash(step);
      const issueKey = row.issueKey!;
      const seen = await ports.getPlan(id);
      if (seen?.hash === hash && seen.issueKey === issueKey) continue;
      if (seedOnly && seen) continue;
      if (event && seen && seen.issueKey === issueKey) {
        // At most a few a change, so the trigger ends within its 25 seconds; the rest keep their old record.
        if (answer.commented.length >= PLAN_COMMENTS_PER_EVENT) {
          answer.more += 1;
          continue;
        }
        // Two release changes at once (Load sample creates two releases) would both see the old plan and both post the
        // same comment: one holds the migration, and reads the record again once it does (audit 21 Nov 2026, B4).
        if (!(await ports.claimPlan(id))) continue;
        try {
          const now = await ports.getPlan(id);
          if (now?.hash === hash && now.issueKey === issueKey) continue;
          const component = isAddedRepo(row.repoKey)
            ? null
            : repoName(row.repoKey);
          const owner = await ports
            .owner(key, component)
            .then((o) => ({ owner: o, failed: false }))
            .catch(() => ({ owner: null, failed: true }));
          const commentKey = commentKeyOf(id, issueKey, hash);
          // A plan that comes back after moving away is a new change to tell (code review, 21 Nov 2026).
          await ports
            .deleteMarker(markerOf(id, issueKey, now?.hash ?? seen.hash))
            .catch(() => undefined);
          const posted = await commentOnce(
            ports,
            issueKey,
            commentKey,
            planComment({
              row,
              space: key,
              owner: owner.owner,
              ownerUnread: owner.failed,
              event,
              step,
            }),
          );
          if (posted === "posted") answer.commented.push(issueKey);
          await ports.setPlan(id, { hash, issueKey });
          answer.recorded += 1;
        } finally {
          await ports.releasePlan(id).catch(() => undefined);
        }
        continue;
      }
      if (seen && seen.issueKey === issueKey && seen.hash !== hash)
        await ports
          .deleteMarker(markerOf(id, issueKey, seen.hash))
          .catch(() => undefined);
      await ports.setPlan(id, { hash, issueKey });
      answer.recorded += 1;
    } catch {
      answer.failed += 1;
    }
  }
  return answer;
}
