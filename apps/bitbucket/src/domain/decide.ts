// The merge decision (BUILD_BRIEF section 6, steps 3 to 5): a pure function of what the Bitbucket API returned for
// the pull request's head commit. It never calls a change a regression unless the report's Outcome says so, and
// every message is at most 200 characters. No @forge import: the adapter in ../index.ts does the reading.

export interface MergeDecision {
  success: boolean;
  message: string;
}

/** What the adapter read. `status` is the HTTP status of the report read (404 = no report on this commit). */
export type ReportRead =
  | { kind: "unreadable" }
  | {
      kind: "report";
      status: number;
      body: unknown;
      firstRegressed: string | null;
    };

const MAX = 200;

type Json = Record<string, unknown>;

function isObject(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** The value of a report data item by title (5.3), or undefined. */
export function dataItem(body: unknown, title: string): unknown {
  const data = isObject(body) ? body.data : undefined;
  if (!Array.isArray(data)) return undefined;
  const item = data.find((d) => isObject(d) && d.title === title);
  return isObject(item) ? item.value : undefined;
}

/** A NUMBER data item that is a whole number of at least 0, else null. Shared with the PR card (./card.ts). */
export function count(body: unknown, title: string): number | null {
  const value = dataItem(body, title);
  return typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : null;
}

/** A non-empty TEXT data item, else null. */
export function text(body: unknown, title: string): string | null {
  const value = dataItem(body, title);
  return typeof value === "string" && value.length > 0 ? value : null;
}

const RECORDED_TITLE =
  /^Modelpin model check \(recorded (\d{1,2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4})\)$/;

/** "6 Dec 2026" when the report is a recorded check that a pipeline replayed rather than ran (its title is
 *  "Modelpin model check (recorded 6 Dec 2026)", as the try-it repository's replay script writes it), else null.
 *  The relay's own reports are titled "Modelpin model check", so a live check never reads as recorded. */
export function recordedOn(body: unknown): string | null {
  const title = isObject(body) ? body.title : undefined;
  return typeof title === "string"
    ? (RECORDED_TITLE.exec(title)?.[1] ?? null)
    : null;
}

/** The decision a person recorded in Jira on this check, as `modelpin-relay decision` wrote it onto the report
 *  (relay decision.py): "go", "no-go", or null when there is none. The report's result stays FAILED either way. */
export function decisionOf(body: unknown): "go" | "no-go" | null {
  const value = text(body, "Decision");
  return value === "go" || value === "no-go" ? value : null;
}

export const GO_SENTENCE =
  "A person recorded a go on this check in Jira, so the merge can go ahead.";
export const NO_GO_SENTENCE =
  "A person recorded a no-go on this check in Jira.";

export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function fit(message: string): string {
  return message.length > MAX ? `${message.slice(0, MAX - 1)}…` : message;
}

const UNREADABLE: MergeDecision = {
  success: false,
  message: "Modelpin's report is unreadable. Run the pipeline again.",
};

/** Section 6, step 3 to 5. `missingReport` is the repository setting; block is the default. */
export function decide(
  read: ReportRead,
  missingReport: "block" | "allow" = "block",
): MergeDecision {
  if (read.kind === "unreadable")
    return {
      success: false,
      message:
        "Modelpin couldn't read the check result for this commit, so the merge waits. Try the merge again.",
    };
  if (read.status === 404)
    return missingReport === "allow"
      ? {
          success: true,
          message:
            "No Modelpin check has run on this commit. This repository allows that.",
        }
      : {
          success: false,
          message:
            "No Modelpin report on this commit. If the pipeline runs Modelpin, wait for it, then merge again; if it doesn't, add the Modelpin step or turn off this check.",
        };
  if (read.status !== 200 || !isObject(read.body)) return UNREADABLE;

  const result = read.body.result;
  const outcome = text(read.body, "Outcome");
  if (result === "PENDING")
    return {
      success: false,
      message: "Modelpin check is still running. Merge again when it finishes.",
    };

  // The report's result and its Outcome must agree, or neither is trusted.
  const passed = result === "PASSED";
  if (outcome === "skipped" && passed)
    return {
      success: true,
      message: "Modelpin: no model change in this pull request.",
    };
  // A replayed recording says so first, so its result is never read as a check of this commit's model calls.
  const recorded = recordedOn(read.body);
  const who = recorded ? `Modelpin, recorded ${recorded}` : "Modelpin";
  if (outcome === "clean" && passed) {
    const scenarios =
      (count(read.body, "Unchanged") ?? 0) +
      (count(read.body, "Minor changes") ?? 0) +
      (count(read.body, "Regressions") ?? 0) +
      (count(read.body, "Unmeasurable") ?? 0);
    const minor = count(read.body, "Minor changes") ?? 0;
    return {
      success: true,
      message: fit(
        `${who}: no regression on ${plural(scenarios, "scenario")}${minor > 0 ? ` (${plural(minor, "minor change")})` : ""}.`,
      ),
    };
  }
  if (outcome === "regression" && result === "FAILED") {
    const regressions = count(read.body, "Regressions");
    const confirmed = count(read.body, "Confirmed regressions");
    const to = text(read.body, "To model");
    if (regressions === null || regressions < 1 || !to) return UNREADABLE;
    const first = read.firstRegressed ? ` (${read.firstRegressed})` : "";
    const word =
      confirmed !== null && confirmed === regressions
        ? "confirmed regression"
        : "regression";
    // A go recorded in Jira opens the gate on a live check only: a replayed recording was never decided on.
    const decision = recorded ? null : decisionOf(read.body);
    const fix =
      decision === "go"
        ? GO_SENTENCE
        : decision === "no-go"
          ? NO_GO_SENTENCE
          : regressions === 1
            ? "Review it in the report before you merge."
            : "Review them in the report before you merge.";
    return {
      success: decision === "go",
      message: fit(
        `${who}: ${plural(regressions, word)} moving to ${to}${first}. ${fix}`,
      ),
    };
  }
  if (
    outcome === "unmeasurable" &&
    result === "FAILED" &&
    !recorded &&
    decisionOf(read.body) === "go"
  )
    return {
      success: true,
      message: `Modelpin could not measure this change. ${GO_SENTENCE}`,
    };
  if (
    (outcome === "unmeasurable" || outcome === "error") &&
    result === "FAILED"
  )
    return {
      success: false,
      message: recorded
        ? `${who}: this change couldn't be measured. See the pipeline log.`
        : "Modelpin could not measure this change. See the pipeline log.",
    };
  return UNREADABLE;
}

/** "refund_flow" from the first failed annotation titled "Modelpin: refund_flow" (relay insights.py). */
export function firstRegressed(annotations: unknown): string | null {
  const values = isObject(annotations) ? annotations.values : undefined;
  if (!Array.isArray(values)) return null;
  for (const a of values) {
    if (!isObject(a) || a.result !== "FAILED") continue;
    // The read schema doesn't promise `title` (forge-verifier, 9 Nov 2026), so the summary the relay writes,
    // "Regression in <id> moving to <model>", is the fallback.
    const title = typeof a.title === "string" ? a.title : "";
    const summary = typeof a.summary === "string" ? a.summary : "";
    const id = title.startsWith("Modelpin: ")
      ? title.slice(10).trim()
      : (/^Regression in (\S+) moving to /.exec(summary)?.[1] ?? "");
    if (/^[A-Za-z0-9._-]{1,100}$/.test(id)) return id;
  }
  return null;
}
