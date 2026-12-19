// Release C (QUALITY_REVIEW_4, C-06): the daily date check. Once a day (a scheduled trigger), and when a Jira admin
// selects Check dates now, Modelpin reads each tracked model's retirement date and, at 90, 30, 14 and 7 days before it
// and on the day, posts one comment on its work item. The comment mentions the owner, so the reminder reaches a
// person (red team, 16 Nov 2026: an unassigned work item notifies nobody), and names where that owner comes from; it
// says the date, the next step (the grid's own, grid.ts), the latest check and the decision. Each step is posted once
// per work item (the comment marker, keyed by migration, work item and step), so a retry or a second run is a no-op.
// An added model that came into its 90 days gets its work item first (added.ts left that to "add it again").
// Left out: a model no longer used or tracked, a stranger's repository scan, a pin, no date, beyond 90 days; the sample
// only when a Jira admin runs it, and the comment says so. Pure behind ports.

import { createHash } from "crypto";
import { doc, mention, paragraph, text, type Doc, type Node } from "./adf";
import { commentOnce, type CommentPorts } from "./apply";
import type { Owner } from "./context";
import { displayDate, isAddedRepo, plural, providerName, repoName } from "./copy";
import { decisionLabel, type DecisionRecord } from "./decision";
import { ownReleases, type Release } from "./deadline";
import { nextStepText, type GridInput } from "./grid";
import type { FillField } from "./fill";
import { keys, shortHash } from "./keys";
import { isLiveRepo, originNote } from "./live";
import { baseSummary, type MigrationRow } from "./migration";
import { rowStatus } from "./panel";

/** Days before the date at which the owner is reminded; 0 is the day itself and after. */
export const REMIND_AT = [90, 30, 14, 7, 0] as const;
/** At most this many reminders a run: the rest wait for the next run (the button's run must end within Jira's 25 s). */
export const DATE_CHECK_LIMIT = 40;

const DAY_MS = 86_400_000;

export interface DateCheckRun {
  /** Epoch ms. */
  at: number;
  by: "schedule" | "hand";
  /** Tracked models with a date that the check read (left out: see the header). */
  checked: number;
  /** Work items a reminder was posted on in this run. */
  reminded: string[];
  /** Work items opened for added models that came into their 90 days. */
  opened: string[];
  /** Reminders Jira refused (Setup's Health says why). */
  failed: number;
  /** Reminders due but left for the next run (the limit). */
  more: number;
  /** Another run held the check, so this one did nothing and wrote no record. */
  busy?: true;
  /** Work items whose title or facts were told as retired in this run (left out when none). */
  refreshed?: string[];
}

export type DateCheckPorts = CommentPorts & {
  /** The newest tracked migrations, with their ids. */
  migrations(): Promise<{ id: string; row: MigrationRow }[]>;
  /** The space's versions, as the app; null when they can't be read. */
  releases(projectKey: string): Promise<Release[] | null>;
  /** The component's lead, else the space lead, as the app; `componentName` null for an added model. */
  owner(
    projectKey: string,
    componentName: string | null,
  ): Promise<Owner | null>;
  decision(migrationId: string): Promise<DecisionRecord | null>;
  /** Once the model has retired: the work item's title and facts as a work item opened after the date has them,
   *  each only while it's still the app's (fill.ts retiredUpdate). The fields set, or "gone". */
  refreshRetired?(
    issueKey: string,
    input: { base: string; date: string },
  ): Promise<FillField[] | "gone">;
  /** Opens an added model's work item in its space; the row unchanged when it can't. */
  openAdded?(id: string, row: MigrationRow): Promise<MigrationRow>;
  writeLast(run: DateCheckRun): Promise<void>;
  /** The last run's record, so a repeat of the day's scheduled run that did nothing doesn't overwrite it. */
  readLast?(): Promise<DateCheckRun | null>;
  /** Holds the check while one run posts (a few minutes at most); false when another run holds it. Atomic. */
  claimRun?(): Promise<boolean>;
  releaseRun?(): Promise<void>;
};

/** The step a model is at, `days` before its date: null more than 90 days out. */
export function dueStep(days: number): number | null {
  if (days <= 0) return 0;
  for (const step of [7, 14, 30, 90]) if (days <= step) return step;
  return null;
}

