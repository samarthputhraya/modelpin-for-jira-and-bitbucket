// What the work item panel "Model migration" and the context box "Modelpin" show (docs/DESIGN_SPEC.md 3.0 to 3.8,
// phase 1 task 12: the evidence half; the context block and the decision come in phase 2). Pure: built from the
// stored migration row, the latest run record and the checkrun rows. Model output is passed through as plain
// text only; links come only from http(s) URLs the relay sent, never from model output.

import type {
  CheckPayload,
  EventSource,
  ExampleSide,
  MatchMode,
} from "@modelpin/contract";
import {
  allRegressionsConfirmed,
  comparedCount,
  displayDate,
  firstLine,
  hasPassed,
  briefCoverage,
  isAddedRepo,
  logName,
  nextStep,
  outcomeSentence,
  plainCoverageNotes,
  plainExplanation,
  plural,
  providerName,
  repoName,
  repositoryUrl,
  runLabel,
  unmeasurable,
  vendorPageName,
  verdictLabel,
} from "./copy";
import {
  deadline,
  ownReleases,
  type Deadline,
  type Release,
  type SamplePlanMode,
  type SwitchItem,
} from "./deadline";
import {
  contextRows,
  type ContextRow,
  type Owner,
  type StoredKeys,
} from "./context";
import {
  decisionView,
  type CommentAuthor,
  type DecisionRecord,
  type DecisionView,
} from "./decision";
import {
  belongsTo,
  findMigration,
  ISSUE_KEY,
  type LookupPorts,
} from "./lookup";
import { keys } from "./keys";
import { isLiveRepo, liveVariantOf } from "./live";
import { scenarioName } from "./scenarios";
import { promptPhrase, VARIANT_LABELS } from "./variants";
import { sampleReleases, sampleSwitchPlan } from "./sample";
import type { CheckrunRow, MigrationRow } from "./migration";

export type LozengeAppearance =
  "removed" | "success" | "moved" | "default" | "new" | "inprogress";

export interface Status {
  text: string;
  appearance: LozengeAppearance;
}

export interface RetirementLine {
  /** "Retires 1 Apr 2027 · 143 days left" and its variants (3.2). */
  text: string;
  link: { href: string; text: string } | null;
  /** "checked 5 Nov 2026", with the link, when the registry says when it read the vendor page. */
  read: string | null;
  /** Without a link: "From Modelpin's registry", so the line always names its source. */
  source: string | null;
}

export interface ScenarioRow {
  id: string;
  /** The demo bot's own name for the scenario (domain/scenarios.ts), for the live demo and the sample only. */
  name?: string;
  verdict: string;
  appearance: LozengeAppearance;
  /** Modelpin's explanation in plain words (copy.ts `plainExplanation`). */
  whatChanged: string;
  /** Modelpin's own explanation, shown in the example modal so nothing is hidden. */
  raw: string;
  confidence: string;
  example: {
    baseline: ExampleSide | null;
    candidate: ExampleSide | null;
  } | null;
}

export interface CheckView {
  fromModel: string;
  toModel: string;
  /** A live demo check's prompt, "Prompt with the rules as steps in order"; absent for any other check. */
  prompt?: string;
  /** False when nothing was compared: the badges and the scenario table are left out, not shown as zeros. */
  measuredAny: boolean;
  /** The run's CI log, linked from the message when the run couldn't be measured or gave no result. */
  log: { text: string; href: string | null } | null;
  /** "8 scenarios, 5 runs per model" */
  scope: string;
  /** Runs per model, for the example modal's note; null when they differ. */
  runsEach: number | null;
  checkedAt: number | null;
  badges: { label: string; count: number }[];
  message: {
    appearance: "error" | "warning";
    title: string;
    lines: string[];
  } | null;
  scenarios: ScenarioRow[];
  notMeasured: string[];
  notMeasuredEmpty: string | null;
  /** The work item box's one line of what wasn't measured ("Not measured: changes in meaning, and ..."), so the box
   *  never shows a verdict without it (copy.ts, briefCoverage); null when nothing is listed. */
  notMeasuredBrief: string | null;
  /** Every regression was confirmed on a second set of runs; the headline says so, and the rows don't repeat it. */
  regressionsConfirmed: boolean;
}

export interface RunRow {
  runKey: string;
  at: number;
  toModel: string;
  status: Status;
  pullRequest: { text: string; href: string | null } | null;
  build: { text: string; href: string | null } | null;
  /** Run on someone's machine, not in CI. */
  local: boolean;
  /** The migration's latest check. */
  latest: boolean;
  /** Its evidence is stored for this migration, so View results can open it (loadRun). */
  viewable: boolean;
  /** A live demo check's prompt (CheckView.prompt). */
  prompt?: string;
}

export interface CandidateRow {
  toModel: string;
  /** A live demo check's prompt: each prompt of the same replacement is its own candidate. */
  prompt?: string;
  status: Status;
  at: number;
  /** The candidate's newest run, which View results opens. */
  runKey: string;
  latest: boolean;
  viewable: boolean;
}

