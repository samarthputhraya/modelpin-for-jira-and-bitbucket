// The Retiring models tab (docs/DESIGN_SPEC.md 4.1): every model the reporting repositories use, when it retires, the
// release that must carry the switch, who owns it, and its work item. Pure behind ports.
//
// Read rule (BUILD_BRIEF 7.6): a row is shown only when the viewer can browse its work item (bulk fetch as the user;
// work items they can't see are left out of Jira's answer), so the list tells nobody about migrations they can't
// see. A migration with no work item yet is shown to Jira admins only. Releases and owners are read as the viewer.
// Sample rows use only the sample's releases (the [Sample] ones its load created, else the bundled example plan) and
// are labelled.
// Decisions (3.21.0, C3 F1): one read per row whose latest check can carry one, so the grid's next step and both
// tables' lozenges follow what was decided; a decision on an older check than the latest is left out.

import {
  displayDate,
  hasPassed,
  isAddedRepo,
  plural,
  repoName,
  vendorPageName,
} from "./copy";
import {
  mustShipRelease,
  nextRelease,
  ownReleases,
  type Release,
} from "./deadline";
import type { Owner, StoredKeys } from "./context";
import type { DecisionRecord } from "./decision";
import {
  decisionLozenge,
  monthGrid,
  type GridInput,
  type MonthGrid,
} from "./grid";
import { keys as storageKeys } from "./keys";
import type { MigrationRow } from "./migration";
import { daysUntil, rowStatus, safeUrl, type Status } from "./panel";
import { isLiveRepo } from "./live";
import { sampleReleases } from "./sample";

export interface RetiringRow {
  model: string;
  /** "Deprecated", "Retired", "Active" or "Not in registry". */
  status: Status;
  successor: string | null;
  repository: string;
  sample: boolean;
  /** A live check's row or a repository scan's, labelled in the table like a sample row; "added" for a model a Jira
   *  admin added by hand (domain/added.ts); null for the site's own pipelines'. */
  origin: "live" | "scan" | "added" | null;
  /** "1 Apr 2027", or null when there's no date. */
  retires: string | null;
  /** "142 days left", "Retired today", "Retired 3 days ago"; without a date, "No date published" or "Not known". */
  left: string;
  /** Why there's no date, for a model the registry doesn't list; otherwise null. */
  retiresNote: string | null;
  /** Whole days until retirement (negative once retired); null without a date. For the agent's filter. */
  daysLeft: number | null;
  vendorPage: { href: string; text: string } | null;
  /** "v2.3 on 15 Mar 2027", "No release before it retires", "Already retired: next release v2.4 on 20 Apr 2027",
   *  "Already retired: no release planned", "No release planned", "No space mapped", "Releases couldn't be read" or
   *  "—". */
  mustShip: string;
  /** Where mustShip came from ("From SUP releases", or the sample's example releases); null when nothing was read. */
  mustShipSource: string | null;
  /** Switch work planned after the retirement, as the panel's warning says it, with its source; null when none. */
  late: { text: string; source: string } | null;
  owner: { accountId: string; source: string } | null;
  /** Set when the owner couldn't be read, so the cell doesn't claim there is none. */
  ownerNote: string | null;
  workItem: string | null;
  /** The latest check's outcome, as the panel shows it. */
  outcome: Status;
  /** The decision recorded on the latest check, as a lozenge; null when none (or on an older check). */
  decision: Status | null;
  resolved: boolean;
  /** For a model a Jira admin added, the space it's tracked in, so an admin can stop tracking it (added.ts). */
  addedSpace: string | null;
}

export interface RetiringView {
  summary: string;
  rows: RetiringRow[];
  /** Resolved migrations left out because "Show models no longer used or tracked" is off. */
  hiddenResolved: number;
  /** True when the read hit its limit of 200 rows, so older migrations may be missing from the list. */
  capped: boolean;
  /** The first screen's grid of months (grid.ts): the dated models of `rows`; null when none has a date. */
  grid: MonthGrid | null;
}

export const ROW_LIMIT = 200;

