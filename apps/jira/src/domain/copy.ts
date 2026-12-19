// Shared copy rules (BUILD_BRIEF 3.6, docs/DESIGN_SPEC.md sections 3.1, 3.2 and 8). Pure functions only.

import type { CheckPayload, EventSource, Outcome } from "@modelpin/contract";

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

/** "1 Apr 2027" from "2027-04-01"; the input unchanged if it isn't an ISO date. */
export function displayDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!match) return iso;
  const month = MONTHS[Number(match[2]) - 1];
  return month ? `${Number(match[3])} ${month} ${match[1]}` : iso;
}

/** When a live check's or scan's stage happened, in the viewer's own day: the time alone today, else "15 Nov 2026,
 *  <time>". `time` formats the time of day (the page passes the browser's own). */
export function stageTime(
  ms: number | null,
  nowMs: number,
  time: (ms: number) => string,
): string {
  if (ms === null) return "";
  const day = (at: number) => {
    const d = new Date(at);
    return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  };
  return day(ms) === day(nowMs) ? time(ms) : `${day(ms)}, ${time(ms)}`;
}

/** Whether a vendor's date (YYYY-MM-DD...) is today or earlier, in UTC: on that day the model is switched off. */
export function hasPassed(iso: string, nowMs: number): boolean {
  if (!/^\d{4}-\d{2}-\d{2}/.test(iso)) return false;
  return iso.slice(0, 10) <= new Date(nowMs).toISOString().slice(0, 10);
}

export function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

const PROVIDERS: Record<string, string> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  google: "Google",
  groq: "Groq",
  openrouter: "OpenRouter",
  together: "Together AI",
  cerebras: "Cerebras",
};

/** "OpenAI" from "openai"; null for a provider Modelpin doesn't name. */
export function providerName(id: string | null | undefined): string | null {
  return id ? (PROVIDERS[id] ?? null) : null;
}

/** "Deprecated", "Not known": a registry status as a person reads it. */
export function statusWord(status: string | null | undefined): string {
  return status
    ? status.charAt(0).toUpperCase() + status.slice(1)
    : "Not known";
}

/**
 * A model a Jira admin added by hand ("Add a model your team calls", domain/added.ts): its key names the space, never
 * a repository. No pipeline can send it: the contract's repo_key pattern allows only bitbucket:, github: and local:.
 */
export const ADDED_PREFIX = "added:";

export function isAddedRepo(repoKey: string): boolean {
  return repoKey.startsWith(ADDED_PREFIX);
}

/** "support-bot" from "bitbucket:modelpin-demo/support-bot"; "local:x" stays "x"; an added model's, its space key. */
export function repoName(repoKey: string): string {
  const rest = repoKey.replace(/^(bitbucket|github|local|added):/, "");
  const slash = rest.lastIndexOf("/");
  return slash >= 0 ? rest.slice(slash + 1) : rest;
}

/** Link text that names its destination (3.6), matched on host and path (design spec 3.2). */
export function vendorPageName(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "Vendor page";
  }
  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname.toLowerCase();
  if (host === "developers.openai.com" || host === "platform.openai.com") {
    if (path.includes("deprecations")) return "OpenAI deprecations page";
  }
  if (
    (host === "platform.claude.com" || host === "docs.anthropic.com") &&
    path.includes("deprecations")
  ) {
    return "Anthropic model deprecations page";
  }
  if (host === "ai.google.dev" && path.includes("deprecations"))
    return "Gemini API deprecations page";
  if (
    host.endsWith("cloud.google.com") &&
    (path.includes("deprecations") || path.includes("lifecycle"))
  ) {
    return "Vertex AI model lifecycle page";
  }
  return `Vendor page on ${host}`;
}

/** Couldn't-measure count everywhere (5.2): insufficient_evidence results plus not-compared scenarios. */
export function unmeasurable(check: CheckPayload): number {
  return check.counts.insufficient_evidence + check.not_compared.length;
}

export function comparedCount(check: CheckPayload): number {
  const c = check.counts;
  return c.unchanged + c.changed_minor + c.regression + c.insufficient_evidence;
}