export interface PanelView {
  sample: boolean;
  /** A [Live demo] result: the demo repository's public pipeline, started from Run a live check on this site. */
  live?: boolean;
  /** A repository scan's row, or a model a Jira admin added: no pipeline of this site's reports on either. */
  origin?: "scan" | "added";
  status: Status;
  /** The full sentence with its next step, for the context box. */
  summary: string;
  /** The panel's first line; its message below carries the next step, so it isn't said twice. */
  headline: string;
  retirement: RetirementLine | null;
  check: CheckView | null;
  runs: RunRow[];
  /** The release deadline (3.1, 3.2, 3.3), when the space has dated releases and the model a retirement date. */
  deadline: Deadline | null;
  /** The context block (3.3): owner, switch work, work built on the model, each with its source. */
  context: ContextRow[] | null;
  /** True when the releases or the owner couldn't be read just now; the evidence is still shown. */
  contextUnavailable: boolean;
  /** One row per candidate when more than one was tested (3.5), newest run each. */
  candidates: CandidateRow[];
  /** The decision control (3.6): the form for the latest check, and the decision already recorded. */
  decision: DecisionView | null;
  /** The box's next step under a decision on the latest check, as the grid says it (grid.ts, checkedStep): a no-go
   *  sends the team back to testing; a go once the model has retired ships now. Null otherwise. */
  decisionStep: string | null;
}

export interface RunRecord {
  check: CheckPayload;
  source: EventSource;
  truncated?: string[];
}

const DAY_MS = 86_400_000;

/** Only http(s) URLs become links (3.0: model output and anything else stay text). */
export function safeUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:"
      ? parsed.toString()
      : null;
  } catch {
    return null;
  }
}

/** Whole days from today (UTC) to an ISO date; negative once it has passed. */
export function daysUntil(iso: string, nowMs: number): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return null;
  const target = Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
  );
  const today = new Date(nowMs);
  const start = Date.UTC(
    today.getUTCFullYear(),
    today.getUTCMonth(),
    today.getUTCDate(),
  );
  return Math.round((target - start) / DAY_MS);
}

export function statusOf(
  state: MigrationRow["state"],
  regressions: number,
): Status {
  switch (state) {
    case "regression":
      return {
        text: plural(Math.max(regressions, 1), "regression"),
        appearance: "removed",
      };
    case "clean":
      return { text: "No regression", appearance: "success" };
    case "unmeasurable":
      return { text: "Couldn't measure", appearance: "moved" };
    case "error":
      return { text: "No result", appearance: "default" };
    // Not "Resolved": Jira's own Resolution field means something else, and the status is the team's (copy review).
    case "resolved":
      return { text: "No longer used", appearance: "success" };
    default:
      return { text: "Not checked yet", appearance: "new" };
  }
}

export function retirementLine(
  row: MigrationRow,
  nowMs: number,
): RetirementLine | null {
  const href = safeUrl(row.sourceUrl);
  const link = href ? { href, text: vendorPageName(href) } : null;
  const readDate = row.fetchedAt ? displayDate(row.fetchedAt) : null;
  const read = link && readDate ? `checked ${readDate}` : null;
  const source = link
    ? null
    : readDate
      ? `From Modelpin's registry (vendor page checked ${readDate})`
      : "From Modelpin's registry";
  if (!row.retiredAt) {
    if (!row.registryKnown && !row.vendorStatus) return null;
    const text =
      row.vendorStatus === "retired"
        ? "Retired, date not published"
        : "No retirement date published";
    return { text, link, read, source };
  }
  const days = daysUntil(row.retiredAt, nowMs);
  const date = displayDate(row.retiredAt);
  let text: string;
  // The retirement day itself reads as retired, as the status and the title do (audit 16 Nov 2026, D3-5).
  if (days === null) text = `Retires ${date}`;
  else if (days <= 0) text = `Retired ${date}`;
  else
    text = `Retires ${date} · ${days === 1 ? "1 day left" : `${days} days left`}`;
  return { text, link, read, source };
}

const OPEN_A_PR =
  "To check a replacement, open a pull request that switches the model.";

/** A repository scan's row: no check ever reaches it, since its ids are the scan's own (domain/live.ts). */
function isScanRow(row: MigrationRow): boolean {
  return row.scan === true && !row.sample;
}

/** A model a Jira admin added by hand (domain/added.ts): tracked by its date, and no check ever reaches it either. */
function isAddedRow(row: MigrationRow): boolean {
  return isAddedRepo(row.repoKey) && !row.sample;
}

const ADDED_NEXT_STEP =
  "A Jira admin added it as a model your team calls, so Modelpin has only the registry's facts for it. To test a replacement, add Modelpin to a pipeline you control (Modelpin, Setup, step 3 Pipeline snippets). That pipeline's results go to a separate work item.";

/**
 * The status lozenge for a stored migration. A repository scan's model that is still in use says "Scan only": "Not
 * checked yet" would promise a check that can't come (Gate 2 review, 14 Nov 2026), and "tested" already means the
 * GitHub snippet's own state in Setup (copy review).
 */
export function rowStatus(row: MigrationRow, regressions: number): Status {
  if (row.state === "watching" && isScanRow(row))
    return { text: "Scan only", appearance: "default" };
  if (row.state === "watching" && isAddedRow(row))
    return { text: "Registry only", appearance: "default" };
  // A Jira admin stopped tracking it (added.ts): "No longer used" would say the team stopped calling it.
  if (row.state === "resolved" && isAddedRow(row))
    return { text: "Not tracked", appearance: "default" };
  return statusOf(row.state, regressions);
}

/**
 * A scan names a public repository the site may not own, and a check from any pipeline lands on the pipeline's own
 * migration, never on the scan's (keys.migrationId), so the scan's work item says where a test's result goes.
 */
function scanNextStep(row: MigrationRow): string {
  return `A repository scan of ${repoName(row.repoKey)} found it; a scan calls no model. To test a replacement, add Modelpin to a pipeline you control (Modelpin, Setup, step 3 Pipeline snippets). Its results go to a separate work item.`;
}