function daysUntil(today: string, date: string): number {
  return Math.round((Date.parse(date) - Date.parse(today)) / DAY_MS);
}

function inScope(row: MigrationRow, by: DateCheckRun["by"]): boolean {
  return (
    row.state !== "resolved" &&
    !!row.retiredAt &&
    row.registryKnown !== false &&
    !row.scan &&
    (by === "hand" || !row.sample)
  );
}

/** The reminder's comment key: one per migration, work item, date and step, so a date the vendor moves later gets
 *  its steps again (code review of release C, M1). */
function reminderKey(
  id: string,
  issueKey: string,
  retiredAt: string,
  step: number,
): string {
  return createHash("sha256")
    .update(`remind|${id}|${issueKey}|${retiredAt}|${step}`, "utf8")
    .digest("hex");
}

/** The nearest date first (the day itself, then 1, 2 … 90 days out), then the most recently retired. */
function urgency(days: number): number {
  return days >= 0 ? days : 1000 - days;
}

/** Reads in parallel, a few at a time, so 200 rows fit the button's 25 seconds (code review of release C, M4). */
async function inChunks<T, R>(
  items: T[],
  read: (item: T) => Promise<R>,
  size = 20,
): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size)
    out.push(...(await Promise.all(items.slice(i, i + size).map(read))));
  return out;
}

function ownerSource(owner: Owner, row: MigrationRow, space: string): string {
  return owner.source === "component"
    ? `component lead of ${repoName(row.repoKey)}`
    : `space lead of ${space}`;
}

/** The comment: who, when, the next step, the latest check and decision, and what the check is. */
export function reminderComment(input: {
  row: MigrationRow;
  space: string;
  owner: Owner | null;
  step: string;
  decision: DecisionRecord | null;
  today: string;
}): Doc {
  const { row, space, owner, step, decision, today } = input;
  const retiredAt = row.retiredAt!;
  const days = daysUntil(today, retiredAt);
  const date = displayDate(retiredAt);
  // Once the date is here, whose date it is and when Modelpin read it: a vendor can move a date after that read.
  const vendor = providerName(row.provider);
  const by = vendor
    ? ` (${vendor}'s published date${row.fetchedAt ? `, checked ${displayDate(row.fetchedAt)}` : ""})`
    : "";
  const when =
    days > 0
      ? `${row.currentModel} retires in ${plural(days, "day")}, on ${date}.`
      : days === 0
        ? `${row.currentModel} retired today, ${date}${by}.`
        : `${row.currentModel} retired on ${date}${by}.`;
  const first: Node[] = originNote(row);
  if (owner)
    first.push(
      mention(owner.accountId),
      text(` (${ownerSource(owner, row, space)}): ${when}`),
    );
  else
    first.push(
      text(
        `${when} No component lead or space lead was found in ${space}, so nobody is mentioned. A space admin can set one, and the next reminder mentions them.`,
      ),
    );
  const added = isAddedRepo(row.repoKey) && !row.sample;
  const status = rowStatus(row, row.latestRegressions ?? 0);
  const checked =
    row.state === "watching"
      ? added
        ? "Modelpin has only the registry's facts for it: no check reaches a model a Jira admin added."
        : "No replacement has been checked yet."
      : `Latest check: ${status.text.charAt(0).toLowerCase()}${status.text.slice(1)}.`;
  const decided = added
    ? ""
    : decision
      ? ` Decision recorded on ${displayDate(new Date(decision.at).toISOString().slice(0, 10))}: ${decisionLabel(decision.decision)} on ${decision.toModel}.`
      : " No decision recorded yet.";
  return doc(
    paragraph(...first),
    paragraph(text(step)),
    paragraph(text(`${checked}${decided}`)),
    paragraph(
      text(
        row.sample
          ? "From Modelpin's date check, which a Jira admin ran. The daily check leaves the sample out."
          : "From Modelpin's daily date check, which posts one reminder here as the date comes within 90, 30, 14 and 7 days, and one once it has passed.",
      ),
    ),
  );
}

/**
 * Runs the check. `today` is a UTC day for the schedule, the viewer's for the button; `limit` caps the reminders.
 * Writes the run's record (what Setup's Health and the tab show) and returns it.
 */