export interface RetiringPorts {
  /** The newest migration rows (at most 200), sample ones included. */
  migrations(): Promise<MigrationRow[]>;
  /** The keys among these the calling user can browse (as the user), each mapped to its key today: a work item moved
   *  to another space answers under its new key (red team, 11 Nov 2026: moved migrations dropped out). */
  visibleIssues(issueKeys: string[]): Promise<Map<string, string>>;
  isAdmin(): Promise<boolean>;
  /** The space's versions, read as the user; null when they can't be read. */
  releases(projectKey: string): Promise<Release[] | null>;
  /** The lead of the component named after the repository, else the space lead, read as the user. */
  /** `componentName` null: no component to look for (an added model), so the space lead. */
  owner(
    projectKey: string,
    componentName: string | null,
  ): Promise<Owner | null>;
  /** The first switch work item planned after the retirement, as the panel's warning; null when none or unreadable. */
  lateSwitch?(
    row: MigrationRow,
    nowMs: number,
    releases: Release[] | null,
  ): Promise<{ text: string; source: string } | null>;
  /** What the sample loader stored (its release ids); without it a sample row uses the example plan. */
  storedKeys?(migrationId: string): Promise<StoredKeys | null>;
  /** The decision recorded on a migration (`decision:<id>`, domain/decision.ts); null when none. */
  decision?(migrationId: string): Promise<DecisionRecord | null>;
  nowMs(): number;
}

/** A migration whose latest check Modelpin has: only these can carry a decision. */
const CHECKED: ReadonlySet<MigrationRow["state"]> = new Set([
  "regression",
  "clean",
  "unmeasurable",
  "error",
]);

const NOT_IN_REGISTRY: Status = {
  text: "Not in registry",
  appearance: "default",
};

/**
 * The registry's status for a model, except that a model whose retirement date has passed is "Retired": the registry
 * keeps the status the vendor announced ("deprecated"), and "Deprecated" beside "Retired 22 days ago" read as a
 * contradiction (Gate 2 follow-up, 15 Nov 2026). Modelpin's own effective status does the same.
 */
export function vendorStatus(row: MigrationRow, nowMs: number): Status {
  if (row.registryKnown === false) return NOT_IN_REGISTRY;
  if (row.retiredAt && hasPassed(row.retiredAt, nowMs))
    return { text: "Retired", appearance: "removed" };
  switch (row.vendorStatus) {
    case "retired":
      return { text: "Retired", appearance: "removed" };
    case "deprecated":
      return { text: "Deprecated", appearance: "moved" };
    case "active":
      return { text: "Active", appearance: "success" };
    default:
      return NOT_IN_REGISTRY;
  }
}

/** A model the registry doesn't list has no date because nobody knows it, not because none was published. */
const NOT_KNOWN = "Not known";
const NOT_KNOWN_NOTE =
  "Modelpin's registry doesn't list this model, so it can't tell when it retires.";

export function leftText(
  retiredAt: string | undefined,
  nowMs: number,
  inRegistry: boolean,
): string {
  if (!retiredAt) return inRegistry ? "No date published" : NOT_KNOWN;
  const days = daysUntil(retiredAt, nowMs);
  if (days === null) return inRegistry ? "No date published" : NOT_KNOWN;
  // The vendor switches the model off that day (copy.ts, hasPassed), as vendorStatus says (audit 16 Nov, D3-5).
  if (days === 0) return "Retired today";
  if (days < 0) return `Retired ${plural(-days, "day")} ago`;
  return `${plural(days, "day")} left`;
}

/** A row as the summary sees it. `retired` is the registry's status, for a retired model it has no date for. */
export interface SummaryRow {
  model: string;
  retiredAt: string | undefined;
  retired?: boolean;
}

/** Days left (negative once retired) and the date, when known; a retired model without a date counts as retired. */
type Placed = { model: string; retiredAt: string | undefined; days: number };

/** One entry per model id: its most urgent placement across its rows, or null when no row places it. */
function byModel(
  rows: SummaryRow[],
  nowMs: number,
): Map<string, Placed | null> {
  const models = new Map<string, Placed | null>();
  for (const r of rows) {
    const days = r.retiredAt ? daysUntil(r.retiredAt, nowMs) : null;
    const placed: Placed | null =
      days !== null
        ? { model: r.model, retiredAt: r.retiredAt, days }
        : r.retired
          ? { model: r.model, retiredAt: undefined, days: -1 }
          : null;
    const seen = models.get(r.model);
    if (!models.has(r.model) || (placed && (!seen || placed.days < seen.days)))
      models.set(r.model, placed ?? seen ?? null);
  }
  return models;
}

