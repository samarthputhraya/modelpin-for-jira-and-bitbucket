// Applies one stored event to Jira and app storage (BUILD_BRIEF 7.3). Delivery is at least once, so every step is
// idempotent: work items are created behind a `creating:` marker plus an issue property, comments behind a
// `comment:` marker plus a comment property, links are checked before they are made, and rows are upserts.
// Never transitions a workflow, never changes a field a person set, never links a key from another space.

import type { CheckEvent, ModelpinEvent, WatchEvent } from "@modelpin/contract";
import { createHash } from "crypto";
import {
  checkDescription,
  outcomeLine,
  paragraph,
  resolvedComment,
  text,
  verdictComment,
  watchDescription,
  type Doc,
} from "./adf";
import { isAddedRepo, repoName } from "./copy";
import type { Fill, FillField } from "./fill";
import { keys } from "./keys";
import {
  isLiveRepo,
  liveVariantOf,
  LIVE_SCAN_WORK_ITEMS,
  LIVE_NOTE,
  LIVE_SUMMARY_PREFIX,
  SCAN_SUMMARY_PREFIX,
  withLiveNote,
  withScanNote,
} from "./live";
import { JiraRefused } from "./retry";
import { promptPhrase } from "./variants";
import {
  baseSummary,
  checkrunRow,
  checkSummary,
  knownModel,
  newRow,
  sentAtMs,
  watchSummary,
  withCheckOutcome,
  withWatchFacts,
  type CheckrunRow,
  type MigrationRow,
} from "./migration";

export interface Target {
  projectKey: string;
  issueTypeId: string;
}

export interface Settable {
  duedate: boolean;
  labels: boolean;
  assignee: boolean;
}

export interface CreateRequest {
  target: Target;
  summary: string;
  description: Doc;
  duedate?: string;
  labels?: string[];
  /** The owner's account id, when the create screen has Assignee (BUILD_BRIEF 7.3). */
  assignee?: string;
  migrationId: string;
}

export interface ApplyPorts {
  // App storage
  getMigration(id: string): Promise<MigrationRow | undefined>;
  putMigration(id: string, row: MigrationRow): Promise<void>;
  listMigrations(repoKey: string): Promise<{ id: string; row: MigrationRow }[]>;
  getCheckrun(key: string): Promise<CheckrunRow | undefined>;
  putCheckrun(key: string, row: CheckrunRow): Promise<void>;
  putValue(key: string, value: unknown): Promise<void>;
  getMarker(key: string): Promise<Record<string, unknown> | undefined>;
  setMarker(key: string, value: Record<string, unknown>): Promise<void>;
  deleteMarker(key: string): Promise<void>;
  /** The space and work type for new work items from this repository: its mapping, else Setup's default. */
  target(repoKey: string): Promise<Target | null>;
  /** Where a repository scan's work items go, when this event is one (keys.scanEvent); null otherwise. */
  scanTarget(eventId: string): Promise<Target | null>;
  note(reason: string, detail?: string): Promise<void>;
  // Jira, as the app
  settable(target: Target): Promise<Settable>;
  /**
   * The account id of a new work item's owner, as the app: the lead of the component named after the repository,
   * else the space lead (adapters/panel.ts appOwner); null when there is none. Absent: work items are left unassigned.
   */
  owner?(
    projectKey: string,
    componentName: string | null,
  ): Promise<string | null>;
  createIssue(request: CreateRequest): Promise<string>;
  /**
   * A retirement date learned after a check opened the work item (domain/fill.ts): the due date while it's empty, the
   * dated title while it's the app's undated one, the facts while the description is the check's short one; never a
   * field anyone but an app has changed. Returns the fields it set.
   */
  fillDates?(issueKey: string, fill: Fill): Promise<FillField[]>;
  /**
   * Puts the latest check's outcome first in the work item's description (domain/adf.ts withOutcomeLine), as the app:
   * "kept" when a person has changed the description (Jira's changelog names someone other than the app), "gone"
   * when the work item no longer exists.
   */
  setOutcomeLine?(
    issueKey: string,
    line: string,
    note: string | null,
  ): Promise<"done" | "kept" | "gone">;
  /** A work item in the space created since `sinceMs` whose `modelpin` issue property names the migration. */
  findCreatedIssue(
    projectKey: string,
    sinceMs: number,
    migrationId: string,
  ): Promise<string | null>;
  addComment(issueKey: string, body: Doc, commentKey: string): Promise<string>;
  /** The id of a recent comment on the work item whose `modelpin-run` property holds the key. */
  findComment(issueKey: string, commentKey: string): Promise<string | null>;
  /** The space of each key that exists and the app can see; missing keys are left out. */
  projectsOf(issueKeys: string[]): Promise<Map<string, string>>;
  linkedKeys(issueKey: string): Promise<Set<string>>;
  hasLinkType(name: string): Promise<boolean>;
  link(issueKey: string, otherKey: string): Promise<void>;
  nowMs(): number;
  log(entry: Record<string, unknown>): void;
}