export function allRegressionsConfirmed(check: CheckPayload): boolean {
  const regressions = check.results.filter((r) => r.verdict === "regression");
  return (
    regressions.length > 0 && regressions.every((r) => r.confirmed === true)
  );
}

/** The outcome sentence (design spec 3.1) without the release part, which needs context (phase 2). */
/** `which`: "this" when an earlier check is opened from Run history, so a check that gave no result isn't called the
 *  last one. */
export function outcomeSentence(
  check: CheckPayload,
  which: "last" | "this" = "last",
): string {
  const to = check.to_model;
  const n = comparedCount(check);
  const outcome: Outcome = check.outcome;
  // When some scenarios couldn't be measured, N counts only measured ones and the rest are named (copy review).
  const missing = unmeasurable(check);
  const measured = missing > 0 ? n - check.counts.insufficient_evidence : n;
  const more =
    missing > 0
      ? ` Modelpin couldn't measure ${plural(missing, "other scenario")}.`
      : "";
  if (outcome === "regression") {
    const r = check.counts.regression;
    const confirmed = allRegressionsConfirmed(check)
      ? r === 1
        ? ", confirmed on a second set of runs"
        : ", each confirmed on a second set of runs"
      : "";
    // "3 of 8 scenarios regressed": a ratio a manager reads at once (copy review, 9 Nov 2026).
    return `${r} of ${plural(measured, "scenario")} regressed moving to ${to}${confirmed}.${more}`;
  }
  if (outcome === "clean") {
    const minor = check.counts.changed_minor;
    return `No regression on ${plural(measured, "scenario")} moving to ${to}${minor ? ` (${plural(minor, "minor change")})` : ""}.${more}`;
  }
  if (outcome === "unmeasurable") {
    const missing = unmeasurable(check);
    if (missing > 0) {
      const of = n + check.not_compared.length;
      return `Modelpin couldn't measure ${missing} of ${plural(of, "scenario")} moving to ${to}, so it can't say whether ${to} behaves the same${which === "this" ? "" : " yet"}.`;
    }
    return which === "this"
      ? `Modelpin couldn't compare any scenario moving to ${to}, so this check has no result.`
      : `Modelpin couldn't compare any scenario moving to ${to}, so there's no result yet.`;
  }
  return `${which === "this" ? "This" : "The last"} check didn't produce a result, so nothing about ${to} was measured.`;
}

export function verdictLabel(verdict: string): string {
  switch (verdict) {
    case "regression":
      return "Regression";
    case "changed_minor":
      return "Minor change";
    case "unchanged":
      return "Unchanged";
    default:
      return "Couldn't measure";
  }
}

/**
 * "Pipeline #52" (Bitbucket's build number) or "GitHub run 43195926292": from GitHub the relay sends the run id, the
 * number in the run's address, which isn't the "#1" GitHub shows on the page (first live run, 12 Nov 2026).
 */
export function runLabel(
  ci: string | null | undefined,
  buildNumber: string,
): string {
  return ci === "github"
    ? `GitHub run ${buildNumber}`
    : `Pipeline #${buildNumber}`;
}

/** The run's name when it came from CI and has a build number. */
export function logName(
  source: Pick<EventSource, "ci" | "build_number"> | null | undefined,
): string | null {
  if (!source?.build_number) return null;
  return runLabel(source.ci, source.build_number);
}

/** A live demo check that measured nothing spends the demo pipeline's shared credit if it's run again (H-1). */
const LIVE_NOTHING_MEASURED =
  "If Anthropic refused the demo pipeline's calls, another live check may fail the same way. The recorded live checks on the Modelpin page show what a check finds.";

/** What to do after a run that couldn't be measured or gave no result, named for the CI it ran in. `live`: the live
 *  demo's, where running it again spends another of the site's checks on the demo pipeline's credit (H-1). */