export async function runDateCheck(
  ports: DateCheckPorts,
  input: { by: DateCheckRun["by"]; today: string; limit?: number },
): Promise<DateCheckRun> {
  const { by } = input;
  if (ports.claimRun && !(await ports.claimRun()))
    return {
      at: ports.nowMs(),
      by,
      checked: 0,
      reminded: [],
      opened: [],
      failed: 0,
      more: 0,
      busy: true,
    };
  try {
    return await check(ports, input);
  } finally {
    await ports.releaseRun?.();
  }
}

async function check(
  ports: DateCheckPorts,
  input: { by: DateCheckRun["by"]; today: string; limit?: number },
): Promise<DateCheckRun> {
  const { by, today } = input;
  const limit = input.limit ?? DATE_CHECK_LIMIT;
  const tracked = (await ports.migrations()).filter(({ row }) =>
    inScope(row, by),
  );
  const run: DateCheckRun = {
    at: ports.nowMs(),
    by,
    checked: tracked.length,
    reminded: [],
    opened: [],
    failed: 0,
    more: 0,
  };
  // Due now, nearest first; each one's decision and step marker read up front, in parallel.
  const due = tracked
    .map((entry) => {
      const days = daysUntil(today, entry.row.retiredAt!);
      return { ...entry, days, step: dueStep(days) };
    })
    .filter((e) => e.step !== null && !!e.row.projectKey)
    .sort((a, b) => urgency(a.days) - urgency(b.days));
  const facts = await inChunks(due, async (e) => {
    const decision = await ports
      .decision(e.id)
      .then((d) => ({ d, failed: false }))
      .catch(() => ({ d: null, failed: true }));
    const marker = e.row.issueKey
      ? await ports
          .getMarker(
            keys.comment(
              reminderKey(e.id, e.row.issueKey, e.row.retiredAt!, e.step!),
            ),
          )
          .catch(() => undefined)
      : undefined;
    return { decision, posted: !!marker?.commentId };
  });
  const releases = new Map<string, Promise<Release[] | null>>();
  const owners = new Map<
    string,
    Promise<{ owner: Owner | null; failed: boolean }>
  >();
  for (const [n, entry] of due.entries()) {
    const { decision, posted } = facts[n]!;
    // A pin is the team's answer: it stays on the model, so no reminder until the date. From the date on there's no
    // staying on it (decision.ts, no pin after the date), so the reminder that it has retired still posts.
    if ((decision.d?.decision === "pin" && entry.step !== 0) || posted)
      continue;
    if (run.reminded.length + run.opened.length >= limit) {
      run.more += 1;
      continue;
    }
    // Not known just now whether it's pinned: the next run asks again rather than remind on a guess.
    if (decision.failed) {
      run.more += 1;
      continue;
    }
    try {
      const outcome = await remind(ports, entry, decision.d, today, {
        releases,
        owners,
        run,
      });
      if (outcome === "later") run.more += 1;
      else if (outcome === "failed") run.failed += 1;
    } catch {
      // One work item's error never stops the rest (code review of release C, M3).
      run.failed += 1;
    }
  }
  await refreshRetired(ports, due, run, limit);
  const last =
    by === "schedule" &&
    run.reminded.length +
      run.opened.length +
      (run.refreshed?.length ?? 0) +
      run.failed +
      run.more ===
      0
      ? await ports.readLast?.().catch(() => null)
      : null;
  // A repeat of the day's scheduled run that did nothing keeps the day's record.
  const sameDay =
    last?.by === "schedule" &&
    new Date(last.at).toISOString().slice(0, 10) ===
      new Date(run.at).toISOString().slice(0, 10);
  if (!sameDay) await ports.writeLast(run);
  return run;
}

/** The marker that a work item's title and facts were told as retired for this date, so each is read once. */
function retiredKey(id: string, issueKey: string, retiredAt: string): string {
  return keys.retiredFacts(
    shortHash(`retired-facts|${id}|${issueKey}|${retiredAt}`),
  );
}

/**
 * Once a model's date has passed, its work item says so: the title "…, retired <date>" and the facts "Retired", as a
 * work item opened after the date has them (the 10 Dec 2026 review: KAN-9 still said "Deprecated" and "retires on
 * 30 Nov 2026" beside a box that said "Retired"). Once a work item and date, whatever the reminders did, so work items
 * that retired before this release are told too; within the run's limit; a failure waits for the next run.
 */