const LINK_TYPE = "Relates";
/** One watch event opens at most this many work items (security review F3: one signed event with 200 affected
 *  models would otherwise open 200). Rows are still stored, and the next watch opens the next ones. */
export const MAX_NEW_WORK_ITEMS_PER_EVENT = 10;
/** One watch event reads at most this many of the pipeline's work items to fill in their dates and facts. */
const MAX_FILLS_PER_EVENT = 10;
const LABELS = ["modelpin", "model-migration"];
/** A redelivered create looks for the work item from one minute before its marker. */
const CREATE_LOOKBACK_MS = 60_000;
/** Jira's search is eventually consistent (seconds to minutes): a create younger than this that the search can't
 *  find yet is retried later, not created again (defect review, 9 Nov 2026). */
const CREATE_SETTLE_MS = 10 * 60_000;

/** Thrown so the platform redelivers the event later; nothing has been written for the step that threw. */
export class RetryLater extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "RetryLater";
  }
}

/** A live demo check's prompt, said in its comment beside the models; null for any other check. */
function livePrompt(event: CheckEvent): string | null {
  const variant = liveVariantOf(event.source);
  return variant ? promptPhrase(variant) : null;
}

/** The first line of a sample work item's description. */
export const SAMPLE_NOTE =
  "Sample data from Modelpin for Jira: real Modelpin results recorded for a demo repository on 9 Nov 2026 and, after a prompt change, on 11 Nov 2026. The releases and the switch work item are examples. A Jira admin can remove the sample in Modelpin, Setup, Sample data.";

function withSampleNote(description: Doc): Doc {
  return {
    ...description,
    content: [paragraph(text(SAMPLE_NOTE)), ...description.content],
  };
}

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * BUILD_BRIEF 7.3: a new work item is assigned to the owner the panel names (the lead of the component named after the
 * repository, else the space lead; an added model has no repository, so the space lead), so it shows in that person's
 * assigned work. Set only when the work item is created, so an assignee a person chose is never changed. When Jira
 * can't say who that is, the work item is created unassigned rather than not at all.
 */
async function newOwner(
  ports: Pick<ApplyPorts, "owner">,
  projectKey: string,
  repoKey: string,
): Promise<string | undefined> {
  if (!ports.owner) return undefined;
  try {
    return (
      (await ports.owner(
        projectKey,
        isAddedRepo(repoKey) ? null : repoName(repoKey),
      )) ?? undefined
    );
  } catch {
    return undefined;
  }
}

/** What opening a migration's work item needs (ensureWorkItem): an event's ports, or an added model's (added.ts). */
export type WorkItemPorts = Pick<
  ApplyPorts,
  | "target"
  | "note"
  | "getMarker"
  | "setMarker"
  | "deleteMarker"
  | "findCreatedIssue"
  | "putMigration"
  | "settable"
  | "owner"
  | "createIssue"
  | "nowMs"
>;