export function nextStep(
  check: CheckPayload,
  source: Pick<EventSource, "ci" | "build_number"> | null | undefined,
  live = false,
): string | null {
  const log = logName(source);
  if (live && (check.outcome === "unmeasurable" || check.outcome === "error"))
    return `${
      check.outcome === "unmeasurable" && unmeasurable(check) > 0
        ? "See what wasn't measured in the Model migration panel."
        : log
          ? `Check the log of ${log} to see why.`
          : "The check's output says why."
    } ${LIVE_NOTHING_MEASURED}`;
  const rerun =
    source?.ci === "github"
      ? "the workflow"
      : source?.ci === "bitbucket"
        ? "the pipeline"
        : "the check";
  const see = log ? `Check the log of ${log}` : "See the check's output";
  if (check.outcome === "unmeasurable")
    return unmeasurable(check) > 0
      ? `See what wasn't measured in the Model migration panel, then run ${rerun} again.`
      : `${see}, then run ${rerun} again.`;
  if (check.outcome === "error") return `${see}, then run ${rerun} again.`;
  return null;
}

/** The first line of Modelpin's explanation, at most 300 characters (one line each, design spec 3.4). */
export function firstLine(explanation: string): string {
  return (explanation.split("\n")[0] ?? "").slice(0, 300);
}

/** Appended by Modelpin (0.5.3 and 0.5.8, whose `confirm.py` is the same) to a regression that reproduced (CONFIRMED_NOTE). */
export const CONFIRMED_NOTE =
  " (reproduced on a second set of candidate runs, scored on its own)";

/** "no tool", "lookup_order", "lookup_order, then search_help" from Modelpin's Python list text. */
function toolList(listText: string): string {
  const names = [...listText.matchAll(/'([^']*)'|"([^"]*)"/g)].map(
    (m) => m[1] ?? m[2] ?? "",
  );
  return names.length === 0 ? "no tool" : names.join(", then ");
}

/** One clause of Modelpin's explanation in words a manager reads (design spec 3.4, revision 3). */
function plainClause(clause: string): string {
  const trimmed = clause.trim();
  const tools =
    /^tool-call behavior changed: (\[[^\]]*\]) -> (\[[^\]]*\])(.*)$/s.exec(
      trimmed,
    );
  if (tools) {
    const inconsistent = (tools[3] ?? "").includes(
      "your baseline was already inconsistent",
    )
      ? " The current model didn't make that call on every run either."
      : "";
    return `Called ${toolList(tools[1] ?? "")} before, now calls ${toolList(tools[2] ?? "")}.${inconsistent}`;
  }
  const relation =
    /^tool-call trajectory now violates the '([a-z]+)' relation vs baseline (\[[^\]]*\])/.exec(
      trimmed,
    );
  if (relation)
    return `Tool calls no longer fit the scenario's ${relation[1]} match with ${toolList(relation[2] ?? "")}.`;
  const refusal = /^refusal rate (\d+%) -> (\d+%)/.exec(trimmed);
  if (refusal)
    return `Refused in ${refusal[1]} of runs before, ${refusal[2]} now.`;
  const args = /^tool-call arguments changed: (.*)$/s.exec(trimmed);
  if (args) {
    const detail = (args[1] ?? "")
      .replace(/ \((changed|added|removed)\)/g, " $1")
      .replace(/^([A-Za-z0-9_.-]+)\((.*)\)$/s, "$2 in $1");
    return `Same tools, different arguments: ${detail}.`;
  }
  if (trimmed.startsWith("output format drift"))
    return "The output no longer passes the scenario's text checks.";
  const semantic = /^semantic drift: .*\(equivalence (\d+%)\)/.exec(trimmed);
  if (semantic)
    return `Answers differ in meaning from before (equivalence ${semantic[1]}).`;
  if (trimmed === "no statistically significant behavior change")
    return "No significant change.";
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

/**
 * Modelpin's explanation in plain words: "Called no tool before, now calls lookup_order." The exact wording is
 * Modelpin 0.5.3's, unchanged in 0.5.8 (`modelpin/diff/__init__.py`, `confirm.py`); anything not recognised is shown as Modelpin
 * wrote it, capitalised. `confirmed` is dropped when the headline already says every regression was confirmed.
 * The raw explanation stays one click away in the example modal.
 */
