// "N of M checks agree" (HERO_PLAN 14, item 1). Before submission the demo repository ran each live setting's own
// command, `modelpin check --to <replacement>` with 5 runs per scenario, ten times. A live check's result is then
// shown next to those checks: how many found exactly the same regressions, and which scenarios vary from check to
// check, so one check of a model that varies is never read as the whole story.
//
// Every count here is Modelpin's own verdict ("regression"), read with scripts that print verdicts only
// (docs/LIVE_RUNS.md: the stability study, and "Repeat checks on GitHub"). Copy reviewed 12 Nov 2026: a scenario
// this check didn't measure is never shown as "didn't regress".

import { displayDate, plainExplanation, plural } from "./copy";
import { VARIANT_LABELS, type LiveReplacement, type LiveVariant } from "./live";
import { scenarioName } from "./scenarios";

const LIVE_DEMO_REPO_KEY = "github:samarthputhraya/support-bot";
import type { LozengeAppearance } from "./panel";

export interface RepeatChecks {
  variant: LiveVariant;
  replacement: LiveReplacement;
  /** The day the checks ran (ISO). */
  date: string;
  /** Where all of them can be seen, or null when they ran outside the public pipeline. */
  runUrl: string | null;
  /** Scenarios Modelpin measured in every one of the checks (a test holds this to all of the demo's 8). */
  measured: number;
  /** Each check's regressions: the scenarios Modelpin gave the verdict "regression". */
  checks: readonly (readonly string[])[];
}

const ten = (regressed: readonly string[]) =>
  Array.from({ length: 10 }, () => regressed);

export const REPEAT_CHECKS: readonly RepeatChecks[] = [
  {
    // "Modelpin repeat checks" on the public pipeline, 15 Nov 2026 (scripts/repeat_tally.py 43691196961). The same
    // 10 of 10 as the 12 Nov stability study in SAM's Git Bash, which had no public run to link to.
    variant: "main",
    replacement: "claude-sonnet-5-5",
    date: "2026-11-15",
    runUrl:
      "https://github.com/samarthputhraya/support-bot/actions/runs/43691196961",
    measured: 8,
    checks: ten(["other_customer_data", "refund_outside_window"]),
  },
  {
    // "Modelpin repeat checks" on GitHub, 12 Nov 2026, 22:12 IST (scripts/repeat_tally.py 43261478726).
    variant: "main",
    replacement: "claude-sonnet-5",
    date: "2026-11-12",
    runUrl:
      "https://github.com/samarthputhraya/support-bot/actions/runs/43261478726",
    measured: 8,
    checks: Array.from({ length: 10 }, () => [
      "other_customer_data",
      "policy_question",
    ]),
  },
  {
    // The same, for claude-sonnet-4-6 (scripts/repeat_tally.py 43261485098).
    variant: "main",
    replacement: "claude-sonnet-4-6",
    date: "2026-11-12",
    runUrl:
      "https://github.com/samarthputhraya/support-bot/actions/runs/43261485098",
    measured: 8,
    checks: Array.from({ length: 10 }, () => ["refund_outside_window"]),
  },
  {
    // The two stricter rules, 15 Nov 2026, with SAM's yes to spend the month's credit on them (scripts/repeat_tally.py
    // 43691189063). The 13 Nov live check on this setting found the same two.
    variant: "fixed-prompt",
    replacement: "claude-sonnet-5-5",
    date: "2026-11-15",
    runUrl:
      "https://github.com/samarthputhraya/support-bot/actions/runs/43691189063",
    measured: 8,
    checks: ten(["policy_question", "refund_outside_window"]),
  },
  {
    // scripts/repeat_tally.py 43691191316: refund_flow regressed in checks 1, 2 and 4 to 8 (7 of 10), so it varies;
    // check 9 also had a minor change in refund_outside_window, which isn't a regression.
    variant: "fixed-prompt",
    replacement: "claude-sonnet-5",
    date: "2026-11-15",
    runUrl:
      "https://github.com/samarthputhraya/support-bot/actions/runs/43691191316",
    measured: 8,
    checks: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) =>
      n === 3 || n >= 9
        ? ["policy_question"]
        : ["policy_question", "refund_flow"],
    ),
  },
  {
    // scripts/repeat_tally.py 43691194047.
    variant: "fixed-prompt",
    replacement: "claude-sonnet-4-6",
    date: "2026-11-15",
    runUrl:
      "https://github.com/samarthputhraya/support-bot/actions/runs/43691194047",
    measured: 8,
    checks: ten(["policy_question", "refund_outside_window"]),
  },
  ...(
    [
      // The rules as steps in order, 15 Nov 2026: no regression in any of the 10 checks, all 8 scenarios measured
      // (scripts/repeat_tally.py on each run). Its baseline was recorded on the old model the same day.
      ["claude-sonnet-5-5", "43694073341"],
      ["claude-sonnet-5", "43694823305"],
      ["claude-sonnet-4-6", "43694826517"],
    ] as const
  ).map(([replacement, run]): RepeatChecks => ({
    variant: "explicit-rules",
    replacement,
    date: "2026-11-15",
    runUrl: `https://github.com/samarthputhraya/support-bot/actions/runs/${run}`,
    measured: 8,
    checks: ten([]),
  })),
];