export async function ensureWorkItem(
  ports: WorkItemPorts,
  id: string,
  row: MigrationRow,
  summary: string,
  description: Doc,
  duedate: string | undefined,
  /** Where the admin chose, instead of the repository's mapping: a repository scan's (labelled as the scan's, by the
   *  row's `scan`), or an added model's (domain/added.ts). */
  scanTo?: Target,
): Promise<MigrationRow> {
  if (row.issueKey) return row;
  const target = scanTo ?? (await ports.target(row.repoKey));
  if (!target) {
    await ports.note("no-default-space");
    return row;
  }
  const markerKey = keys.creating(id);
  const marker = await ports.getMarker(markerKey);
  let issueKey: string;
  try {
    if (marker && typeof marker.at === "number") {
      const found = await ports.findCreatedIssue(
        target.projectKey,
        marker.at - CREATE_LOOKBACK_MS,
        id,
      );
      if (found) {
        const recovered = {
          ...row,
          issueKey: found,
          projectKey: target.projectKey,
        };
        await ports.putMigration(id, recovered);
        await ports.deleteMarker(markerKey);
        return recovered;
      }
      // The create may have succeeded and the search not caught up yet: wait rather than create a second one.
      if (ports.nowMs() - marker.at < CREATE_SETTLE_MS)
        throw new RetryLater("create-not-searchable-yet");
    }
    await ports.setMarker(markerKey, { at: ports.nowMs() });
    const settable = await ports.settable(target);
    const leftOut = [
      duedate && !settable.duedate ? "duedate" : "",
      settable.labels ? "" : "labels",
    ].filter(Boolean);
    if (leftOut.length > 0)
      await ports.note("fields-left-out", leftOut.join(","));
    // Sample, live demo and repository scan work items say so in their title and first line, so nobody mistakes
    // them for the team's own work.
    const live = !row.sample && isLiveRepo(row.repoKey);
    const scan = !row.sample && !live && row.scan === true;
    const request: CreateRequest = {
      target,
      summary: row.sample
        ? `[Sample] ${summary}`.slice(0, 250)
        : live
          ? `${LIVE_SUMMARY_PREFIX} ${summary}`.slice(0, 250)
          : scan
            ? `${SCAN_SUMMARY_PREFIX} ${summary}`.slice(0, 250)
            : summary,
      description: row.sample
        ? withSampleNote(description)
        : live
          ? withLiveNote(description)
          : scan
            ? withScanNote(description)
            : description,
      duedate: duedate && settable.duedate ? duedate : undefined,
      labels: settable.labels ? LABELS : undefined,
      assignee: settable.assignee
        ? await newOwner(ports, target.projectKey, row.repoKey)
        : undefined,
      migrationId: id,
    };
    try {
      issueKey = await ports.createIssue(request);
    } catch (error) {
      // Jira answers 400 when the owner can't be assigned work in the space. The work item matters more than its
      // assignee: create it unassigned, and Health says why. Any other refusal is handled below.
      if (
        !(error instanceof JiraRefused) ||
        error.status !== 400 ||
        !request.assignee
      )
        throw error;
      issueKey = await ports.createIssue({ ...request, assignee: undefined });
      await ports.note("assignee-refused", "400");
    }
  } catch (error) {
    if (!(error instanceof JiraRefused)) throw error;
    // Refused means nothing was created: the space was archived, the work type removed, or the create screen
    // needs a field the app doesn't set. The row is still stored by the caller, the rest of the event is applied,
    // and the next event for this migration tries again (defect review, 9 Nov 2026).
    await ports.deleteMarker(markerKey);
    await ports.note("create-refused", String(error.status));
    return row;
  }
  // Store the key before clearing the marker: a crash in between must find the work item, not create another.
  const created = { ...row, issueKey, projectKey: target.projectKey };
  await ports.putMigration(id, created);
  await ports.deleteMarker(markerKey);
  return created;
}

/** What posting one comment once needs: the marker, Jira's comment calls, and Health's note. */
export type CommentPorts = Pick<
  ApplyPorts,
  | "getMarker"
  | "setMarker"
  | "deleteMarker"
  | "findComment"
  | "addComment"
  | "note"
  | "nowMs"
>;

/** "posted", or "gone" when Jira says the work item doesn't exist (404), or "refused" for any other refusal. */
export async function commentOnce(
  ports: CommentPorts,
  issueKey: string,
  commentKey: string,
  body: Doc,
): Promise<"posted" | "gone" | "refused"> {
  try {
    await commentOnceOrRefused(ports, issueKey, commentKey, body);
    return "posted";
  } catch (error) {
    if (!(error instanceof JiraRefused)) throw error;
    // The work item was deleted, the app lost a permission, or it hit the comment limit: note it, keep going.
    await ports.deleteMarker(keys.comment(commentKey));
    await ports.note("comment-refused", String(error.status));
    return error.status === 404 ? "gone" : "refused";
  }
}

async function commentOnceOrRefused(
  ports: CommentPorts,
  issueKey: string,
  commentKey: string,
  body: Doc,
): Promise<void> {
  const markerKey = keys.comment(commentKey);
  const marker = await ports.getMarker(markerKey);
  if (marker?.commentId) return;
  if (marker) {
    const found = await ports.findComment(issueKey, commentKey);
    if (found) {
      await ports.setMarker(markerKey, { commentId: found });
      return;
    }
  }
  await ports.setMarker(markerKey, { pending: true, at: ports.nowMs() });
  const commentId = await ports.addComment(issueKey, body, commentKey);
  await ports.setMarker(markerKey, { commentId });
}

