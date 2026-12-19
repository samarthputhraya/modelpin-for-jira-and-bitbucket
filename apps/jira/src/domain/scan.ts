// What the page shows for a repository scan (domain/live.ts, "Repository scans"): where the request has got to and,
// once Jira has applied the scan, what Modelpin found in the named repository. The model IDs are what Modelpin read
// in the repository's files; every date and status is its registry's, which links each to the vendor's page, and
// the page says so. Nothing here is inferred. Pure: no @forge import.

import { displayDate, isPlainBranch, plural } from "./copy";
import {
  isOpen,
  LIVE_SCAN_DUE_MS,
  LIVE_SCAN_ROWS_SHOWN,
  LIVE_SCAN_WORK_ITEMS,
  type LiveScanRequest,
} from "./live";
import type { MigrationRow } from "./migration";
import { daysUntil, type Status } from "./panel";
import { leftText, vendorStatus } from "./retiring";

export type LiveScanStage = "waiting" | "received" | "scanned" | "expired";

export interface ScanRow {
  model: string;
  /** The registry's status, as the Models Modelpin tracks table words it. */
  status: Status;
  /** The Retires cell as one phrase: "30 Nov 2026, 16 days left", "23 Oct 2026, retired 3 days ago", or, with no
   *  date, "No date published" or "Not known". */
  retires: string;
  successor: string | null;
  issueKey: string | null;
}

export interface ScanFound {
  sentence: string;
  rows: ScanRow[];
  /** Models found but not listed here; the Models Modelpin tracks table has them all. */
  more: number;
  /** Where the IDs and the dates come from. */
  source: string;
}

export interface LiveScanView {
  repo: string;
  repoUrl: string;
  requestedAt: number;
  expiresAt: number;
  stage: LiveScanStage;
  /** When the web trigger let the scan in. */
  scanAt: number | null;
  cancelled: boolean;
  /** After this, with no scan yet, the page says the start page or the pipeline may have stopped it. */
  scanDueBy: number;
  /** What Modelpin found, once Jira has applied the scan. */
  found: ScanFound | null;
}

function retiring(row: MigrationRow): boolean {
  return row.registryKnown !== false && row.affected === true;
}

/** Retired or retiring first, soonest date first; then models with no date; then models the registry doesn't list. */
function order(a: MigrationRow, b: MigrationRow): number {
  const rank = (r: MigrationRow) =>
    r.registryKnown === false ? 3 : retiring(r) ? (r.retiredAt ? 0 : 1) : 2;
  return (
    rank(a) - rank(b) ||
    (a.retiredAt ?? "").localeCompare(b.retiredAt ?? "") ||
    a.currentModel.localeCompare(b.currentModel)
  );
}

