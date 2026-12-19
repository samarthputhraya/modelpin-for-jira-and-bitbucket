// The Retiring models tab's first screen as a grid of months (release B; QUALITY_REVIEW_4, C-03 and C-05; layout A,
// SAM, 18 Nov 2026): models down the side, months across, each space's releases as a row above its models, one
// sentence and one primary action above it, and a next step for every model. Built from what the Models table
// already reads (retiring.ts: the releases as the viewer sees them, the late switch work), so it adds no Jira call.
// Release risk is inferred: each group names the releases it came from (the project's hard rules). Pure.
//
// 3.21.0 (C3, F1): a model whose latest check found regressions, with no decision on it, is to be reviewed on its work
// item before anything ships, and the model needs a plan whatever its date; a recorded decision leads its step, and
// shows as a lozenge under the outcome's. A check that measured nothing (Couldn't measure, No result) never says ship.

import { displayDate, plural } from "./copy";
import { mustShipRelease, nextRelease, type Release } from "./deadline";
import type { Decision } from "./decision";
import type { Status } from "./panel";

/** A decision recorded on a model's latest check (decision.ts), as the grid says it. */
export interface GridDecision {
  decision: Decision;
  /** yyyy-mm-dd (UTC), the day it was recorded. */
  on: string;
}

export interface GridInput {
  model: string;
  /** The Models table's repository label ("support-bot", "Added by a Jira admin"). */
  repository: string;
  workItem: string | null;
  sample: boolean;
  origin: "live" | "scan" | "added" | null;
  /** yyyy-mm-dd: only models with a date are in the grid. */
  retiredAt: string;
  space: string | null;
  /** The releases this model is planned against (the space's own, or the sample's); null when they couldn't be read. */
  releases: Release[] | null;
  /** Where those releases come from, as the group's row says it: "Releases in KAN", "The sample's releases in KAN",
   *  "The sample's example releases", "No space yet". */
  releasesLabel: string;
  /** Switch work planned after the date, as the panel's warning says it; null when none, or when it couldn't be read. */
  late: { text: string; source: string } | null;
  /** The switch work's plan couldn't be read, so nothing can be said about it. */
  lateUnread: boolean;
  /** The model's owner with where it came from ("Space lead of KAN"), as the Models table's Owner cell shows it
   *  (retiring.ts). Absent or null when none was found or read, and where only the step's text is wanted. */
  owner?: { accountId: string; source: string } | null;
  /** The latest check's outcome as the Models table shows it, so the first screen says what the replacement changes
   *  (audit 21 Nov 2026, E-01). Absent where only the step's text is wanted (the date check, the release watch). */
  outcome?: Status;
  /** Modelpin's regressions on the latest check (0 for a check with none), once a check has arrived. Absent before
   *  one, and where only the date's step is wanted (the date check, the release watch). */
  regressions?: number;
  /** False when the latest check measured nothing (Couldn't measure, No result), so its step never says ship. Absent
   *  before a check, and where only the date's step is wanted. */
  measured?: boolean;
  /** The decision recorded on the latest check; null or absent when there is none, or it is on an older check. */
  decision?: GridDecision | null;
}

export interface GridMonth {
  /** yyyy-mm */
  key: string;
  /** "Nov 2026", then "Dec", and the year again at January. */
  label: string;
}

export interface GridMarker {
  kind: "retires" | "retired" | "ship";
  label: "Retires" | "Retired" | "Ship";
  /** "14 Jan"; the full date when it falls outside the months shown; a release's name for "ship". */
  day: string;
}

export interface GridStep {
  text: string;
  /** The model needs a plan: no release before its date, retired, switch work planned late, or no work item. */
  urgent: boolean;
  link: { label: string; href: string } | null;
  /** Where an inferred step came from (the late switch work's fix version); null otherwise. */
  source: string | null;
}

export interface GridModel {
  /** Unique in the grid, for React: two rows can share a model and a repository's name. */
  key: string;
  model: string;
  repository: string;
  sample: boolean;
  origin: GridInput["origin"];
  retired: boolean;
  /** Markers by month key. */
  cells: Record<string, GridMarker[]>;
  step: GridStep;
  outcome: Status | null;
  /** The decision recorded on the latest check, shown as a lozenge under the outcome's; null when none. */
  decision: Status | null;
  /** Who acts, inferred, with its source, shown in the Next step column; null when none was found. */
  owner: { accountId: string; source: string } | null;
  /** What the group's release row says for this row (GridGroup.from): "none", the row shows its own repository, tags
   *  and result; "tags", only its repository; "all", nothing under its name. */
  fromGroup: "none" | "tags" | "all";
}

