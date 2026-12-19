// The pull request card (BUILD_BRIEF 6, feature 7; DESIGN_SPEC 5): what the `modelpin-check` Code Insights report on
// the pull request's head commit says, read the same way as the merge check, so the card and the merge check never
// disagree. Pure: the adapter in ../index.ts does the reading. Everything shown comes from the report's data items,
// which the relay writes from Modelpin's verdicts; no model output reaches the card. A change is only called a
// regression when the report's Outcome is `regression`, and the card always says where to find what wasn't measured.

import {
  count,
  decisionOf,
  GO_SENTENCE,
  NO_GO_SENTENCE,
  plural,
  recordedOn,
  text,
  type ReportRead,
} from "./decide";

export type CardAppearance =
  "removed" | "success" | "moved" | "default" | "inprogress";

export interface CardView {
  state:
    | "none"
    | "pending"
    | "skipped"
    | "clean"
    | "regression"
    | "unmeasurable"
    | "error"
    | "unreadable";
  lozenge: { text: string; appearance: CardAppearance } | null;
  /** "gpt-5.1-2025-11-13 → gpt-6-sol", or "From gpt-5.1-2025-11-13" while pending; null when unknown. */
  pair: string | null;
  /** Plain sentences, in order. */
  lines: string[];
  /** The pipeline run the report links to ("Pipeline #3"), only when it's a Bitbucket address. */
  pipeline: { href: string; text: string } | null;
  /** Set only for the unreadable state, which shows as a warning. */
  title: string | null;
}

const UNREADABLE: CardView = {
  state: "unreadable",
  lozenge: null,
  pair: null,
  lines: [
    "Modelpin's report on this commit can't be read, so this card can't show a result. Run the pipeline again.",
  ],
  pipeline: null,
  title: "Couldn't read report",
};

// The report carries counts, not Modelpin's coverage notes (all 10 data items are used); the pipeline log prints them.
const NOT_MEASURED_WHERE =
  "Modelpin's notes on what this check doesn't cover are in the pipeline log.";

const RERUN = "Check the pipeline log, then run the pipeline again.";

/** First line of a replayed recording's card, so its result is never read as a check this pipeline ran. */
function recordedLine(on: string): string {
  return `Recorded check of ${on}, replayed by this pipeline. No model was called.`;
}

/** Only a Bitbucket address is linked: the report's `link` is whatever the pipeline sent. Named like the panel's
 *  run history ("Pipeline #52") when the address says which run. */