function watchingSentence(
  row: MigrationRow,
  nowMs: number,
  hasRuns: boolean,
): string {
  const model = row.currentModel;
  const vendor = providerName(row.provider) ?? "the vendor";
  const scan = isScanRow(row);
  const added = isAddedRow(row);
  const next = scan ? scanNextStep(row) : added ? ADDED_NEXT_STEP : OPEN_A_PR;
  if (row.retiredAt) {
    const days = daysUntil(row.retiredAt, nowMs);
    const verb = days !== null && days <= 0 ? "retired" : "retires";
    const when = `${model} ${verb} on ${displayDate(row.retiredAt)}`;
    if (scan || added) return `${when}. ${next}`;
    // The [Live demo] work item before its result: a judge can't open a pull request on the demo repository, and the
    // check is already on its way (C3, U6). That section is a Jira admin's, and a check stopped on the way never
    // arrives, so the line says who can look and that another can be started (review of 3.21.0).
    if (isLiveRepo(row.repoKey) && !row.sample)
      return hasRuns
        ? `${when}. Earlier checks are under Run history; a Jira admin can see where the latest live check has got to in the Live check section on the Modelpin page.`
        : `${when}, and no live check result has arrived yet. A Jira admin can see where the latest live check has got to, or start another, in the Live check section on the Modelpin page.`;
    return hasRuns
      ? `${when}. Earlier checks are under Run history; to check a replacement now, open a pull request that switches the model.`
      : `${when}, and no replacement has been checked yet. To check one, open a pull request that switches the model.`;
  }
  if (row.registryKnown === false)
    return `Modelpin has no retirement facts for ${model}. ${next}`;
  if (row.vendorStatus === "retired")
    return `${model} is retired, and ${vendor} hasn't published the date. ${next}`;
  if (row.vendorStatus === "deprecated")
    return `${model} is deprecated, and ${vendor} hasn't published a retirement date. ${next}`;
  return `No retirement date is published for ${model}. ${next}`;
}

const CHECK_STATES: ReadonlySet<MigrationRow["state"]> = new Set([
  "regression",
  "clean",
  "unmeasurable",
  "error",
]);

/** The one-sentence summary (3.1), from stored facts only. The release sentence needs context (phase 2). */
export function summarySentence(
  row: MigrationRow,
  latest: RunRecord | null,
  nowMs: number,
  hasRuns = false,
  release: string | null = null,
): string {
  // The model is gone from the watched branch, but a switch work item planned for a release still has to ship
  // (merged isn't shipped), so the release sentence follows when there is one (SAM, 10 Nov 2026).
  if (row.state === "resolved" && isAddedRow(row))
    return [
      `A Jira admin stopped tracking ${row.currentModel} in Modelpin, so Modelpin no longer plans its switch. To track it again, add it again under Add a model your team calls.`,
      release,
    ]
      .filter(Boolean)
      .join(" ");
  if (row.state === "resolved")
    return [
      `Modelpin no longer finds ${row.currentModel} in ${repoName(row.repoKey)}, so it has stopped tracking this migration.`,
      release,
    ]
      .filter(Boolean)
      .join(" ");
  if (CHECK_STATES.has(row.state) && !latest)
    return "Modelpin has this migration's latest outcome but not its details, so the evidence can't be shown. Run the check again to see them.";
  if (!latest || row.state === "watching")
    return [watchingSentence(row, nowMs, hasRuns), release]
      .filter(Boolean)
      .join(" ");
  const next = nextStep(
    latest.check,
    latest.source,
    isLiveRepo(latest.source?.repo_key ?? ""),
  );
  return [outcomeSentence(latest.check), release, next]
    .filter(Boolean)
    .join(" ");
}

const VERDICT_ORDER: Record<string, number> = {
  regression: 0,
  insufficient_evidence: 1,
  changed_minor: 2,
  unchanged: 3,
};

const VERDICT_APPEARANCE: Record<string, LozengeAppearance> = {
  regression: "removed",
  insufficient_evidence: "moved",
  changed_minor: "inprogress",
  unchanged: "success",
};

/** The one number of runs every compared scenario used on each side, or null. Confirmation replays aren't
 *  counted here: Modelpin scores the second set on its own. */
function runsEach(check: CheckPayload): number | null {
  const runs = new Set(
    check.results.flatMap((r) => [
      r.signals.baseline_runs,
      r.signals.candidate_runs,
    ]),
  );
  const [only] = [...runs];
  return runs.size === 1 && typeof only === "number" && only > 0 ? only : null;
}

function scope(check: CheckPayload): string {
  const total = comparedCount(check) + check.not_compared.length;
  if (total === 0) return "No scenarios compared";
  const scenarios = plural(total, "scenario");
  const each = runsEach(check);
  return each ? `${scenarios}, ${plural(each, "run")} per model` : scenarios;
}

function overrideLine(id: string, mode: MatchMode): string {
  return `${id} accepted with ${mode} matching, set in its scenario file.`;
}

/**
 * `advice`: false for a check opened from Run history. Its next step ("run the pipeline again", "fix the prompt")
 * belonged to its own time; the latest check carries the current one, so an earlier check never repeats it.
 */