type Applied =
  "applied" | "older-than-last-watch" | "same-model" | "run-key-conflict";

/** Rows first reported before branches were stored count as reported from the usual default branches. */
function resolvesFrom(row: MigrationRow, branch: string | null): boolean {
  if (row.watchBranch) return branch === row.watchBranch;
  return branch === null || branch === "main" || branch === "master";
}

async function applyWatch(
  ports: ApplyPorts,
  event: WatchEvent,
): Promise<Applied> {
  const repoKey = event.source.repo_key;
  // A repository scan a Jira admin started (domain/live.ts) has its own rows and marker, apart from the site's own
  // pipeline's for the same repository: its work items are labelled and fewer, soonest retirement first.
  const scanTo = event.sample ? null : await ports.scanTarget(event.event_id);
  const seenKey = keys.watchSeen(repoKey, event.sample, !!scanTo);
  const seen = await ports.getMarker(seenKey);
  if (typeof seen?.sentAt === "string" && seen.sentAt > event.sent_at) {
    return "older-than-last-watch";
  }
  const now = ports.nowMs();
  const branch = event.source.branch;
  const models = scanTo
    ? [...event.watch.models].sort(
        (a, b) =>
          Number(b.known && b.affected) - Number(a.known && a.affected) ||
          (a.retired_at ?? "9999").localeCompare(b.retired_at ?? "9999") ||
          a.id.localeCompare(b.id),
      )
    : event.watch.models;
  const cap = scanTo ? LIVE_SCAN_WORK_ITEMS : MAX_NEW_WORK_ITEMS_PER_EVENT;
  const reported = new Set<string>();
  let attempts = 0;
  let deferred = 0;
  let fills = 0;
  for (const model of models) {
    reported.add(model.id);
    const id = keys.migrationId(repoKey, model.id, event.sample, !!scanTo);
    const stored = await ports.getMigration(id);
    const fresh = newRow(repoKey, model.id, event.sample, now);
    let row = withWatchFacts(
      stored ?? (scanTo ? { ...fresh, scan: true } : fresh),
      model,
      now,
    );
    // The branch a migration was first reported from is the only one that can later resolve it.
    if (!row.watchBranch && branch) row = { ...row, watchBranch: branch };
    // A check opened this work item before any date was known: give it what a scan's work item opens with, the dated
    // title, the due date and the facts, as far as they are still the app's (domain/fill.ts; audit 16 Nov 2026, A-3;
    // QUALITY_REVIEW_4, C-01). Every scan looks, so one opened before this fill existed is completed too (KAN-9);
    // a complete one costs one read. Never the sample, a repository scan or the live demo: a scan opens theirs. A
    // failure is noted for Setup's Health and the row keeps its date regardless.
    // Each work item is read once (the `filled` marker names it), so a scan's 10 reads reach the next ones (code
    // review of release A, 18 Nov 2026, M1); a deleted one is marked too, and isn't noted at every scan (M2).
    const filledKey = keys.filled(id);
    if (
      stored?.issueKey &&
      model.retired_at &&
      !event.sample &&
      !scanTo &&
      !isLiveRepo(repoKey) &&
      ports.fillDates &&
      fills < MAX_FILLS_PER_EVENT &&
      (await ports.getMarker(filledKey))?.issueKey !== stored.issueKey
    ) {
      fills += 1;
      const done = () =>
        ports.setMarker(filledKey, { issueKey: stored.issueKey, at: now });
      try {
        const fields = await ports.fillDates(stored.issueKey, {
          expectSummary: baseSummary(repoKey, model.id),
          summary: watchSummary(repoKey, model, now),
          duedate: model.retired_at.slice(0, 10),
          facts: watchDescription(repoKey, model, now),
        });
        await done();
        if (fields.length > 0)
          ports.log({ op: "fill", eventId: event.event_id, fields });
      } catch (error) {
        if (error instanceof JiraRefused && error.status === 404) {
          await done();
          ports.log({ op: "fill", eventId: event.event_id, outcome: "gone" });
        } else
          await ports.note(
            "dates-not-set",
            error instanceof JiraRefused ? String(error.status) : undefined,
          );
      }
    }
    if (model.known && model.affected && !row.issueKey) {
      // Attempts are counted, not successes, so a space that refuses every create can't cost 200 calls.
      if (attempts >= cap) deferred += 1;
      else {
        attempts += 1;
        row = await ensureWorkItem(
          ports,
          id,
          row,
          watchSummary(repoKey, model, now),
          watchDescription(repoKey, model, now, !!scanTo),
          model.retired_at ?? undefined,
          scanTo ?? undefined,
        );
      }
    }
    await ports.putMigration(id, row);
  }
  // "deferred:cap": a scan opens at most 5, a pipeline's watch 10, and the note says which (audit 16 Nov, D3-4).
  if (deferred > 0)
    await ports.note("work-items-deferred", `${deferred}:${cap}`);
  // A scan that produced no verdict, or listed no model, says nothing about what the repository still uses: it
  // never resolves anything (defect review, 9 Nov 2026: a broken modelpin.yaml would otherwise resolve them all).
  const exit = event.watch.exit_code;
  const conclusive =
    event.watch.models.length > 0 && (exit === 0 || exit === 1 || exit === 3);
  // A repository scan that found no model ID is a result, not a pipeline problem for Setup's Health.
  if (!conclusive && !scanTo)
    await ports.note("watch-inconclusive", String(exit));
  for (const listed of conclusive ? await ports.listMigrations(repoKey) : []) {
    // Index queries may lag behind a write, so the row is re-read by key before it's written back.
    const id = listed.id;
    const row = (await ports.getMigration(id)) ?? listed.row;
    if (reported.has(row.currentModel) || row.state === "resolved") continue;
    // A scan of another branch (a pull request's, say) can't say the model is gone from the repository.
    if (!resolvesFrom(row, branch)) continue;
    if (row.sample !== event.sample) continue;
    // A scan speaks only for the rows scans created, and the site's own pipeline only for its own.
    if (!!scanTo !== !!row.scan) continue;
    if (row.issueKey) {
      const key = sha256(`resolved|${id}|${event.event_id}`);
      await commentOnce(
        ports,
        row.issueKey,
        key,
        resolvedComment(
          row.currentModel,
          repoKey,
          event.source.branch,
          event.source.commit,
        ),
      );
    }
    await ports.putMigration(id, { ...row, state: "resolved", updatedAt: now });
  }
  // The event id lets a scan's page tell its own result from an earlier scan of the same repository.
  await ports.setMarker(seenKey, {
    sentAt: event.sent_at,
    eventId: event.event_id,
  });
  return "applied";
}