export function plainExplanation(
  explanation: string,
  options: { keepConfirmed?: boolean } = {},
): string {
  const line = firstLine(explanation);
  if (line.startsWith("not confirmed:"))
    return "Flagged on the first runs, but a second set of runs didn't reproduce it, so it doesn't fail the build.";
  if (line.startsWith("could not confirm:"))
    return "Flagged on the first runs, but the second set of runs couldn't be measured.";
  const confirmed = line.endsWith(CONFIRMED_NOTE);
  const body = confirmed ? line.slice(0, -CONFIRMED_NOTE.length) : line;
  const words = body
    .split("; ")
    .map(plainClause)
    .filter((s) => s.length > 0)
    .join(" ");
  return confirmed && options.keepConfirmed
    ? `${words} Confirmed on a second set of runs.`
    : words;
}

/** Modelpin's "semantic judge (no `judge_model` configured)" and the relay's "semantic judge not configured: …". */
export const MEANING_NOT_SET =
  "Changes in meaning weren't measured: no model was set up to compare what answers mean, so an answer that says something different in the same form wouldn't show in this check.";

/** Meaning wasn't compared and only the relay's note says so: no reason is known, so none is given. */
export const MEANING_NO_SCORES =
  "Changes in meaning weren't measured: no answer in this check has a meaning score, so an answer that says something different in the same form wouldn't show in this check.";

/** The relay's own judge note: it adds it whenever no result has a meaning score, whatever the reason. */
const RELAY_JUDGE_NOTE = /^semantic judge not configured/i;

/**
 * Modelpin's judge notes, which say why meaning wasn't compared. Modelpin 0.5.8 writes "semantic judge (no
 * `judge_model` configured)" or "semantic judge (disabled on the offline `fake` provider)" (report/__init__.py), and
 * "semantic judge ('<model>'): <error>" when a judge is set but can't be reached (cli.py). Any other shape is shown as
 * Modelpin wrote it.
 */