export function checkView(
  check: CheckPayload,
  checkedAt: number | null,
  source: EventSource | null = null,
  truncated: readonly string[] = [],
  advice = true,
): CheckView {
  const regressions = check.results.filter((r) => r.verdict === "regression");
  const m = unmeasurable(check);
  const measuredAny = comparedCount(check) + check.not_compared.length > 0;
  // Without advice, a check that measured nothing still says where its reason is: the log names it, not a next step.
  const next = advice
    ? nextStep(check, source, isLiveRepo(source?.repo_key ?? ""))
    : logName(source)
      ? `The log of ${logName(source)} has the details.`
      : null;
  const logText = logName(source);
  const rerun =
    source?.ci === "github"
      ? "the workflow"
      : source?.ci === "bitbucket"
        ? "the pipeline"
        : "the check";
  // The headline already says every regression was confirmed; then the lines don't repeat it (copy review).
  const keepConfirmed = !allRegressionsConfirmed(check);
  let message: CheckView["message"] = null;
  if (check.outcome === "regression" && regressions.length > 0) {
    message = {
      appearance: "error",
      // The count is already in the lozenge and the headline (copy review, 10 Nov 2026).
      title: "What regressed",
      lines: [
        ...regressions.map(
          (r) =>
            `${r.scenario_id}: ${plainExplanation(r.explanation, { keepConfirmed })}`,
        ),
        ...(advice
          ? [
              // The live demo's pipeline isn't the viewer's to run again (C3): the advice is for their own repository.
              isLiveRepo(source?.repo_key ?? "")
                ? `On your own repository, fix the prompt or code and run ${rerun} again, or test another model, before the switch ships.`
                : `Fix the prompt or code and run ${rerun} again, or test another model, before the switch ships.`,
            ]
          : []),
      ],
    };
  } else if (check.outcome === "unmeasurable") {
    message = {
      appearance: "warning",
      title: "Couldn't measure this switch",
      lines: [
        m > 0
          ? advice
            ? `See why under Not measured below, then run ${rerun} again.`
            : "See why under Not measured below."
          : `Modelpin couldn't compare any scenario. ${next ?? ""}`.trim(),
      ],
    };
  } else if (check.outcome === "error") {
    message = {
      appearance: "warning",
      title: "Check gave no result",
      lines: [`Nothing about this switch was measured. ${next ?? ""}`.trim()],
    };
  }

  const named = (id: string) => {
    const name = scenarioName(source?.repo_key, id);
    return name ? { name } : {};
  };
  const scenarios: ScenarioRow[] = [...check.results]
    .sort(
      (a, b) =>
        (VERDICT_ORDER[a.verdict] ?? 9) - (VERDICT_ORDER[b.verdict] ?? 9) ||
        a.scenario_id.localeCompare(b.scenario_id),
    )
    .map((r) => ({
      id: r.scenario_id,
      ...named(r.scenario_id),
      verdict: verdictLabel(r.verdict),
      appearance: VERDICT_APPEARANCE[r.verdict] ?? "default",
      // Said once: when the headline says each regression was confirmed, the rows don't repeat it (copy pass, 10 Nov).
      whatChanged: plainExplanation(r.explanation, { keepConfirmed }),
      raw: firstLine(r.explanation),
      // For an unchanged scenario Modelpin's number is its smallest p-value, not a confidence that nothing changed,
      // so it isn't shown as a percentage (modelpin/diff/__init__.py).
      confidence:
        r.verdict === "insufficient_evidence"
          ? "Not measured"
          : r.verdict === "unchanged"
            ? "—"
            : `${Math.round(r.confidence * 100)}%`,
      example:
        r.example && (r.example.baseline || r.example.candidate)
          ? r.example
          : null,
    }));
  for (const id of [...check.not_compared].sort())
    scenarios.push({
      id,
      ...named(id),
      verdict: "Couldn't measure",
      appearance: "moved",
      whatChanged:
        "Not compared: this scenario changed since the baseline, or has no baseline. Record a new baseline to compare it.",
      raw: "",
      confidence: "Not measured",
      example: null,
    });

  const coverage = plainCoverageNotes(check.coverage_notes);
  const notMeasured = [
    ...coverage,
    ...Object.entries(check.match_overrides)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([id, mode]) => overrideLine(id, mode)),
    ...(truncated.includes("unchanged_results")
      ? [
          "Some unchanged scenarios aren't listed: the run was too large to send in full. The counts include them.",
        ]
      : []),
    ...(truncated.includes("examples")
      ? [
          "Some examples were shortened or left out so the results fit in one message to Jira.",
        ]
      : []),
  ];
  let notMeasuredEmpty: string | null = null;
  if (notMeasured.length === 0) {
    if (check.outcome === "unmeasurable")
      notMeasuredEmpty = logText
        ? `Modelpin didn't list what it couldn't measure. The log of ${logText} has the details.`
        : "Modelpin didn't list what it couldn't measure. The check's output has the details.";
    else if (check.outcome === "error") notMeasuredEmpty = null;
    else if (m > 0)
      notMeasuredEmpty = `${plural(m, "scenario")} couldn't be measured; ${m === 1 ? "it's" : "they're"} marked Couldn't measure in the table. Modelpin gave no other notes.`;
    else notMeasuredEmpty = "Modelpin reported nothing it couldn't measure.";
  }

  const variant = liveVariantOf(source);
  return {
    fromModel: check.from_model,
    toModel: check.to_model,
    ...(variant ? { prompt: VARIANT_LABELS[variant].prompt } : {}),
    measuredAny,
    log:
      logText && (check.outcome === "unmeasurable" || check.outcome === "error")
        ? {
            text: logText,
            href: source
              ? repositoryUrl(source.repo_key, source.build_url)
              : null,
          }
        : null,
    scope: scope(check),
    runsEach: runsEach(check),
    checkedAt,
    badges: measuredAny
      ? [
          { label: "Regressions", count: check.counts.regression },
          { label: "Minor changes", count: check.counts.changed_minor },
          { label: "Unchanged", count: check.counts.unchanged },
          { label: "Couldn't measure", count: m },
        ]
      : [],
    message,
    scenarios: measuredAny ? scenarios : [],
    notMeasured,
    notMeasuredEmpty,
    notMeasuredBrief: briefCoverage(
      check.coverage_notes,
      notMeasured.length - coverage.length,
    ),
    regressionsConfirmed: !keepConfirmed,
  };
}