async function linkSwitchWork(
  ports: ApplyPorts,
  event: CheckEvent,
  row: MigrationRow,
): Promise<void> {
  try {
    await linkOrRefused(ports, event, row);
  } catch (error) {
    if (!(error instanceof JiraRefused)) throw error;
    await ports.note("link-refused", String(error.status));
  }
}

async function linkOrRefused(
  ports: ApplyPorts,
  event: CheckEvent,
  row: MigrationRow,
): Promise<void> {
  const candidates = event.source.jira_keys.filter((k) => k !== row.issueKey);
  if (!row.issueKey || !row.projectKey || candidates.length === 0) return;
  // Sample and live demo events never link to the site's work items (7.3): their keys come from another site's
  // branches and commits.
  if (event.sample || isLiveRepo(event.source.repo_key)) return;
  if (!(await ports.hasLinkType(LINK_TYPE))) {
    await ports.note("no-relates-link-type");
    return;
  }
  const projects = await ports.projectsOf(candidates);
  const already = await ports.linkedKeys(row.issueKey);
  for (const key of candidates) {
    // Branch names and commit subjects are written by any committer, and the app writes as itself: link only
    // work items that exist in the same space as the migration.
    if (projects.get(key) !== row.projectKey || already.has(key)) continue;
    await ports.link(row.issueKey, key);
  }
}