/** Spec 4.1's summary, retired first. When nothing retires within 90 days it names the next retirement, so the
 *  line still says something a lead can act on. Counts models, not rows: one model in two repositories is one model
 *  (seen live on 14 Nov 2026, when the Bitbucket copy of the demo bot added a second row for the same model). A model
 *  with no known date ("Not known" or "No date published") can't be placed in the 30 or 90 days, so the line says how
 *  many models it couldn't place instead of implying they don't retire soon. The same text is the Rovo agent's
 *  summary, so it never refers to the screen. */
export function retiringSummary(rows: SummaryRow[], nowMs: number): string {
  const models = [...byModel(rows, nowMs).values()];
  const placed = models.filter((m): m is Placed => m !== null);
  const unplaced = models.length - placed.length;
  if (placed.length === 0 && unplaced > 0)
    return unplaced === 1
      ? "The only model Modelpin tracks has no known retirement date."
      : `The ${unplaced} models Modelpin tracks have no known retirement date.`;
  const others =
    unplaced === 0
      ? ""
      : unplaced === 1
        ? " Another model has no known retirement date."
        : ` ${unplaced} other models have no known retirement date.`;
  const retired = placed.filter((m) => m.days <= 0).length;
  const in30 = placed.filter((m) => m.days > 0 && m.days <= 30).length;
  const in90 = placed.filter((m) => m.days > 30 && m.days <= 90).length;
  const parts: string[] = [];
  if (retired > 0)
    parts.push(
      `${plural(retired, "model")} ${retired === 1 ? "has" : "have"} already retired.`,
    );
  if (in30 > 0)
    parts.push(
      `${plural(in30, "model")} ${in30 === 1 ? "retires" : "retire"} in the next 30 days${in90 > 0 ? `, and ${in90} more within 90 days` : ""}.`,
    );
  else if (in90 > 0)
    parts.push(
      `No model retires in the next 30 days. ${in90} ${in90 === 1 ? "retires" : "retire"} within 90 days.`,
    );
  if (parts.length > 0) return parts.join(" ") + others;
  const next = placed
    .filter(
      (m): m is Placed & { retiredAt: string } =>
        m.days > 90 && m.retiredAt !== undefined,
    )
    .sort((x, y) => x.days - y.days)[0];
  return next
    ? `The next model to retire is ${next.model}, on ${displayDate(next.retiredAt)}: ${plural(next.days, "day")} left. None retires in the next 90 days.${others}`
    : "No model Modelpin tracks retires in the next 90 days.";
}

/** One read per key, shared by every row that needs it; a failed read is null, so that cell stays plain. */
function shared<T>(
  cache: Map<string, Promise<T | null>>,
  key: string,
  load: () => Promise<T>,
): Promise<T | null> {
  let found = cache.get(key);
  if (!found) {
    found = load().catch(() => null);
    cache.set(key, found);
  }
  return found;
}