/** Run history's length. Ten, not the spec's first five: a migration that tried three candidates, each more than once,
 *  would otherwise push its first check out of reach (SUP-6 had six runs by 10 Nov 2026). */
export const RUN_HISTORY = 10;

/** `sources` holds only records that belong to this migration, so a run is viewable when its source is there. */
export function runRows(
  checkruns: CheckrunRow[],
  sources: Map<string, EventSource>,
  latestRunKey: string | null = null,
): RunRow[] {
  return [...checkruns]
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, RUN_HISTORY)
    .map((run) => {
      const source = sources.get(run.runKey);
      const prId = run.prId ?? source?.pr_id ?? null;
      const build = source?.build_number ?? null;
      const variant = liveVariantOf(source);
      return {
        ...(variant ? { prompt: VARIANT_LABELS[variant].prompt } : {}),
        runKey: run.runKey,
        at: run.createdAt,
        local: source?.ci === "local",
        latest: run.runKey === latestRunKey,
        viewable: source !== undefined,
        toModel: run.toModel,
        status: statusOf(run.outcome as MigrationRow["state"], run.regressions),
        pullRequest:
          prId !== null
            ? {
                text: `Pull request #${prId}`,
                href: source
                  ? repositoryUrl(source.repo_key, source.pr_url)
                  : null,
              }
            : null,
        build:
          build !== null
            ? {
                text: runLabel(source?.ci, build),
                href: source
                  ? repositoryUrl(source.repo_key, source.build_url)
                  : null,
              }
            : null,
      };
    });
}

/** Each candidate's newest run. On the live demo a candidate is a replacement and a prompt (its run's branch), so
 *  a clean check on one prompt never stands for the replacement on another; `sources` names each run's prompt. Its
 *  sources are read for the newest runs only (RUN_HISTORY), so on the live demo (`live`) an older run, whose prompt
 *  isn't known, is left out rather than shown without one (code review, 15 Nov 2026). */
export function candidates(
  checkruns: CheckrunRow[],
  viewable: ReadonlySet<string> = new Set(),
  latestRunKey: string | null = null,
  sources: ReadonlyMap<string, EventSource> = new Map(),
  live = false,
): CandidateRow[] {
  const newest = new Map<string, CheckrunRow>();
  const variants = new Map<string, ReturnType<typeof liveVariantOf>>();
  for (const run of checkruns) {
    const variant = liveVariantOf(sources.get(run.runKey));
    if (live && !variant) continue;
    variants.set(run.runKey, variant);
    const key = `${run.toModel}|${variant ?? ""}`;
    const seen = newest.get(key);
    if (!seen || run.createdAt > seen.createdAt) newest.set(key, run);
  }
  if (newest.size < 2) return [];
  return [...newest.values()]
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((run) => ({
      ...(variants.get(run.runKey)
        ? { prompt: VARIANT_LABELS[variants.get(run.runKey)!].prompt }
        : {}),
      toModel: run.toModel,
      status: statusOf(run.outcome as MigrationRow["state"], run.regressions),
      at: run.createdAt,
      runKey: run.runKey,
      latest: run.runKey === latestRunKey,
      viewable: viewable.has(run.runKey),
    }));
}

export function panelView(
  row: MigrationRow,
  latest: RunRecord | null,
  checkruns: CheckrunRow[],
  sources: Map<string, EventSource>,
  nowMs: number,
  due: Deadline | null = null,
  context: ContextRow[] | null = null,
  contextUnavailable = false,
  decision: DecisionView | null = null,
): PanelView {
  const record =
    latest && row.state !== "watching" && row.state !== "resolved"
      ? latest
      : null;
  const check = record?.check ?? null;
  // A decision on the latest check leads the box's next step, as it does the grid's (second review of 3.21.0):
  // after a no-go the box said "Add one so the switch can ship in time" while the grid said to try another
  // replacement, and after the date a go had no step at all.
  // Not on a migration Modelpin has stopped tracking: its box says so, and a step would contradict it.
  const decided =
    decision?.recorded && !decision.recorded.stale && row.state !== "resolved"
      ? decision.recorded.decision
      : null;
  const decisionStep =
    decided === "no-go"
      ? "Try another replacement or prompt."
      : decided === "go" && row.retiredAt && hasPassed(row.retiredAt, nowMs)
        ? `${row.currentModel} retired on ${displayDate(row.retiredAt)}, so ship the switch now.`
        : null;
  // The panel says the late switch once, in the warning under the strip; the box has no strip, so it says it here.
  const release = due?.sentence ?? null;
  const releaseAndLate =
    decided === "no-go"
      ? null
      : [due?.sentence, due?.lateSentence].filter(Boolean).join(" ") || null;
  const summary = summarySentence(
    row,
    record,
    nowMs,
    checkruns.length > 0,
    releaseAndLate,
  );
  return {
    sample: row.sample,
    live: !row.sample && isLiveRepo(row.repoKey),
    ...(isScanRow(row)
      ? { origin: "scan" as const }
      : isAddedRow(row)
        ? { origin: "added" as const }
        : {}),
    status: rowStatus(
      row,
      row.latestRegressions ?? check?.counts.regression ?? 0,
    ),
    summary,
    headline: check
      ? [outcomeSentence(check), release].filter(Boolean).join(" ")
      : row.state === "resolved"
        ? // The late switch is said once, in the warning under the strip, as for a check.
          summarySentence(row, null, nowMs, checkruns.length > 0, release)
        : summary,
    deadline: due,
    context,
    contextUnavailable,
    decisionStep,
    retirement: retirementLine(row, nowMs),
    check: check
      ? checkView(
          check,
          row.lastCheckedAt ?? null,
          record?.source ?? null,
          record?.truncated ?? [],
        )
      : null,
    runs: runRows(checkruns, sources, row.latestRunKey ?? null),
    candidates: candidates(
      checkruns,
      new Set(sources.keys()),
      row.latestRunKey ?? null,
      sources,
      !row.sample && isLiveRepo(row.repoKey),
    ),
    decision,
  };
}