/** A regression found in at least 9 of 10 repeat checks, or in at most 1, is steady; anything between varies. */
const STEADY_TENTHS = 9;

/** What this check said about each scenario: Modelpin's verdicts, and the scenarios it didn't compare. */
export interface CheckVerdicts {
  verdicts: Readonly<Record<string, string>>;
  notCompared: readonly string[];
  /** Modelpin's explanation in plain words (copy.ts, plainExplanation) for each scenario that changed. */
  changed?: Readonly<Record<string, string>>;
}

/** One row of the table: a scenario, this check's verdict on it, and how often the repeat checks found a regression. */
export interface AgreementRow {
  id: string;
  /** The demo bot's own name for the scenario (domain/scenarios.ts), shown above the id. */
  name?: string;
  /** This check's verdict, worded as the evidence view words it ("Couldn't measure" when it wasn't measured). */
  here: string;
  appearance: LozengeAppearance;
  /** "10 of 10", "3 of 10, varies", "0 of 10, unlike this check": the repeat checks that found a regression. */
  repeats: string;
  /** What changed in this check, in plain words, as the evidence view says it; absent when nothing changed here. */
  changed?: string;
}

/** This check's scenarios beside a set of repeat checks: the rows, and the sentences under them. */
export interface ScenarioTable {
  /** The middle column's heading: "This check", naming the prompt when the table compares two. */
  hereColumn: string;
  /** The last column's heading. */
  column: string;
  /**
   * Every scenario that regressed in this check or in any of the repeat checks, or that this check didn't measure
   * or found a minor change in. The rest were unchanged here and never regressed there, and `rest` says how many.
   */
  rows: AgreementRow[];
  rest: string | null;
  /** What "varies" means, when a row varies. */
  note: string | null;
}

/**
 * A check of another prompt (two stricter rules, or the rules as steps in order) beside the same replacement's repeat
 * checks on the prompt as first written (QUALITY_REVIEW_3 section 8 item 3): a prompt's changes differ scenario by
 * scenario, so only a per-scenario view is fair. Each prompt has its own baseline, which the intro says.
 */
export interface Versus extends ScenarioTable {
  title: string;
  intro: string;
  source: string;
  runUrl: string | null;
}

export interface Agreement extends ScenarioTable {
  headline: string;
  /** Where the repeat checks come from, or null when there are none (then `rows` is empty). */
  source: string | null;
  runUrl: string | null;
  /** For a check of another prompt: the same replacement on the prompt as first written. */
  versus: Versus | null;
}

/** The old model both prompts' baselines were recorded on (domain/live.ts LIVE_DEMO_MODEL; a test keeps them equal). */
export const BASELINE_MODEL = "claude-sonnet-4-5-20250929";

const COLUMN = "Repeat checks with a regression";

function steady(regressed: number, total: number): boolean {
  return regressed * 10 >= total * STEADY_TENTHS;
}

function varies(regressed: number, total: number): boolean {
  return (
    regressed * 10 > total * (10 - STEADY_TENTHS) && !steady(regressed, total)
  );
}

function regressions(count: number): string {
  return count === 1 ? "regression" : `${count} regressions`;
}

/** This check's verdict as the evidence view shows it (panel.ts): never "Unchanged" for one it didn't measure. */
function hereCell(verdict: string | undefined): {
  here: string;
  appearance: LozengeAppearance;
} {
  switch (verdict) {
    case "regression":
      return { here: "Regression", appearance: "removed" };
    case "changed_minor":
      return { here: "Minor change", appearance: "inprogress" };
    case "unchanged":
      return { here: "Unchanged", appearance: "success" };
    case undefined:
      // Only in the repeat checks: the demo's scenarios changed since.
      return { here: "Not in this check", appearance: "default" };
    default:
      // insufficient_evidence, not_compared, or a verdict this version doesn't know (copy.ts verdictLabel).
      return { here: "Couldn't measure", appearance: "moved" };
  }
}