/** Where a row comes from and what its check found, as the Model column shows them under the model's name. */
export interface GridFrom {
  /** Null on the group when the rows that share its tags and result come from more than one repository. */
  repository: string | null;
  sample: boolean;
  origin: GridInput["origin"];
  outcome: Status | null;
}

export interface GridGroup {
  /** Unique in the grid: the label, and whether it's the sample's (both can be "No space yet"). */
  key: string;
  /** "Releases in KAN", "The sample's releases in KAN", "No space yet": where the release row comes from. */
  label: string;
  releases: { month: string; name: string; day: string }[];
  /** True when the space's releases couldn't be read. */
  unread: boolean;
  /** Said once under the label, for the group of models with no space yet: why they have no work item and what opens
   *  one, so each row's next step can be short (design pass, 10 Dec 2026: the same three sentences on every row). */
  note: string | null;
  /** Said once in the release row's Next step cell, when two or more of the group's models retired before the same
   *  next release: why each of their rows says only "Ship the switch now." (design pass, 10 Dec 2026). */
  stepNote: string | null;
  /** Who acts on the group's models, with its source, when every row has an owner and two or more share one: said
   *  once on the release row and left off those rows; a row with another owner keeps its own (design pass, 10 Dec
   *  2026). Null when no two rows share one, or a row has none. */
  owner: { accountId: string; source: string } | null;
  /** The tags and result two or more of the group's rows share, the commonest, with their repository when they all
   *  share one: said once on the release row and left off those rows; a row with others keeps its own (design pass,
   *  10 Dec 2026: a repository scan put "Repository scan, Scan only" on every row). Null when no two rows share them. */
  from: GridFrom | null;
  models: GridModel[];
}

export interface MonthGrid {
  months: GridMonth[];
  groups: GridGroup[];
  sentence: string;
  /** Opens the most urgent model's work item, whose panel plans the switch; null when nothing needs a plan. */
  primary: { label: string; href: string } | null;
  /** Models with no published date: listed in the table below, not here. */
  undated: number;
  /** Under the grid: a space of the team's has no upcoming release, so where to see a switch planned against releases
   *  (C3, F4). The tab shows it only to a Jira admin while the sample isn't loaded. Null when every space has one. */
  releaseHint: string | null;
}

const MIN_MONTHS = 4;
/** The no-space group's note (GridGroup.note). */
export const NO_SPACE_NOTE =
  "No work item yet, so no space to plan in: a scan of the model's repository opens its work item within 90 days of the date. Setup, step 7 Health, says if Jira refused one.";
/** A row's step with no work item to plan in; a group with no space says why once instead (GridGroup.note). */
const NO_WORK_ITEM = "No work item yet.";
/** Modelpin's notice window: a model this close to its date is affected, and a scan opens its work item. */
const NOTICE_DAYS = 90;
const MAX_MONTHS = 6;
const DAY_MS = 86_400_000;
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function monthKey(iso: string): string {
  return iso.slice(0, 7);
}