function pipelineLink(
  body: Record<string, unknown>,
): { href: string; text: string } | null {
  const link = body.link;
  if (
    typeof link !== "string" ||
    !/^https:\/\/bitbucket\.org\/[^\s"<>]{1,500}$/.test(link)
  )
    return null;
  const run = /\/pipelines\/results\/(\d{1,9})(?:[/?#]|$)/.exec(link)?.[1];
  return { href: link, text: run ? `Pipeline #${run}` : "Pipeline run" };
}

export function cardView(read: ReportRead): CardView {
  const view = reportView(read);
  const recorded =
    read.kind === "report" && read.status === 200
      ? recordedOn(read.body)
      : null;
  if (
    recorded &&
    ["clean", "regression", "unmeasurable", "error"].includes(view.state)
  )
    return { ...view, lines: [recordedLine(recorded), ...view.lines] };
  // A decision recorded in Jira, as the merge check reads it: on a live check's regression or unmeasurable result.
  const decision =
    read.kind === "report" && read.status === 200 && !recorded
      ? decisionOf(read.body)
      : null;
  if (
    decision &&
    (view.state === "regression" || view.state === "unmeasurable")
  )
    return {
      ...view,
      lines: [
        view.lines[0],
        decision === "go" ? GO_SENTENCE : NO_GO_SENTENCE,
        ...view.lines.slice(1),
      ],
    };
  return view;
}

function reportView(read: ReportRead): CardView {
  if (read.kind === "unreadable") return UNREADABLE;
  if (read.status === 404)
    return {
      state: "none",
      lozenge: null,
      pair: null,
      lines: [
        "No Modelpin check on this commit yet. It shows here once the pipeline runs the check.",
      ],
      pipeline: null,
      title: null,
    };
  const body = read.body;
  if (read.status !== 200 || typeof body !== "object" || body === null)
    return UNREADABLE;
  const report = body as Record<string, unknown>;
  const result = report.result;
  const outcome = text(report, "Outcome");
  const from = text(report, "From model");
  const to = text(report, "To model");
  const pipeline = pipelineLink(report);
  const pair = from && to ? `${from} → ${to}` : null;

  if (result === "PENDING")
    return {
      state: "pending",
      lozenge: { text: "Running", appearance: "inprogress" },
      pair: from ? `From ${from}` : null,
      lines: ["Modelpin check is running on this commit."],
      pipeline,
      title: null,
    };

  // The report's result and its Outcome must agree, as in the merge check, or neither is trusted.
  const passed = result === "PASSED";
  const failed = result === "FAILED";
  if (outcome === "skipped" && passed)
    return {
      state: "skipped",
      lozenge: { text: "No model change", appearance: "default" },
      pair: null,
      lines: ["No model change in this pull request, so nothing was checked."],
      pipeline,
      title: null,
    };

  const regressions = count(report, "Regressions") ?? 0;
  const confirmed = count(report, "Confirmed regressions");
  const minor = count(report, "Minor changes") ?? 0;
  const unchanged = count(report, "Unchanged") ?? 0;
  const unmeasurable = count(report, "Unmeasurable") ?? 0;
  const runs = count(report, "Runs per scenario");
  const scenarios = regressions + minor + unchanged + unmeasurable;
  const size = `${plural(scenarios, "scenario")}${runs ? `, ${runs} runs each` : ""}`;
  const notMeasured =
    unmeasurable > 0
      ? `${plural(unmeasurable, "scenario")} couldn't be measured. ${NOT_MEASURED_WHERE}`
      : NOT_MEASURED_WHERE;

  if (outcome === "clean" && passed && to)
    return {
      state: "clean",
      lozenge: { text: "No regression", appearance: "success" },
      pair,
      lines: [
        `No regression on ${plural(scenarios, "scenario")}${minor > 0 ? ` (${plural(minor, "minor change")})` : ""}${runs ? `, ${runs} runs each` : ""}.`,
        notMeasured,
      ],
      pipeline,
      title: null,
    };

  if (outcome === "regression" && failed && to && regressions > 0) {
    const all = confirmed !== null && confirmed === regressions;
    const others = [
      minor > 0 ? plural(minor, "minor change") : null,
      unchanged > 0 ? `${unchanged} unchanged` : null,
    ].filter((s): s is string => s !== null);
    return {
      state: "regression",
      lozenge: {
        text: plural(regressions, "regression"),
        appearance: "removed",
      },
      pair,
      lines: [
        `${plural(regressions, "regression")} on ${size}${all ? ", confirmed on a second set of runs" : ""}.`,
        ...(read.firstRegressed
          ? [`First regressed scenario: ${read.firstRegressed}.`]
          : []),
        ...(others.length > 0 ? [`Also ${others.join(" and ")}.`] : []),
        notMeasured,
      ],
      pipeline,
      title: null,
    };
  }

  if (outcome === "unmeasurable" && failed && to)
    return {
      state: "unmeasurable",
      lozenge: { text: "Couldn't measure", appearance: "moved" },
      pair,
      lines: [
        unmeasurable > 0
          ? `Modelpin couldn't measure ${unmeasurable} of ${plural(scenarios, "scenario")} moving to ${to}, so it can't say whether ${to} behaves the same yet. The pipeline log lists what wasn't measured; check it, then run the pipeline again.`
          : `Modelpin couldn't compare any scenario moving to ${to}, so there's no result yet. ${RERUN}`,
      ],
      pipeline,
      title: null,
    };

  if (outcome === "error" && failed)
    return {
      state: "error",
      lozenge: { text: "No result", appearance: "default" },
      pair,
      lines: [
        to
          ? `The check didn't produce a result, so nothing about ${to} was measured. ${RERUN}`
          : `The check didn't produce a result, so nothing was measured. ${RERUN}`,
      ],
      pipeline,
      title: null,
    };

  return UNREADABLE;
}