// ---- Loading (behind ports, so the access rules are tested) ---------------------------------------------------

export interface PanelPorts extends LookupPorts {
  /** The space's versions, read as the user; null when they can't be read. */
  releases(projectKey: string): Promise<Release[] | null>;
  /** A work item's fix versions, read as the user; null when they can't browse it. */
  fixVersions(issueKey: string): Promise<SwitchItem | null>;
  /** What the consumer stored about the migration's work items (`jira-keys:<id>`). */
  storedKeys(migrationId: string): Promise<StoredKeys | null>;
  /** The lead of the component named after the repository, else the space lead, read as the user. */
  /** `componentName` null: no component to look for (an added model), so the space lead. */
  owner(
    projectKey: string,
    componentName: string | null,
  ): Promise<Owner | null>;
  /** A work item's summary, read as the user; null when they can't browse it. */
  summary(issueKey: string): Promise<string | null>;
  runRecord(runKey: string): Promise<RunRecord | null>;
  /** The migration's checkrun rows, newest first, at most 20. */
  checkruns(migrationId: string): Promise<CheckrunRow[]>;
  /** The decision recorded on the migration (domain/decision.ts), or null. */
  decisionRecord(migrationId: string): Promise<DecisionRecord | null>;
  /** The author of a comment on the work item, read as the user: "gone" when it was deleted. */
  commentAuthor(issueKey: string, commentId: string): Promise<CommentAuthor>;
  nowMs(): number;
}

export type PanelResult =
  | { ok: true; view: PanelView }
  | { ok: false; error: "invalid" | "no-access" | "not-migration" | "failed" };

/** The context block's rows; work items the viewer can't browse are left out without a trace. */
async function loadContext(
  ports: PanelPorts,
  migrationId: string,
  row: MigrationRow,
): Promise<ContextRow[] | null> {
  const projectKey = row.projectKey;
  if (!projectKey) return null;
  const stored = await ports.storedKeys(migrationId);
  const keys = [
    ...new Set([
      ...(stored?.switchKeys ?? []).slice(0, 3),
      ...(stored?.historyKeys ?? []).slice(0, 5),
    ]),
  ].filter((k) => k.startsWith(`${projectKey}-`) && ISSUE_KEY.test(k));
  // Independent reads run together: each view of a migration work item waits for the slowest one, not the sum.
  const [summaries, owner] = await Promise.all([
    Promise.all(keys.map((key) => ports.summary(key))),
    // An added model has no repository, so no component of its name (code review of release B, 19 Nov 2026).
    ports.owner(
      projectKey,
      isAddedRepo(row.repoKey) ? null : repoName(row.repoKey),
    ),
  ]);
  const visible = new Map<string, string>();
  keys.forEach((key, i) => {
    const summary = summaries[i];
    if (summary !== null && summary !== undefined) visible.set(key, summary);
  });
  return contextRows({
    repoKey: row.repoKey,
    projectKey,
    owner,
    stored,
    visible,
  });
}

/**
 * The first late switch work item of a migration, as the panel's warning shows it, for the Retiring models list:
 * the same releases, fix versions and rules, read as the user (design review, 11 Nov 2026: the list never showed
 * the switch planned too late). Null when there's none, or when a read fails.
 */
export async function lateSwitchOf(
  ports: PanelPorts,
  row: MigrationRow,
  nowMs: number,
  releases: Release[] | null = null,
): Promise<{ text: string; source: string } | null> {
  const projectKey = row.projectKey;
  if (!projectKey || !row.retiredAt) return null;
  const migrationId = keys.migrationId(
    row.repoKey,
    row.currentModel,
    row.sample,
  );
  const read = row.latestRunKey
    ? await ports.runRecord(row.latestRunKey)
    : null;
  const latest = read && belongsTo(read, row) ? read : null;
  // Real switch work comes only from the latest check's work item keys: with none in this space, there's nothing
  // to read (pre-production review, 11 Nov 2026: one burst of Jira reads per row on a busy site).
  // The live demo's keys name the demo repository's commits, never this site's work (defect review, 12 Nov 2026).
  if (
    !row.sample &&
    (isLiveRepo(row.repoKey) ||
      !(latest?.source.jira_keys ?? []).some((k) =>
        k.startsWith(`${projectKey}-`),
      ))
  )
    return null;
  // The list has already read the space's releases; the deadline reuses them instead of reading them again.
  const due = await loadDeadline(
    releases ? { ...ports, releases: async () => releases } : ports,
    migrationId,
    row,
    latest,
    nowMs,
  );
  const late = due?.late[0];
  if (!late) return null;
  // The short form the context box uses ("But SUP-4, which makes the switch, is planned for v2.4, 19 days after it
  // retires."), without its "But", and only the first work item's sentence, so the text and its source agree.
  const first = due?.lateSentence?.split(/ (?=But )/)[0];
  const brief = first?.replace(/^But (\S)/, (_m, c: string) => c.toUpperCase());
  return { text: brief ?? late.body, source: late.source };
}