const MODELPIN_JUDGE_NOTE = /^semantic judge \(/i;

/**
 * Modelpin's and the relay's coverage notes, in plain words, without repeats (design spec 3.4, revision 3).
 * Modelpin's judge note says why meaning wasn't compared, so when it is there the relay's note, which only infers
 * "not configured" from the missing scores, is left out.
 */
export function plainCoverageNotes(notes: readonly string[]): string[] {
  const out: string[] = [];
  const modelpinSaysWhy = notes.some((n) => MODELPIN_JUDGE_NOTE.test(n.trim()));
  for (const note of notes) {
    const n = note.trim();
    let plain: string;
    if (RELAY_JUDGE_NOTE.test(n)) {
      if (modelpinSaysWhy) continue;
      // The relay infers this note from missing scores, so it can't say why they're missing (ux copy review, 6 Dec).
      plain = MEANING_NO_SCORES;
    } else if (/^semantic judge \(no `?judge_model`? configured\)/i.test(n))
      plain = MEANING_NOT_SET;
    else if (/^semantic judge \(disabled on the offline/i.test(n))
      plain =
        "Changes in meaning weren't measured: this check ran on Modelpin's offline test provider, which doesn't compare meaning.";
    else if (/^semantic judge \('[^']*'\):/i.test(n))
      // Modelpin's error when a judge model is set but can't be reached ("semantic judge ('<model>'): <error>").
      plain =
        "Changes in meaning weren't measured: comparing what answers mean failed in this check. Run the check again, and if it fails again, check the judge model in Modelpin's config.";
    else if (/called no tool, so no CI-failing channel/i.test(n)) {
      const ids = /\(`?([^`)]*)`?\)\s*$/.exec(n)?.[1];
      const count = /^(\d+) of (\d+) scenario/.exec(n);
      plain = count
        ? `${count[1]} of ${count[2]} scenarios called no tool, so a change in what ${count[1] === "1" ? "it says" : "they say"} wouldn't fail the check${ids ? ` (${ids})` : ""}.`
        : n.replace(/`/g, "");
    } else if (/^no scenario called a tool/i.test(n))
      plain =
        "No scenario called a tool, so tool-call changes weren't measured.";
    else plain = (n.charAt(0).toUpperCase() + n.slice(1)).replace(/`/g, "");
    if (!out.includes(plain)) out.push(plain);
  }
  return out;
}

/**
 * The work item box's one line of what a check didn't measure (design pass, 6 Dec 2026, item 8), from the same notes
 * as plainCoverageNotes, as short phrases: "changes in meaning", "what 2 of 8 scenarios say (they call no tool)".
 * A note it has no phrase for, and the `others` lines the full list adds (match overrides, a shortened run), are
 * counted, never dropped. Null when there is nothing to say.
 */
export function briefCoverage(
  notes: readonly string[],
  others = 0,
): string | null {
  const phrases: string[] = [];
  let more = others;
  for (const note of notes) {
    const n = note.trim();
    let phrase: string | null = null;
    if (
      RELAY_JUDGE_NOTE.test(n) ||
      /^semantic judge \((?:no `?judge_model`? configured|disabled on the offline)/i.test(
        n,
      ) ||
      /^semantic judge \('[^']*'\):/i.test(n)
    )
      phrase = "changes in meaning";
    else if (/called no tool, so no CI-failing channel/i.test(n)) {
      const count = /^(\d+) of (\d+) scenario/.exec(n);
      if (count)
        phrase =
          count[1] === "1"
            ? `what 1 of ${count[2]} scenarios says (it calls no tool)`
            : `what ${count[1]} of ${count[2]} scenarios say (they call no tool)`;
    } else if (/^no scenario called a tool/i.test(n))
      phrase = "changes in tool calls";
    if (phrase === null) more += 1;
    else if (!phrases.includes(phrase)) phrases.push(phrase);
  }
  if (phrases.length === 0)
    return more > 0 ? `Not measured: ${plural(more, "item")}.` : null;
  if (more > 0) phrases.push(`${more} more`);
  const list =
    phrases.length === 1
      ? phrases[0]
      : `${phrases.slice(0, -1).join(", ")}, and ${phrases[phrases.length - 1]}`;
  return `Not measured: ${list}.`;
}

/**
 * A pull request or build URL, only if it points into the repository the event names: bitbucket.org/<workspace>/
 * <repo>/ or github.com/<owner>/<repo>/. Anything else is shown as text, never linked, so an event can't put a
 * link to some other site into an app-authored comment (security review F1).
 */
export function repositoryUrl(
  repoKey: string,
  url: string | null | undefined,
): string | null {
  if (!url) return null;
  const match =
    /^(bitbucket|github):([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)$/.exec(repoKey);
  if (!match) return null;
  const host = match[1] === "bitbucket" ? "bitbucket.org" : "github.com";
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const prefix = `/${match[2]}/${match[3]}/`.toLowerCase();
  return parsed.protocol === "https:" &&
    parsed.hostname.toLowerCase() === host &&
    parsed.username === "" &&
    parsed.password === "" &&
    parsed.port === "" &&
    `${parsed.pathname.toLowerCase()}/`.startsWith(prefix)
    ? parsed.toString()
    : null;
}

/**
 * An identifier (a model ID, a repository name) with a zero-width break chance after "/", "." and "_" and inside camel
 * case, but only in a run of more than 18 characters with no hyphen or space to wrap at, so it wraps in a narrow table
 * cell instead of widening its column past the page (Gate 2, 15 Nov 2026: one scanned class name pushed Owner and Work
 * item off a laptop screen). Hyphenated IDs, which wrap already, keep their exact characters when copied (copy
 * review: "gpt-5.4-nano-2026-03-17" must paste as written). Display only: never stored or compared.
 */
export function softBreaks(text: string): string {
  return text
    .split(/([-\s])/)
    .map((run) =>
      run.length > 18
        ? run
            .replace(/([/._])(?=.)/g, "$1\u200B")
            .replace(/([a-z])([A-Z])/g, "$1\u200B$2")
        : run,
    )
    .join("");
}

/**
 * A file path or branch from a repository a Jira admin scanned is a stranger's text: it may hold spaces, sentences or
 * bidirectional controls that read as Modelpin's own words on a work item (security review S1, 15 Nov 2026). Shown
 * only when it is plain: letters, digits and . _ @ + - in "/"-separated parts, at most 200 characters (a branch also
 * at most 100).
 */
const PLAIN_PATH = /^[A-Za-z0-9._@+-]+(?:\/[A-Za-z0-9._@+-]+)*$/;

export function isPlainPath(text: unknown): text is string {
  return (
    typeof text === "string" && text.length <= 200 && PLAIN_PATH.test(text)
  );
}

export function isPlainBranch(text: unknown): text is string {
  return isPlainPath(text) && text.length <= 100;
}