async function applyCheck(
  ports: ApplyPorts,
  event: CheckEvent,
): Promise<Applied> {
  const repoKey = event.source.repo_key;
  const check = event.check;
  // A pull request that changes only scenarios, a baseline or modelpin.yaml checks a model against itself. That
  // tests no replacement, so it must never open a migration or turn one green (defect review, 9 Nov 2026).
  if (check.from_model === check.to_model) {
    await ports.note("same-model-check");
    return "same-model";
  }
  const id = keys.migrationId(repoKey, check.from_model, event.sample);
  // A run key already stored for another migration is never taken over: a signed event for one repository could
  // otherwise replace another repository's evidence without a trace (security review, 10 Nov 2026).
  const owner = await ports.getCheckrun(keys.checkrun(check.run_key));
  if (owner && owner.migrationKey !== id) {
    await ports.note("run-key-conflict");
    return "run-key-conflict";
  }
  const now = ports.nowMs();
  const stored = await ports.getMigration(id);
  let row = stored ?? newRow(repoKey, check.from_model, event.sample, now);
  // Once an earlier scan gave the date, the work item opens as a scan's would: dated title, due date, the facts
  // (QUALITY_REVIEW_4, C-01). Before that, the check's own short title and description; a later scan fills them in.
  const opening = (r: MigrationRow): [string, Doc] => {
    const known = knownModel(r);
    return known
      ? [
          watchSummary(repoKey, known, now),
          watchDescription(repoKey, known, now),
        ]
      : [checkSummary(event), checkDescription(event)];
  };
  row = await ensureWorkItem(ports, id, row, ...opening(row), row.retiredAt);

  await ports.putValue(keys.run(check.run_key), {
    check,
    source: event.source,
    sentAt: event.sent_at,
    modelpinVersion: event.modelpin_version,
    truncated: event.truncated,
  });
  await ports.putCheckrun(
    keys.checkrun(check.run_key),
    checkrunRow(id, event, now),
  );
  // A run older than the one already shown (a retry that arrived late) goes into the history and gets its
  // comment, but never replaces the latest result.
  const sent = sentAtMs(event, now);
  const newest = row.lastCheckedAt === undefined || sent >= row.lastCheckedAt;
  if (newest) {
    const projectPrefix = row.projectKey ? `${row.projectKey}-` : null;
    // The live demo's keys come from the demo repository's branches and commits, not this site: none are kept, so a
    // demo commit naming KAN-3 can never show this site's KAN-3 as switch work (defect review, 12 Nov 2026).
    const live = isLiveRepo(event.source.repo_key);
    await ports.putValue(keys.jiraKeys(id), {
      switchKeys: live ? [] : event.source.jira_keys,
      historyKeys:
        projectPrefix && !live
          ? event.source.history_keys.filter((k) => k.startsWith(projectPrefix))
          : [],
      branch: event.source.branch,
      commit: event.source.commit,
      codeRefs: event.source.code_refs,
    });
  }
  if (row.issueKey) {
    const posted = await commentOnce(
      ports,
      row.issueKey,
      check.run_key,
      verdictComment(
        event,
        livePrompt(event),
        isLiveRepo(event.source.repo_key),
      ),
    );
    if (posted === "gone") {
      // The work item was deleted: forget it, open a new one, and post the result there.
      await ports.note("work-item-missing", row.issueKey);
      const reopened = { ...row, issueKey: undefined, projectKey: undefined };
      row = await ensureWorkItem(
        ports,
        id,
        reopened,
        ...opening(reopened),
        row.retiredAt,
      );
      if (row.issueKey)
        await commentOnce(
          ports,
          row.issueKey,
          check.run_key,
          verdictComment(
            event,
            livePrompt(event),
            isLiveRepo(event.source.repo_key),
          ),
        );
    }
    if (row.issueKey) await linkSwitchWork(ports, event, row);
    // The outcome on the work item's first screen (audit 16 Nov 2026, M-2), for the newest check only. Not on the
    // sample, whose first line says it's sample data. Best effort: the comment and the box already carry it.
    if (row.issueKey && newest && !event.sample && ports.setOutcomeLine) {
      const note = isLiveRepo(event.source.repo_key)
        ? LIVE_NOTE.split(":")[0]!
        : null;
      const outcome = await ports
        .setOutcomeLine(
          row.issueKey,
          outcomeLine(event, livePrompt(event)),
          note,
        )
        .catch(() => "failed" as const);
      if (outcome !== "done")
        ports.log({ op: "outcome-line", eventId: event.event_id, outcome });
    }
  }
  await ports.putMigration(
    id,
    newest ? withCheckOutcome(row, event, now) : row,
  );
  return "applied";
}

export async function applyEvent(
  ports: ApplyPorts,
  event: ModelpinEvent,
): Promise<void> {
  const outcome: Applied =
    event.kind === "watch"
      ? await applyWatch(ports, event)
      : await applyCheck(ports, event);
  ports.log({
    op: "apply",
    eventId: event.event_id,
    kind: event.kind,
    outcome,
  });
}