function list(items: string[]): string {
  return items.length <= 1
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * What "affected" means in Modelpin's registry (BUILD_BRIEF A.5): the vendor deprecated or retired the model, its
 * deprecation date has passed, or it retires within 90 days. A deprecated model can be months from its date.
 */
const RULE = "deprecated, retired or retiring within 90 days";

/** "It's", "Both are", "All 4 are", "2 are": how many of the n models a sentence is about. */
function howMany(count: number, n: number): string {
  return count === n
    ? n === 1
      ? "It's"
      : n === 2
        ? "Both are"
        : `All ${n} are`
    : `${count} ${count === 1 ? "is" : "are"}`;
}

function retiringPart(n: number, k: number, opened: string[]): string {
  const who = `${howMany(k, n)} ${RULE}`;
  if (opened.length === k)
    return ` ${who}, so Modelpin opened ${list(opened)}.`;
  if (opened.length === 0)
    return ` ${who}, but Modelpin couldn't open a work item for ${k === 1 ? "it" : "them"}: Setup's Health says why.`;
  // Under the cap, a missing work item is one Jira refused; at the cap, the soonest ones were opened.
  if (opened.length < LIVE_SCAN_WORK_ITEMS) {
    const rest = k - opened.length;
    return ` ${who}. Modelpin opened ${list(opened)} but couldn't open ${rest === 1 ? "a work item for the other one" : `work items for the other ${rest}`}: Setup's Health says why.`;
  }
  return ` ${who}. Modelpin opened work items for the ${opened.length} that retire soonest, ${list(opened)}; a scan opens at most ${LIVE_SCAN_WORK_ITEMS}.`;
}

/** The sentence over the list: how many models, which retire, and what Modelpin did about them. */
export function foundSentence(repo: string, rows: MigrationRow[]): string {
  const n = rows.length;
  if (n === 0)
    return `Modelpin found no model IDs in ${repo}'s files, so it opened no work items. A model named outside the files, in an environment variable for example, doesn't show up in a scan. To see a result, try one of the public apps above the scan.`;
  const due = rows.filter(retiring).sort(order);
  const unknown = rows.filter((r) => r.registryKnown === false).length;
  const later = n - due.length - unknown;
  const opened = due.map((r) => r.issueKey).filter((k): k is string => !!k);
  let text = `Modelpin found ${plural(n, "model")} in ${repo}.`;
  if (due.length > 0) text += retiringPart(n, due.length, opened);
  if (unknown > 0)
    text += ` ${unknown} ${unknown === 1 ? "isn't" : "aren't"} in Modelpin's registry, so it can't say when ${unknown === 1 ? "that one retires" : "they retire"}.`;
  // Known and not affected means the registry has the model as active, with no retirement date within 90 days.
  if (later > 0)
    text +=
      due.length === 0 && unknown === 0
        ? ` ${howMany(later, n)} active, with no retirement date in the next 90 days, so Modelpin opened no work items.`
        : ` ${later} ${later === 1 ? "is" : "are"} active, with no retirement date in the next 90 days.`;
  return text;
}

/** The Retires cell as one phrase, so "Retired" doesn't start a word mid-sentence after the date's comma. */
function retiresPhrase(row: MigrationRow, nowMs: number): string {
  const left = leftText(row.retiredAt, nowMs, row.registryKnown !== false);
  if (!row.retiredAt || daysUntil(row.retiredAt, nowMs) === null) return left;
  return `${displayDate(row.retiredAt)}, ${left.charAt(0).toLowerCase()}${left.slice(1)}`;
}

/** Where the IDs and dates come from; with no model ID found, only what was read (no registry, no table to link). */
function sourceLine(request: LiveScanRequest, found: number): string {
  const at = request.commit
    ? ` at commit ${request.commit.slice(0, 7)}${isPlainBranch(request.branch) ? ` on ${request.branch}` : ""}`
    : "";
  if (found === 0) return `Modelpin read the repository's files${at}.`;
  const checked = request.registryAt
    ? ` (vendor pages last checked ${displayDate(request.registryAt)})`
    : "";
  return `Modelpin read the model IDs in the repository's files${at}. Statuses and dates are from Modelpin's model registry${checked}. The All models tab links each model to its vendor's page.`;
}

/**
 * Where a scan request has got to. It counts as scanned only once Jira has applied that very scan: the repository's
 * newest applied scan (`seenEventId`, from its watch-seen marker) must be the one this request let in, so an earlier
 * scan of the same repository never shows as this one's.
 */
export function liveScanView(
  request: LiveScanRequest,
  /** The repository's stored rows. */
  rows: MigrationRow[],
  seenEventId: string | null,
  nowMs: number,
  /** The viewer's date (yyyy-mm-dd, checked by the resolver), so days follow the Models table's calendar; the
   *  scan's 30 minutes stay the server's clock. */
  today?: string,
): LiveScanView {
  const dayMs = today ? Date.parse(`${today}T12:00:00Z`) : nowMs;
  const applied =
    !!request.watchEventId && seenEventId === request.watchEventId;
  const stage: LiveScanStage = applied
    ? "scanned"
    : !isOpen(request, nowMs)
      ? "expired"
      : request.watchEventId
        ? "received"
        : "waiting";
  // A model the repository no longer uses (an earlier scan found it, this one didn't) isn't part of this scan.
  const current = rows
    .filter((r) => !r.sample && r.state !== "resolved")
    .sort(order);
  return {
    repo: request.repo,
    repoUrl: `https://github.com/${request.repo}`,
    requestedAt: request.createdAt,
    expiresAt: request.expiresAt,
    stage,
    scanAt: request.watchAt ?? null,
    cancelled: request.cancelledAt !== undefined,
    scanDueBy: request.createdAt + LIVE_SCAN_DUE_MS,
    found: applied
      ? {
          sentence: foundSentence(request.repo, current),
          rows: current.slice(0, LIVE_SCAN_ROWS_SHOWN).map((r) => ({
            model: r.currentModel,
            status: vendorStatus(r, dayMs),
            retires: retiresPhrase(r, dayMs),
            successor: r.successor ?? null,
            issueKey: retiring(r) ? (r.issueKey ?? null) : null,
          })),
          more: Math.max(0, current.length - LIVE_SCAN_ROWS_SHOWN),
          source: sourceLine(request, current.length),
        }
      : null,
  };
}