async function refreshRetired(
  ports: DateCheckPorts,
  due: { id: string; row: MigrationRow; days: number }[],
  run: DateCheckRun,
  limit: number,
): Promise<void> {
  if (!ports.refreshRetired) return;
  for (const { id, row, days } of due) {
    if (days > 0 || !row.issueKey || !row.retiredAt) continue;
    const key = retiredKey(id, row.issueKey, row.retiredAt);
    const marker = await ports.getMarker(key).catch(() => null);
    if (marker !== undefined) continue;
    const done =
      run.reminded.length + run.opened.length + (run.refreshed?.length ?? 0);
    if (done >= limit) {
      run.more += 1;
      continue;
    }
    try {
      const set = await ports.refreshRetired(row.issueKey, {
        base: baseSummary(row.repoKey, row.currentModel),
        date: displayDate(row.retiredAt),
      });
      if (set !== "gone" && set.length > 0)
        (run.refreshed ??= []).push(row.issueKey);
      await ports.setMarker(key, { at: ports.nowMs() });
    } catch {
      // Jira refused or didn't answer: the next run tries again.
    }
  }
}

/** One model's reminder: "later" when something it needs couldn't be read just now (code review of release C, M2). */
async function remind(
  ports: DateCheckPorts,
  entry: { id: string; row: MigrationRow; step: number | null },
  decision: DecisionRecord | null,
  today: string,
  shared: {
    releases: Map<string, Promise<Release[] | null>>;
    owners: Map<string, Promise<{ owner: Owner | null; failed: boolean }>>;
    run: DateCheckRun;
  },
): Promise<"posted" | "later" | "failed" | "none"> {
  let row = entry.row;
  const step = entry.step!;
  if (!row.issueKey) {
    if (!isAddedRepo(row.repoKey) || row.sample || !ports.openAdded)
      return "none";
    row = await ports.openAdded(entry.id, row);
    if (!row.issueKey) return "none";
    shared.run.opened.push(row.issueKey);
  }
  const issueKey = row.issueKey;
  const space = row.projectKey!;
  if (!shared.releases.has(space))
    shared.releases.set(
      space,
      ports.releases(space).catch(() => null),
    );
  const component = isAddedRepo(row.repoKey) ? null : repoName(row.repoKey);
  const ownerKey = `${space}|${component ?? ""}`;
  if (!shared.owners.has(ownerKey))
    shared.owners.set(
      ownerKey,
      ports
        .owner(space, component)
        .then((owner) => ({ owner, failed: false }))
        .catch(() => ({ owner: null, failed: true })),
    );
  const read = await shared.releases.get(space)!;
  const who = await shared.owners.get(ownerKey)!;
  // A reminder that reaches nobody, or can't say the plan, waits for a run where Jira answers.
  if (!read || who.failed) return "later";
  const grid: GridInput = {
    model: row.currentModel,
    repository: repoName(row.repoKey),
    workItem: issueKey,
    sample: row.sample,
    origin: row.sample
      ? null
      : isLiveRepo(row.repoKey)
        ? "live"
        : isAddedRepo(row.repoKey)
          ? "added"
          : null,
    retiredAt: row.retiredAt!,
    space,
    // The sample plans against its own [Sample] releases, a team's model against the team's (deadline.ts).
    releases: row.sample ? read.filter((r) => r.sample) : ownReleases(read),
    releasesLabel: `Releases in ${space}`,
    // Switch work planned after the date is the panel's warning, on this same work item; the reminder plans by
    // release (code review of release C, M5: not read here, to keep a run within its time).
    late: null,
    lateUnread: false,
  };
  const body = reminderComment({
    row,
    space,
    owner: who.owner,
    step: nextStepText(grid, today),
    decision,
    today,
  });
  const posted = await commentOnce(
    ports,
    issueKey,
    reminderKey(entry.id, issueKey, row.retiredAt!, step),
    body,
  );
  if (posted === "posted") {
    shared.run.reminded.push(issueKey);
    return "posted";
  }
  // Deleted in Jira ("gone") or refused: either way not reached.
  return "failed";
}