function addMonths(key: string, n: number): string {
  const [y, m] = key.split("-").map(Number) as [number, number];
  const index = y * 12 + (m - 1) + n;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

function monthsBetween(from: string, to: string): number {
  const [fy, fm] = from.split("-").map(Number) as [number, number];
  const [ty, tm] = to.split("-").map(Number) as [number, number];
  return ty * 12 + tm - (fy * 12 + fm);
}

/** "14 Jan" from 2027-01-14. */
function dayMonth(iso: string): string {
  return displayDate(iso).replace(/ \d{4}$/, "");
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
}

function upcoming(releases: Release[], today: string): Release[] {
  return releases
    .filter((r) => !r.released && r.releaseDate >= today)
    .sort(
      (a, b) =>
        a.releaseDate.localeCompare(b.releaseDate) ||
        a.name.localeCompare(b.name),
    );
}

interface Planned {
  input: GridInput;
  retired: boolean;
  /** The release that must carry the switch (before the date), or, once retired, the next one. */
  release: Release | null;
  step: GridStep;
  reason: string;
  /** A step its group can say once for several rows (design pass, 10 Dec 2026: the same sentence on every row of a
   *  space): retired before the next release, or retiring before it with none sooner. Set by datePlan; kept by plan
   *  only while the row's step is still the date's own. */
  shared?: { kind: SharedKind; release: Release };
}

type SharedKind = "retired" | "before";

/** A row's step when its group's note says the rest. */
export const SHORT_STEP: Record<SharedKind, string> = {
  retired: "Ship the switch now.",
  before: "Add a release before its date, or ship without one.",
};

/** The group's note for two or more rows of one kind, before the same next release (GridGroup.stepNote). */
export function sharedNote(
  kind: SharedKind,
  count: number,
  space: string,
  release: Release,
): string {
  const next = `${release.name} on ${displayDate(release.releaseDate)}`;
  return kind === "retired"
    ? `${count} of these models have retired, and the next ${space} release is ${next}: ship each switch now rather than wait for it.`
    : `${count} of these models retire before the next ${space} release, ${next}: add a release before each date, or ship each switch without one.`;
}

/** What the group's release row says its rows share (GridGroup.from), or null when it would say nothing. */
export function fromHeading(from: GridFrom): string | null {
  const tags =
    (from.sample ? 1 : 0) +
    (from.origin === "live" || from.origin === "scan" ? 1 : 0);
  const parts = [
    ...(from.repository ? ["repository"] : []),
    ...(tags === 1 ? ["tag"] : tags > 1 ? ["tags"] : []),
    ...(from.outcome ? ["result"] : []),
  ];
  if (parts.length === 0) return null;
  const list =
    parts.length === 1
      ? parts[0]
      : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  return `Each row's ${list}, unless the row shows its own:`;
}

/** The group's note for both kinds at once: the release said once, then each kind (a review the two sentences,
 *  each naming the release, as one repeated block; design pass, 10 Dec 2026). */
export function sharedNotes(
  parts: { kind: SharedKind; count: number; release: Release }[],
  space: string,
): string {
  const [first, second] = parts;
  if (
    !second ||
    first!.release.name !== second.release.name ||
    first!.release.releaseDate !== second.release.releaseDate
  )
    return parts
      .map((p) => sharedNote(p.kind, p.count, space, p.release))
      .join(" ");
  const retired = parts.find((p) => p.kind === "retired")!;
  const before = parts.find((p) => p.kind === "before")!;
  return `The next ${space} release is ${first!.release.name} on ${displayDate(first!.release.releaseDate)}. ${retired.count} of these models have retired: ship each switch now rather than wait for it. ${before.count} retire before then: add a release before each date, or ship each switch without one.`;
}

const DECISION_LOZENGE: Record<Decision, Status> = {
  go: { text: "Go", appearance: "success" },
  "no-go": { text: "No-go", appearance: "removed" },
  pin: { text: "Pin", appearance: "default" },
};

/** The decision's lozenge, in the colours the work item's panel gives it (frontend/decision.tsx). */
export function decisionLozenge(decision: Decision): Status {
  return DECISION_LOZENGE[decision];
}

/**
 * The step once a check has arrived (C3, F1): regressions with no decision are reviewed on the work item first, and
 * the model needs a plan; a check that measured nothing sends the team to the work item to see why; a recorded go or
 * pin leads the date's step, and a no-go sends the team back to testing. A repository scan's or an added model's row
 * has no check, so its step stays the date's.
 */
function checkedStep(
  input: GridInput,
  dated: GridStep,
  retired: boolean,
): GridStep {
  const { decision, regressions, measured, workItem, origin } = input;
  if (!workItem || origin === "scan" || origin === "added") return dated;
  if (decision) {
    const on = displayDate(decision.on);
    if (decision.decision === "go")
      return { ...dated, text: `Go recorded on ${on}. ${dated.text}` };
    // A pin holds until the date; after it there's no staying on the model (decision.ts), so the date's step leads.
    if (decision.decision === "pin")
      return {
        ...dated,
        text: retired
          ? `Pinned on ${on}, before it retired. ${dated.text}`
          : `Pinned on ${on}. ${dated.text}`,
      };
    return {
      ...dated,
      text: `No-go recorded on ${on}. Try another replacement or prompt.`,
      source: null,
    };
  }
  // Switch work planned after the date stays in the step: the review comes first, but the grid must still show what
  // the work item's panel shows (Golden Set's author, 7 Dec 2026: "Ship v2.3" here, "planned in v2.4" there).
  const lateToo = input.late && !retired ? ` ${dated.text}` : "";
  if (regressions !== undefined && regressions > 0)
    return {
      ...dated,
      text: `${plural(regressions, "regression")} to review. Open ${workItem}: View evidence, then Record decision.${lateToo}`,
      urgent: true,
      source: lateToo ? dated.source : null,
    };
  if (measured === false)
    return {
      ...dated,
      text: `The latest check measured nothing. Open ${workItem} to see why.`,
      source: null,
    };
  return dated;
}

/** What the lead model's latest check adds to the tab's sentence and primary action; null when it adds nothing. */
function checkLead(
  input: GridInput,
): { sentence: string; label: string } | null {
  const { decision, regressions, measured, workItem, origin } = input;
  if (!workItem || origin === "scan" || origin === "added" || decision)
    return null;
  if (regressions !== undefined && regressions > 0)
    return {
      sentence: `Its latest check found ${plural(regressions, "regression")} to review.`,
      label: `Review the ${regressions === 1 ? "regression" : "regressions"} in ${workItem}`,
    };
  if (measured === false)
    return {
      sentence: "Its latest check measured nothing.",
      label: `See why in ${workItem}`,
    };
  return null;
}

function plan(input: GridInput, today: string): Planned {
  const dated = datePlan(input, today);
  const step = checkedStep(input, dated.step, dated.retired);
  // Only a row whose step is the date's own can share it: a check's or a decision's words stay on the row.
  if (step === dated.step) return dated;
  const { shared: _shared, ...rest } = dated;
  return { ...rest, step };
}

/** The step from the date and the releases alone. */
function datePlan(input: GridInput, today: string): Planned {
  const { space, releases, retiredAt, late, lateUnread, workItem } = input;
  const retired = today >= retiredAt;
  const link = workItem
    ? { label: `Open ${workItem}`, href: `/browse/${workItem}` }
    : null;
  const date = displayDate(retiredAt);
  const release = !releases
    ? null
    : retired
      ? nextRelease(releases, today)
      : mustShipRelease(releases, retiredAt, today);
  const result = (
    reason: string,
    text: string,
    urgent: boolean,
    source: string | null = null,
    shared?: Planned["shared"],
  ): Planned => ({
    input,
    retired,
    release,
    reason,
    step: { text, urgent, link, source },
    ...(shared ? { shared } : {}),
  });
  // No space means no work item yet: inside its 90 days one should exist; further out, a scan opens it later.
  if (!space)
    return retired || daysBetween(today, retiredAt) <= NOTICE_DAYS
      ? result(" with no work item to plan it in", NO_WORK_ITEM, true)
      : result("", "Its work item opens within 90 days of the date.", false);
  // A space but no work item inside the 90 days: an added model whose work item Jira refused, or one that has come
  // into its window since it was added (nothing opens one on its own yet). Code review of release B, 19 Nov 2026.
  if (!workItem && (retired || daysBetween(today, retiredAt) <= NOTICE_DAYS))
    return result(
      " with no work item to plan it in",
      input.origin === "added"
        ? "It has no work item yet. The daily date check opens it; to open it now, add it again in Add a model your team calls, below."
        : "It has no work item yet. Setup, step 7 Health, says if Jira refused one.",
      true,
    );
  // Once retired, the switch ships now whatever the releases say, so a failed read doesn't hold it back.
  if (retired && !releases)
    return result(
      "",
      `It retired on ${date}. Ship the switch now. Modelpin couldn't read the releases in ${space}, so it can't name the next one.`,
      true,
    );
  if (!releases)
    return result(
      "",
      `Modelpin couldn't read the releases in ${space}, so it can't say if the switch ships in time. Reload the page to try again.`,
      false,
    );
  if (lateUnread && !retired)
    return result(
      "",
      "Modelpin couldn't read when the switch work is planned, so it can't say if it ships in time. Reload the page to try again.",
      false,
    );
  if (late && !retired)
    return result(
      " with its switch work planned after that",
      `${late.text} Move it to ${release ? `${release.name} or earlier` : "an earlier release"}.`,
      true,
      late.source,
    );
  // Once retired, the switch can't wait for a later release: the model is gone.
  if (retired)
    return release
      ? result(
          `, and the next ${space} release is ${release.name} on ${displayDate(release.releaseDate)}`,
          `It retired on ${date}. Ship the switch now rather than wait for ${release.name} on ${displayDate(release.releaseDate)}.`,
          true,
          null,
          { kind: "retired", release },
        )
      : result(
          ` with no release planned in ${space}`,
          `It retired on ${date} and no release is planned in ${space}. Ship the switch now.`,
          true,
        );
  if (release)
    return result(
      "",
      `Ship the switch in ${release.name} on ${displayDate(release.releaseDate)}, ${plural(daysBetween(release.releaseDate, retiredAt), "day")} before it retires.`,
      false,
    );
  const next = upcoming(releases, today)[0];
  return next
    ? result(
        ` with no ${space} release before then`,
        `No release in ${space} ships before ${date}. Add one, or ship the switch without a release.`,
        true,
        null,
        { kind: "before", release: next },
      )
    : result(
        ` with no release planned in ${space}`,
        `No release is planned in ${space}. Add one before ${date}, or ship the switch without a release.`,
        true,
      );
}

/** The grid's next step for one model (its "Next step" cell), for the daily date check's reminder (datecheck.ts). */
export function nextStepText(input: GridInput, today: string): string {
  return plan(input, today).step.text;
}

const RANK: Record<NonNullable<GridInput["origin"]> | "own", number> = {
  own: 0,
  added: 1,
  live: 2,
  scan: 3,
};

function rank(p: Planned): number {
  const { input } = p;
  if (input.sample) return 4;
  // A retired live demo is a demo's past, not a plan: it leads only when nothing else needs one (review of
  // releases B and C, 19 Nov 2026: in January it led over a model the visitor had just scanned or added).
  if (input.origin === "live" && p.retired) return 3.5;
  return RANK[input.origin ?? "own"];
}

export function monthGrid(
  inputs: GridInput[],
  today: string,
  undated: number,
): MonthGrid | null {
  if (inputs.length === 0) return null;
  // The team's own models first, then added ones, the live demo, a stranger's repository scan, and the sample; by
  // date within each (seen on one-atlas-qnon, 18 Nov: scans led the sentence over the team's own models).
  const planned = inputs
    .map((input) => plan(input, today))
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        a.input.retiredAt.localeCompare(b.input.retiredAt) ||
        a.input.model.localeCompare(b.input.model),
    );

  // From this month to the last month a date or a must-ship release needs, 4 to 6 months.
  const first = monthKey(today);
  const needed = planned.flatMap((p) => [
    monthKey(p.input.retiredAt),
    ...(p.release ? [monthKey(p.release.releaseDate)] : []),
  ]);
  const span = Math.max(0, ...needed.map((m) => monthsBetween(first, m))) + 1;
  const count = Math.min(MAX_MONTHS, Math.max(MIN_MONTHS, span));
  const keys = Array.from({ length: count }, (_, i) => addMonths(first, i));
  const last = keys[keys.length - 1]!;
  const months = keys.map((key, i) => {
    const [y, m] = key.split("-").map(Number) as [number, number];
    const name = MONTHS[m - 1]!;
    return { key, label: i === 0 || m === 1 ? `${name} ${y}` : name };
  });
  const inRange = (key: string) => key >= first && key <= last;

  // One group per space, the sample's apart: each has its own release row, named for where its releases come from.
  const groups = new Map<
    string,
    GridGroup & { earliest: string; sample: boolean }
  >();
  const byKey = new Map<string, Planned>();
  for (const p of planned) {
    const { input } = p;
    const id = `${input.releasesLabel}|${input.sample}`;
    let group = groups.get(id);
    if (!group) {
      group = {
        key: id,
        label: input.releasesLabel,
        sample: input.sample,
        releases: upcoming(input.releases ?? [], today)
          .filter((r) => inRange(monthKey(r.releaseDate)))
          .map((r) => ({
            month: monthKey(r.releaseDate),
            name: r.name,
            day: dayMonth(r.releaseDate),
          })),
        unread: !!input.space && !input.releases,
        note: input.space ? null : NO_SPACE_NOTE,
        stepNote: null,
        owner: null,
        from: null,
        models: [],
        earliest: input.retiredAt,
      };
      groups.set(id, group);
    }
    const cells: Record<string, GridMarker[]> = {};
    const put = (key: string, marker: GridMarker) => {
      (cells[key] ??= []).push(marker);
    };
    if (p.release && !p.retired && inRange(monthKey(p.release.releaseDate)))
      put(monthKey(p.release.releaseDate), {
        kind: "ship",
        label: "Ship",
        day: p.release.name,
      });
    const retiresIn = monthKey(input.retiredAt);
    if (p.retired)
      put(first, {
        kind: "retired",
        label: "Retired",
        day: displayDate(input.retiredAt),
      });
    else
      put(retiresIn <= last ? retiresIn : last, {
        kind: "retires",
        label: "Retires",
        day:
          retiresIn <= last
            ? dayMonth(input.retiredAt)
            : displayDate(input.retiredAt),
      });
    if (input.retiredAt < group.earliest) group.earliest = input.retiredAt;
    const key = `${id}|${group.models.length}`;
    byKey.set(key, p);
    group.models.push({
      key,
      model: input.model,
      repository: input.repository,
      sample: input.sample,
      origin: input.origin,
      retired: p.retired,
      cells,
      step: p.step,
      outcome: input.outcome ?? null,
      decision: input.decision
        ? decisionLozenge(input.decision.decision)
        : null,
      owner: input.owner ?? null,
      fromGroup: "none",
    });
  }
  const ordered = [...groups.values()]
    .sort(
      (a, b) =>
        Number(a.sample) - Number(b.sample) ||
        a.earliest.localeCompare(b.earliest),
    )
    .map(({ earliest: _earliest, sample: _sample, ...group }) => group);

  // Two or more of a space's rows with the same step before the same next release say it once, on the group's release
  // row, and each row keeps a short step (design pass, 10 Dec 2026). The daily reminder still says it all.
  for (const group of ordered) {
    const shared: { kind: SharedKind; count: number; release: Release }[] = [];
    for (const kind of ["retired", "before"] as const) {
      const rows = group.models
        .map((m) => ({ m, p: byKey.get(m.key)! }))
        .filter(({ p }) => p.shared?.kind === kind && p.input.space);
      const release = rows[0]?.p.shared?.release;
      if (
        !release ||
        rows.length < 2 ||
        rows.some(
          ({ p }) =>
            p.shared!.release.name !== release.name ||
            p.shared!.release.releaseDate !== release.releaseDate,
        )
      )
        continue;
      shared.push({ kind, count: rows.length, release });
      for (const { m } of rows) m.step = { ...m.step, text: SHORT_STEP[kind] };
    }
    const space = group.models
      .map((m) => byKey.get(m.key)!.input.space)
      .find((s) => s);
    group.stepNote =
      shared.length === 0 || !space ? null : sharedNotes(shared, space);
    // Every row has an owner: the commonest, on two or more rows, is named once; a row with another keeps its own.
    const owners = group.models.map((m) => m.owner);
    if (owners.every((o) => o !== null)) {
      const id = (o: { accountId: string; source: string }) =>
        `${o.accountId}|${o.source}`;
      const counts = new Map<string, number>();
      for (const o of owners) counts.set(id(o!), (counts.get(id(o!)) ?? 0) + 1);
      const top = owners.reduce((best, o) =>
        counts.get(id(o!))! > counts.get(id(best!))! ? o : best,
      )!;
      if (counts.get(id(top))! >= 2) {
        group.owner = top;
        for (const m of group.models)
          if (m.owner && id(m.owner) === id(top)) m.owner = null;
      }
    }
    // The same for where rows come from: the commonest tags and result, on two or more rows, with their repository
    // when those rows share one. Each row keeps its repository otherwise: it tells one model's rows apart.
    const tagId = (m: GridModel) =>
      `${m.sample}|${m.origin}|${m.outcome?.text ?? ""}|${m.outcome?.appearance ?? ""}`;
    const tagCounts = new Map<string, number>();
    for (const m of group.models)
      tagCounts.set(tagId(m), (tagCounts.get(tagId(m)) ?? 0) + 1);
    const commonest = group.models.reduce<GridModel | null>(
      (best, m) =>
        !best || tagCounts.get(tagId(m))! > tagCounts.get(tagId(best))!
          ? m
          : best,
      null,
    );
    if (commonest && tagCounts.get(tagId(commonest))! >= 2) {
      const sharing = group.models.filter((m) => tagId(m) === tagId(commonest));
      const repository = sharing.every(
        (m) => m.repository === commonest.repository,
      )
        ? commonest.repository
        : null;
      const from: GridFrom = {
        repository,
        sample: commonest.sample,
        origin: commonest.origin,
        outcome: commonest.outcome,
      };
      if (fromHeading(from)) {
        group.from = from;
        for (const m of sharing) m.fromGroup = repository ? "all" : "tags";
      }
    }
    // A group with no space says why once, so its rows' "No work item yet." goes.
    if (group.note)
      for (const m of group.models)
        if (m.step.text === NO_WORK_ITEM && !m.step.link)
          m.step = { ...m.step, text: "" };
  }

  // One sentence: the most urgent model (the team's own before an added one, the live demo, a scan and the sample);
  // else what couldn't be read; else the first to retire.
  const urgent = planned.filter((p) => p.step.urgent);
  const lead = urgent[0];
  let sentence: string;
  let primary: MonthGrid["primary"] = null;
  const unreadReleases = planned.find(
    (p) => p.input.space && !p.input.releases,
  );
  const unreadLate = planned.find((p) => p.input.lateUnread && !p.retired);
  if (lead) {
    // Models, not rows: one model in two repositories is one model, as the Models table's summary counts them.
    const others = new Set(
      urgent
        .filter((p) => p.input.model !== lead.input.model)
        .map((p) => p.input.model),
    ).size;
    // The lead's check comes first when it holds the switch back (C3, U8): regressions to review, or nothing measured.
    const check = checkLead(lead.input);
    sentence = `${lead.input.model} ${lead.retired ? "retired" : "retires"} on ${displayDate(lead.input.retiredAt)}${lead.reason}.${others > 0 ? ` ${plural(others, "other model")} ${others === 1 ? "needs" : "need"} a plan too.` : ""}${check ? ` ${check.sentence}` : ""}`;
    if (lead.input.workItem)
      primary = {
        label: check?.label ?? `Plan the switch in ${lead.input.workItem}`,
        href: `/browse/${lead.input.workItem}`,
      };
  } else if (unreadReleases) {
    sentence = `Modelpin couldn't read the releases in ${unreadReleases.input.space}, so it can't say whether ${unreadReleases.input.model}'s switch ships before ${displayDate(unreadReleases.input.retiredAt)}. Reload the page to try again.`;
  } else if (unreadLate) {
    sentence = `Modelpin couldn't read when ${unreadLate.input.model}'s switch work is planned, so it can't say whether it ships before ${displayDate(unreadLate.input.retiredAt)}. Reload the page to try again.`;
  } else {
    // The model that retires first, by date (the team's own if any), whatever its rank.
    const pool = planned.some((p) => !p.input.sample)
      ? planned.filter((p) => !p.input.sample)
      : planned;
    const next = [...pool].sort((a, b) =>
      a.input.retiredAt.localeCompare(b.input.retiredAt),
    )[0]!;
    const when = `The first to retire is ${next.input.model}, on ${displayDate(next.input.retiredAt)}${next.release ? `; its switch can ship in ${next.release.name}` : ""}.`;
    sentence = planned.every((p) => p.release && p.input.space)
      ? `Each model with a date has a release that ships before it retires. ${when}`
      : `No model needs a plan yet. ${when}`;
  }
  // The team's spaces (not the sample's) whose releases were read and hold none to come (C3, F4).
  const bare = [
    ...new Set(
      planned
        .filter(
          (p) =>
            !p.input.sample &&
            p.input.space &&
            p.input.releases &&
            upcoming(p.input.releases, today).length === 0,
        )
        .map((p) => p.input.space!),
    ),
  ];
  return {
    months,
    groups: ordered,
    sentence,
    primary,
    undated,
    releaseHint: noReleaseHint(bare),
  };
}

function andList(items: string[]): string {
  return items.length <= 1
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** "KAN has no upcoming release, so ...": on a new space the grid can't show a switch planned against a release, so
 *  the line says where to see one (the sample's two releases, with Move). Null with no such space. */
export function noReleaseHint(spaces: string[]): string | null {
  if (spaces.length === 0) return null;
  const which =
    spaces.length === 1
      ? `${spaces[0]} has no upcoming release, so Modelpin can't name the one that must carry the switch.`
      : `${andList(spaces)} have no upcoming releases, so Modelpin can't name the ones that must carry the switches.`;
  // The tab puts Load sample beside this line (second review of 3.21.0: the line sent the reader to a button
  // further down the page).
  return `${which} The sample shows a switch planned against two releases, with Move.`;
}