/** Releases and the switch work items' fix versions, read as the user. Missing pieces leave the line out. */
async function loadDeadline(
  ports: PanelPorts,
  migrationId: string,
  row: MigrationRow,
  latest: RunRecord | null,
  nowMs: number,
): Promise<Deadline | null> {
  const projectKey = row.projectKey;
  const retiredAt = row.retiredAt;
  if (!projectKey || !retiredAt || !/^\d{4}-\d{2}-\d{2}$/.test(retiredAt))
    return null;
  // Sample data reads only its own releases: the [Sample] ones its load created in the space (by id), else the bundled
  // example plan. The space's real releases are never mixed in.
  const stored = row.sample ? await ports.storedKeys(migrationId) : null;
  const sampleIds = stored?.releaseIds;
  const plan: SamplePlanMode = !row.sample
    ? false
    : sampleIds && sampleIds.length > 0
      ? "space"
      : "example";
  const releases =
    plan === "example"
      ? sampleReleases(undefined, null)
      : plan === "space"
        ? sampleReleases(sampleIds, await ports.releases(projectKey))
        : await ports.releases(projectKey).then((r) => r && ownReleases(r));
  if (!releases) return null;
  // Never from the live demo's run: its keys are the shared demo repository's, never this site's (audit 16 Nov, D3-7).
  const named = row.sample
    ? (stored?.switchKeys ?? [])
    : isLiveRepo(row.repoKey)
      ? []
      : (latest?.source.jira_keys ?? []);
  const keys = named
    .filter((k) => k.startsWith(`${projectKey}-`) && ISSUE_KEY.test(k))
    .slice(0, 3);
  const switches = (
    await Promise.all(keys.map((key) => ports.fixVersions(key)))
  )
    .filter((item): item is SwitchItem => item !== null)
    // Read as the viewer, so only a work item they can browse is named; a sample one keeps only the sample's plan.
    .map((item) => (row.sample ? sampleSwitchPlan(sampleIds, item) : item));
  const today = new Date(nowMs).toISOString().slice(0, 10);
  // Once the model is gone from the watched branch, the deadline matters only while switch work the latest check
  // named still has to ship before the date: merged isn't shipped (SAM, 10 Nov 2026).
  if (row.state === "resolved" && (switches.length === 0 || retiredAt < today))
    return null;
  const due = deadline(
    projectKey,
    row.currentModel,
    retiredAt,
    releases,
    switches,
    today,
    plan,
  );
  return due.strip.length > 2 || due.sentence || due.late.length > 0
    ? due
    : null;
}

/** The viewer's date when the page sent a plausible one (within a day of UTC's), else UTC's: days left and
 *  "Today" follow the viewer's calendar, not the server's (defect review, 9 Nov 2026). */
/**
 * The viewer's UTC offset as the page sends it (Date.getTimezoneOffset: minutes behind UTC, -330 in IST), so an
 * instant shown as a day (a decision's) falls on the viewer's calendar, as the work item's box shows it. Anything
 * else, or more than 14 hours either way, is UTC.
 */
export function viewerOffset(sent: unknown): number {
  return typeof sent === "number" &&
    Number.isInteger(sent) &&
    Math.abs(sent) <= 14 * 60
    ? sent
    : 0;
}

export function viewerToday(nowMs: number, sent: unknown): string {
  const utc = new Date(nowMs).toISOString().slice(0, 10);
  if (typeof sent !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(sent)) return utc;
  const gap = Math.abs(
    Date.parse(`${sent}T00:00:00Z`) - Date.parse(`${utc}T00:00:00Z`),
  );
  return gap <= DAY_MS ? sent : utc;
}

/** Runs a lookup that only adds context; a failure leaves that part out instead of hiding the evidence. */
async function optional<T>(
  load: () => Promise<T | null>,
): Promise<{ value: T | null; failed: boolean }> {
  try {
    return { value: await load(), failed: false };
  } catch {
    return { value: null, failed: true };
  }
}

/**
 * The lozenge on the closed Model migration box (the manifest's dynamicProperties): the same status the Retiring
 * models grid gives the work item. findMigration checks the browse permission as the user before reading anything
 * stored, so a work item key from a forged call, or one the viewer can't see, gets null and Jira shows no lozenge
 * (SPIKES W1).
 */
export async function contextStatus(
  ports: LookupPorts,
  issueKey: unknown,
): Promise<Status | null> {
  const found = await findMigration(ports, issueKey);
  return found.ok
    ? rowStatus(found.row, found.row.latestRegressions ?? 0)
    : null;
}

/**
 * BUILD_BRIEF 7.6 read rule: the browse check runs as the user before anything stored is read, so a user who
 * can't see the work item learns nothing, not even whether it is a migration.
 */