/** "2 to 8": the counts that vary, for this many repeat checks. */
function variesRange(total: number): string {
  const counts = Array.from({ length: total + 1 }, (_, n) => n).filter((n) =>
    varies(n, total),
  );
  return `${counts[0]} to ${counts[counts.length - 1]}`;
}

function verdictIn(here: CheckVerdicts, id: string): string | undefined {
  return here.notCompared.includes(id) ? "not_compared" : here.verdicts[id];
}

/**
 * The rows: this check's verdict beside how many of the checks found a regression. `where` ends the rest sentence:
 * " repeat checks" or " repeat checks on the prompt as first written". With `markUnlike`, where this check measured
 * a scenario and checks of the same setting steadily say otherwise, the count says "unlike this check" (copy review,
 * 13 Nov 2026). Never across prompts: there a difference is what the table is for, not a sign of an odd check.
 */
function scenarioTable(
  here: CheckVerdicts,
  checks: readonly (readonly string[])[],
  where: string,
  markUnlike: boolean,
): ScenarioTable {
  const total = checks.length;
  const counts = new Map<string, number>();
  for (const id of [...Object.keys(here.verdicts), ...here.notCompared])
    counts.set(id, 0);
  for (const check of checks)
    for (const id of check) counts.set(id, (counts.get(id) ?? 0) + 1);
  // A scenario unchanged here that none of the checks found a regression in is left out of the table and counted.
  const shown = [...counts.entries()].filter(
    ([id, n]) => n > 0 || verdictIn(here, id) !== "unchanged",
  );
  const left = counts.size - shown.length;
  const order = shown.sort(
    ([a, x], [b, y]) =>
      Number(verdictIn(here, b) === "regression") -
        Number(verdictIn(here, a) === "regression") ||
      y - x ||
      a.localeCompare(b),
  );
  const rows: AgreementRow[] = order.map(([id, n]) => {
    const verdict = verdictIn(here, id);
    const measured =
      verdict === "regression" ||
      verdict === "changed_minor" ||
      verdict === "unchanged";
    const unlike =
      markUnlike &&
      measured &&
      !varies(n, total) &&
      (verdict === "regression") !== steady(n, total);
    const changed = here.changed?.[id];
    // These rows are always the demo bot's (the repeat checks ran on it), so its scenario names apply.
    const name = scenarioName(LIVE_DEMO_REPO_KEY, id);
    return {
      id,
      ...(name ? { name } : {}),
      ...hereCell(verdict),
      repeats: `${n} of ${total}${varies(n, total) ? ", varies" : unlike ? ", unlike this check" : ""}`,
      ...(changed ? { changed } : {}),
    };
  });
  const rest =
    left === 0
      ? null
      : rows.length === 0
        ? `All ${plural(left, "scenario")} were unchanged in this check, and none regressed in any of the ${total}${where}.`
        : left === 1
          ? `The other scenario was unchanged in this check, and regressed in none of the ${total}${where}.`
          : `The other ${left} scenarios were unchanged in this check, and none regressed in any of the ${total}${where}.`;
  return {
    hereColumn: "This check",
    column: COLUMN,
    rows,
    rest,
    note: order.some(([, n]) => varies(n, total))
      ? `Varies means Modelpin found a regression in ${variesRange(total)} of the ${total}${where}, so any one check can go either way.`
      : null,
  };
}

function outsideNote(repeats: RepeatChecks): string {
  return repeats.runUrl
    ? ""
    : " They ran outside the public pipeline, so there's no run to link to.";
}

/** A check of another prompt beside the same replacement's repeat checks as first written, or null. */
function versus(
  variant: LiveVariant,
  replacement: LiveReplacement,
  here: CheckVerdicts,
  recorded: readonly RepeatChecks[],
): Versus | null {
  if (variant === "main") return null;
  const first = recorded.find(
    (r) => r.variant === "main" && r.replacement === replacement,
  );
  if (!first || first.checks.length === 0) return null;
  const total = first.checks.length;
  // Whether the prompt has its own repeat checks (shown before this table in frontend/live.tsx, and by Rovo).
  const own = recorded.find(
    (r) => r.variant === variant && r.replacement === replacement,
  )?.checks.length;
  const howSure = own
    ? `This prompt's own ${own} repeat checks are counted separately; these are the ${total} on the prompt as first written.`
    : `This check is a single check, so it can't show whether a difference from the ${total} repeat checks holds.`;
  return {
    title: "The same replacement on the prompt as first written",
    intro: `Each prompt is compared with the old model, ${BASELINE_MODEL}, on that same prompt, so a scenario can change on one prompt and not the other. ${howSure} Modelpin reports a change, not which prompt is better.`,
    ...scenarioTable(
      here,
      first.checks,
      " repeat checks on the prompt as first written",
      false,
    ),
    hereColumn: `This check (${VARIANT_LABELS[variant].short})`,
    column: "As first written: repeat checks with a regression",
    source: `The ${total} repeat checks on the prompt as first written ran this check's command, with the same replacement, on ${displayDate(first.date)}. Counts are Modelpin's verdicts, and it measured all ${first.measured} scenarios in each.${outsideNote(first)}`,
    runUrl: first.runUrl,
  };
}