export async function loadRetiring(
  ports: RetiringPorts,
  showResolved: boolean,
  sentToday: string,
  /** The viewer's UTC offset (panel.ts, viewerOffset), so a decision's day matches the work item's box; 0 is UTC. */
  offsetMinutes = 0,
): Promise<RetiringView> {
  const now = Date.parse(`${sentToday}T12:00:00Z`);
  const today = sentToday;
  const all = await ports.migrations();
  const keys = [
    ...new Set(all.map((r) => r.issueKey).filter((k): k is string => !!k)),
  ];
  const [visible, admin] = await Promise.all([
    keys.length > 0
      ? ports.visibleIssues(keys)
      : Promise.resolve(new Map<string, string>()),
    ports.isAdmin(),
  ]);
  const seen = all.filter((r) =>
    r.issueKey ? visible.has(r.issueKey) : admin,
  );
  const hiddenResolved = showResolved
    ? 0
    : seen.filter((r) => r.state === "resolved").length;
  const shown = showResolved
    ? seen
    : seen.filter((r) => r.state !== "resolved");

  // One read per space and per repository component, as the viewer; a failed read leaves that cell plain.
  const releases = new Map<string, Promise<Release[] | null>>();
  // A failed owner read is kept apart from "no lead": the cell says it couldn't be read (defect audit, 10 Nov 2026).
  const owners = new Map<
    string,
    Promise<{ owner: Owner | null; failed: boolean }>
  >();
  const ownerOf = (project: string, component: string | null) => {
    const key = `${project}|${component ?? ""}`;
    let found = owners.get(key);
    if (!found) {
      found = ports
        .owner(project, component)
        .then((owner) => ({ owner, failed: false }))
        .catch(() => ({ owner: null, failed: true }));
      owners.set(key, found);
    }
    return found;
  };

  const rows = await Promise.all(
    shown.map(
      async (
        row,
      ): Promise<{
        row: RetiringRow;
        date: string | undefined;
        grid: GridInput | null;
      }> => {
        const project = row.projectKey ?? null;
        // Release risk is inferred, so the cell names the releases it came from (the project's hard rules).
        let mustShip = "—";
        let mustShipSource: string | null = null;
        let releasesRead: Release[] | null = null;
        // The grid's name for those releases (grid.ts); "No space yet" until the row has a space.
        let releasesLabel = project ? `Releases in ${project}` : "No space yet";
        if (row.retiredAt && !project) mustShip = "No space mapped";
        else if (row.retiredAt && project) {
          const sampleIds = row.sample
            ? ((
                await ports
                  .storedKeys?.(
                    storageKeys.migrationId(
                      row.repoKey,
                      row.currentModel,
                      true,
                    ),
                  )
                  .catch(() => null)
              )?.releaseIds ?? [])
            : [];
          const list = row.sample
            ? sampleReleases(
                sampleIds,
                sampleIds.length > 0
                  ? await shared(releases, project, () =>
                      ports.releases(project),
                    )
                  : null,
              )
            : await shared(releases, project, () =>
                ports.releases(project),
              ).then((r) => r && ownReleases(r));
          releasesRead = list;
          // On the retirement day and after, the model is gone (copy.ts, hasPassed): name where the switch can still
          // ship rather than a release "before it retires" that can no longer exist.
          // In UTC, as the row's status and days column (vendorStatus, leftText): never "1 day left" beside it.
          const retired = hasPassed(row.retiredAt, now);
          const release = !list
            ? null
            : retired
              ? nextRelease(list, today)
              : mustShipRelease(list, row.retiredAt, today);
          mustShip = !list
            ? "Releases couldn't be read"
            : retired
              ? release
                ? `Already retired: next release ${release.name} on ${displayDate(release.releaseDate)}`
                : "Already retired: no release planned"
              : release
                ? `${release.name} on ${displayDate(release.releaseDate)}`
                : nextRelease(list, today)
                  ? "No release before it retires"
                  : "No release planned";
          if (list)
            mustShipSource = !row.sample
              ? `From ${project} releases`
              : sampleIds.length > 0
                ? `From the sample's releases in ${project}`
                : "From the sample's example releases";
          releasesLabel = !row.sample
            ? `Releases in ${project}`
            : sampleIds.length > 0
              ? `The sample's releases in ${project}`
              : "The sample's example releases";
        }
        // Only rows that still have a date ahead and a space can have switch work planned too late; a failed read
        // says so in the same place rather than hiding the row.
        const late =
          ports.lateSwitch &&
          project &&
          row.retiredAt &&
          !hasPassed(row.retiredAt, now)
            ? // A failed read says so, never reads as "no risk" (audit 16 Nov 2026, D5-5).
              await ports.lateSwitch(row, now, releasesRead).catch(() => ({
                unread: true,
                text: "Modelpin couldn't read when the switch work is planned.",
                source: "Jira didn't answer. Reload the page to try again.",
              }))
            : null;
        const inRegistry = row.registryKnown !== false;
        const component = repoName(row.repoKey);
        // An added model has no repository, so no component of its name: the space lead owns it (code review of
        // release B, 19 Nov 2026: a component named like the space key would have been taken for its owner).
        const read = project
          ? await ownerOf(project, isAddedRepo(row.repoKey) ? null : component)
          : { owner: null, failed: false };
        const owner = read.owner;
        // The owner with where it came from, the same in the Models table's cell and the grid's Next step.
        const shownOwner = owner
          ? {
              accountId: owner.accountId,
              source:
                owner.source === "component"
                  ? `Component lead of ${component}`
                  : `Space lead of ${project}`,
            }
          : null;
        const href = safeUrl(row.sourceUrl);
        const repository = isAddedRepo(row.repoKey)
          ? "Added by a Jira admin"
          : component;
        const origin = row.sample
          ? null
          : row.scan
            ? ("scan" as const)
            : isLiveRepo(row.repoKey)
              ? ("live" as const)
              : isAddedRepo(row.repoKey)
                ? ("added" as const)
                : null;
        const workItem = row.issueKey
          ? (visible.get(row.issueKey) ?? row.issueKey)
          : null;
        // A scan's or an added model's row gets no check, so nothing to decide on and nothing to read.
        const checked =
          CHECKED.has(row.state) &&
          !row.scan &&
          !isAddedRepo(row.repoKey) &&
          !!row.issueKey &&
          !!row.latestRunKey;
        // At most one read per row; a failed one leaves the step as if nothing was decided, as the panel's own read
        // says it couldn't load the decision.
        const record =
          checked && ports.decision
            ? await ports
                .decision(
                  storageKeys.migrationId(
                    row.repoKey,
                    row.currentModel,
                    row.sample,
                  ),
                )
                .catch(() => null)
            : null;
        // Only a decision on the latest check counts: a newer check may not be covered by it (the panel says so).
        const decided =
          record && record.runKey === row.latestRunKey ? record : null;
        return {
          date: row.retiredAt,
          // The grid plans with the very releases this row's cell read (the sample's for a sample row).
          grid:
            row.retiredAt && inRegistry && row.state !== "resolved"
              ? {
                  model: row.currentModel,
                  repository,
                  workItem,
                  sample: row.sample,
                  origin,
                  retiredAt: row.retiredAt,
                  space: project,
                  releases: project ? releasesRead : null,
                  releasesLabel,
                  // The table's cell says a failed read in place; the grid never reads it as switch work planned late.
                  late:
                    late && !("unread" in late)
                      ? { text: late.text, source: late.source }
                      : null,
                  lateUnread: !!late && "unread" in late,
                  owner: shownOwner,
                  outcome: rowStatus(row, row.latestRegressions ?? 0),
                  ...(checked
                    ? {
                        regressions:
                          row.state === "regression"
                            ? Math.max(row.latestRegressions ?? 0, 1)
                            : 0,
                        measured:
                          row.state === "regression" || row.state === "clean",
                      }
                    : {}),
                  decision: decided
                    ? {
                        decision: decided.decision,
                        on: new Date(decided.at - offsetMinutes * 60_000)
                          .toISOString()
                          .slice(0, 10),
                      }
                    : null,
                }
              : null,
          row: {
            model: row.currentModel,
            status: vendorStatus(row, now),
            successor: row.successor ?? null,
            repository,
            sample: row.sample,
            origin,
            retires: row.retiredAt ? displayDate(row.retiredAt) : null,
            left: leftText(row.retiredAt, now, inRegistry),
            retiresNote: !row.retiredAt && !inRegistry ? NOT_KNOWN_NOTE : null,
            daysLeft: row.retiredAt ? daysUntil(row.retiredAt, now) : null,
            vendorPage: href ? { href, text: vendorPageName(href) } : null,
            mustShip,
            mustShipSource,
            late: late ? { text: late.text, source: late.source } : null,
            owner: shownOwner,
            // With no space (no work item yet), no lead was looked for, so the cell doesn't say none was found.
            ownerNote: read.failed
              ? "Couldn't read the owner"
              : project
                ? null
                : "No space yet",
            workItem,
            outcome: rowStatus(row, row.latestRegressions ?? 0),
            decision: decided ? decisionLozenge(decided.decision) : null,
            resolved: row.state === "resolved",
            addedSpace:
              isAddedRepo(row.repoKey) && !row.sample
                ? repoName(row.repoKey)
                : null,
          },
        };
      },
    ),
  );
  rows.sort(
    (a, b) =>
      (a.date ?? "9999").localeCompare(b.date ?? "9999") ||
      a.row.model.localeCompare(b.row.model) ||
      a.row.repository.localeCompare(b.row.repository),
  );
  const active = rows.filter((r) => !r.row.resolved);
  return {
    summary:
      rows.length === 0
        ? ""
        : retiringSummary(
            active.map((r) => ({
              model: r.row.model,
              retiredAt: r.date,
              retired: r.row.status.text === "Retired",
            })),
            now,
          ),
    rows: rows.map((r) => r.row),
    hiddenResolved,
    capped: all.length >= ROW_LIMIT,
    grid: monthGrid(
      rows.flatMap((r) => (r.grid ? [r.grid] : [])),
      today,
      // Models, not rows (code review of release B, 19 Nov 2026).
      new Set(active.filter((r) => !r.grid).map((r) => r.row.model)).size,
    ),
  };
}