export async function loadPanel(
  ports: PanelPorts,
  issueKey: unknown,
  sentToday: unknown = null,
): Promise<PanelResult> {
  const found = await findMigration(ports, issueKey);
  if (!found.ok) return found;
  const runs = await ports.checkruns(found.id);
  const newest = [...runs]
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, RUN_HISTORY);
  const records = new Map<string, RunRecord>();
  const wanted = [
    ...new Set([
      ...newest.map((r) => r.runKey),
      ...(found.row.latestRunKey ? [found.row.latestRunKey] : []),
    ]),
  ];
  // Independent reads run together, so ten rows cost about one read's wait.
  const read = await Promise.all(wanted.map((key) => ports.runRecord(key)));
  wanted.forEach((runKey, i) => {
    const record = read[i];
    if (record && belongsTo(record, found.row)) records.set(runKey, record);
  });
  const sources = new Map<string, EventSource>();
  for (const [runKey, record] of records) sources.set(runKey, record.source);
  const latest = found.row.latestRunKey
    ? (records.get(found.row.latestRunKey) ?? null)
    : null;
  // Midday of the viewer's date: every date rule below works on calendar days.
  const now = Date.parse(`${viewerToday(ports.nowMs(), sentToday)}T12:00:00Z`);
  const row = found.row;
  const [due, context, decided] = await Promise.all([
    // A migration whose model is gone shows its deadline only while its switch work still has to ship (loadDeadline).
    optional(() => loadDeadline(ports, found.id, row, latest, now)),
    optional(() => loadContext(ports, found.id, row)),
    optional(() => loadDecision(ports, found.issueKey, found.id)),
  ]);
  return {
    ok: true,
    view: panelView(
      row,
      latest,
      runs,
      sources,
      now,
      due.value,
      context.value,
      due.failed || context.failed,
      decisionView(
        row,
        latest,
        decided.value?.record ?? null,
        runs,
        decided.value?.author ?? null,
        decided.failed,
        new Date(now).toISOString().slice(0, 10),
        (runKey) => {
          const variant = liveVariantOf(sources.get(runKey));
          return variant ? promptPhrase(variant) : null;
        },
      ),
    ),
  };
}

// ---- One check from Run history (View results) -----------------------------------------------------------------

/** A check opened from Run history or Candidates tested: its own outcome, table, examples and Not measured block. */
export interface RunView {
  runKey: string;
  /** When the run was sent; the page shows it as a date in the viewer's time zone. */
  at: number;
  /** The migration's latest check. */
  latest: boolean;
  /** Modelpin stopped tracking the migration after this check (its model is gone from the repository). */
  stoppedTracking: boolean;
  sample: boolean;
  /** A [Live demo] check of the demo bot, so the dialog says so as the box and the panel do (audit 21 Nov, E-COPY-02). */
  live: boolean;
  status: Status;
  headline: string;
  check: CheckView;
  pullRequest: RunRow["pullRequest"];
  build: RunRow["build"];
  local: boolean;
}

export type RunResult =
  | { ok: true; run: RunView }
  | {
      ok: false;
      error: "invalid" | "no-access" | "not-migration" | "not-found" | "failed";
    };

export type RunPorts = LookupPorts &
  Pick<PanelPorts, "runRecord" | "checkruns">;

const RUN_KEY = /^[0-9a-f]{64}$/;

/**
 * The same read rule as the panel: the run key is checked for shape, then browse is checked as the user, and only
 * a run listed for this work item's own migration, whose record names the same repository and model, is shown. Any
 * other run key gets "not-found", so it can't be used to read another migration's evidence.
 */
export async function loadRun(
  ports: RunPorts,
  issueKey: unknown,
  runKey: unknown,
): Promise<RunResult> {
  if (typeof runKey !== "string" || !RUN_KEY.test(runKey))
    return { ok: false, error: "invalid" };
  const found = await findMigration(ports, issueKey);
  if (!found.ok) return found;
  const run = (await ports.checkruns(found.id)).find(
    (r) => r.runKey === runKey && r.migrationKey === found.id,
  );
  if (!run) return { ok: false, error: "not-found" };
  const record = await ports.runRecord(runKey);
  if (
    !record ||
    record.check.run_key !== runKey ||
    !belongsTo(record, found.row)
  )
    return { ok: false, error: "not-found" };
  return { ok: true, run: runView(found.row, run, record) };
}

export function runView(
  row: MigrationRow,
  run: CheckrunRow,
  record: RunRecord,
): RunView {
  const check = record.check;
  const latest = run.runKey === row.latestRunKey;
  const [listed] = runRows(
    [run],
    new Map([[run.runKey, record.source]]),
    row.latestRunKey ?? null,
  );
  return {
    runKey: run.runKey,
    at: run.createdAt,
    latest,
    stoppedTracking: latest && row.state === "resolved",
    sample: row.sample,
    live: !row.sample && isLiveRepo(row.repoKey),
    status: statusOf(check.outcome, check.counts.regression),
    headline: outcomeSentence(check, latest ? "last" : "this"),
    // The latest check of a migration still tracked keeps its next step; any other is history (checkView).
    check: checkView(
      check,
      run.createdAt,
      record.source,
      record.truncated ?? [],
      latest && row.state !== "resolved",
    ),
    pullRequest: listed?.pullRequest ?? null,
    build: listed?.build ?? null,
    local: listed?.local ?? false,
  };
}

/** The recorded decision and who posted it, read as the viewer; the decision without a name if that fails. */
async function loadDecision(
  ports: PanelPorts,
  issueKey: string,
  migrationId: string,
): Promise<{ record: DecisionRecord; author: CommentAuthor } | null> {
  const record = await ports.decisionRecord(migrationId);
  if (!record) return null;
  const author = await optional(() =>
    ports.commentAuthor(issueKey, record.commentId),
  );
  return { record, author: author.value };
}