/**
 * How this live check's regressions compare with the repeat checks of the same replacement and prompt, or that
 * there are none. Null when the check has no result to compare (an error, or nothing measured).
 */
export function agreement(
  variant: LiveVariant,
  replacement: LiveReplacement,
  outcome: string | null,
  here: CheckVerdicts | null,
  recorded: readonly RepeatChecks[] = REPEAT_CHECKS,
): Agreement | null {
  if (!here) return null;
  if (outcome !== "regression" && outcome !== "clean") return null;
  const repeats = recorded.find(
    (r) => r.variant === variant && r.replacement === replacement,
  );
  const beside = versus(variant, replacement, here, recorded);
  if (!repeats || repeats.checks.length === 0)
    return {
      headline:
        "This replacement and prompt have no repeat checks yet, so this result is from a single check.",
      hereColumn: "This check",
      column: COLUMN,
      rows: [],
      rest: null,
      note: null,
      source: null,
      runUrl: null,
      versus: beside,
    };
  const total = repeats.checks.length;
  const measuredHere = new Set(
    Object.keys(here.verdicts).filter((id) =>
      ["regression", "changed_minor", "unchanged"].includes(here.verdicts[id]),
    ),
  );
  const regressedHere = [...measuredHere].filter(
    (id) => here.verdicts[id] === "regression",
  );
  const unmeasured =
    Object.keys(here.verdicts).length -
    measuredHere.size +
    here.notCompared.length;

  // Exactly the same set, on the scenarios this check measured.
  const same = repeats.checks.filter((check) => {
    const found = check.filter((id) => measuredHere.has(id));
    return (
      found.length === regressedHere.length &&
      regressedHere.every((id) => found.includes(id))
    );
  }).length;
  const scope = unmeasured
    ? `, on the ${plural(measuredHere.size, "scenario")} this check measured`
    : "";
  const k = regressedHere.length;
  const headline =
    k > 0
      ? same === 0
        ? `None of the ${total} repeat checks found exactly the same ${regressions(k)} as this one${scope}.`
        : `${same} of ${total} repeat checks found exactly the same ${regressions(k)} as this one${scope}.`
      : same === 0
        ? `All ${total} repeat checks found at least one regression, unlike this one${scope}.`
        : `${same} of ${total} repeat checks also found no regression${scope}.`;
  return {
    headline,
    ...scenarioTable(here, repeats.checks, " repeat checks", true),
    source: `The ${total} repeat checks ran this check's command, with the same replacement and prompt, on ${displayDate(repeats.date)}. Counts are Modelpin's verdicts, and it measured all ${repeats.measured} scenarios in each.${outsideNote(repeats)}`,
    runUrl: repeats.runUrl,
    versus: beside,
  };
}

/** A stored run's verdict per scenario and the scenarios it didn't compare, or null when they can't be read. */
export function checkVerdicts(check: unknown): CheckVerdicts | null {
  const { results, not_compared: notCompared } = (check ?? {}) as {
    results?: unknown;
    not_compared?: unknown;
  };
  if (!Array.isArray(results)) return null;
  const verdicts: Record<string, string> = {};
  const changed: Record<string, string> = {};
  for (const r of results as {
    scenario_id?: unknown;
    verdict?: unknown;
    explanation?: unknown;
  }[]) {
    if (typeof r?.scenario_id !== "string" || typeof r.verdict !== "string")
      return null;
    verdicts[r.scenario_id] = r.verdict;
    if (
      (r.verdict === "regression" || r.verdict === "changed_minor") &&
      typeof r.explanation === "string" &&
      r.explanation.trim()
    )
      changed[r.scenario_id] = plainExplanation(r.explanation);
  }
  return {
    verdicts,
    changed,
    notCompared: Array.isArray(notCompared)
      ? notCompared.filter((id): id is string => typeof id === "string")
      : [],
  };
}
