// Outputs of the two Jira Automation actions (automation:actionProvider; QUALITY_REVIEW_2 section 7, decision 3). They
// answer what the Rovo agent's two read actions answer, from the same views the panel and the Retiring models tab
// render, read as the rule's connection user. Automation accepts only flat outputs (string, integer, number, boolean),
// so lists become one line per item, and every line keeps its source, what wasn't measured, and the verdict's own word.
// Pure: no @forge imports.

import type { Names } from "./agent";
import type { CheckView, PanelResult, RunView } from "./panel";
import type { RetiringRow, RetiringView } from "./retiring";

/** Automation's failure shape: the rule stops, and the owner sees the message in the audit log. */
export interface AutomationFailure {
  errors: { message: string }[];
}

export function failure(message: string): AutomationFailure {
  return { errors: [{ message }] };
}

// Each message says what happened, what it means for the rule, and the next step (copy review, 10 Nov 2026).
export const CONSENT_MESSAGE =
  "Modelpin can't read Jira as the user this rule runs as, so the rule stopped. Ask that user to open Apps, then Modelpin, and allow access when Jira asks; then run the rule again.";

export const FAILED_MESSAGE =
  "Modelpin couldn't answer just now, so the rule stopped at this action. Run the rule again in a few minutes.";

export const NO_KEY_MESSAGE =
  "This action got no work item key, so the rule stopped. Enter a key such as SUP-6, or use {{issue.key}} in a rule that runs on a work item.";

/** The withinDays input: a whole number from 0 to 99999, given as a number or as text from a smart value; else none.
 *  The config form accepts the same range, so the rule never filters differently from what its form shows. */
export function daysFrom(raw: unknown): number | null {
  const text =
    typeof raw === "number"
      ? String(raw)
      : typeof raw === "string"
        ? raw.trim()
        : "";
  return /^\d{1,5}$/.test(text) ? Number(text) : null;
}

/** A source inside a sentence: "(from SUP releases)". Names such as "OpenAI deprecations page" keep their capital. */
function source(text: string): string {
  const s = text.replace(/\.\s*$/, "");
  return /^(From|Component|Space|Sample|The|Couldn't|No) /.test(s)
    ? s.charAt(0).toLowerCase() + s.slice(1)
    : s;
}

/**
 * Automation outputs are plain text, but a rule can put them where markup renders: a comment (wiki markup), a Slack
 * message or an email. Scenario ids, model ids and explanations come from CI, so the characters that build a link,
 * a mention, an image, a macro, a table or an HTML tag are swapped for plain ones (security review, 10 Nov 2026).
 * A bare URL can still be auto-linked where it's posted, but it can't be disguised as other text.
 */
const MARKUP: Record<string, string> = {
  "[": "(",
  "]": ")",
  "{": "(",
  "}": ")",
  "|": "/",
  "!": ".",
  "~": "-",
  "<": "‹",
  ">": "›",
};

export function plainText(text: string): string {
  return text.replace(/[[\]{}|!~<>]/g, (c) => MARKUP[c] ?? c);
}

function plainOutputs<T extends Record<string, unknown>>(outputs: T): T {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(outputs))
    out[key] = typeof value === "string" ? plainText(value) : value;
  return out as T;
}

export interface RetiringOutputs {
  count: number;
  summary: string;
  models: string;
  soonestModel: string | null;
  soonestDaysLeft: number | null;
  soonestWorkItem: string | null;
  [key: string]: string | number | null;
}

function ownerText(row: RetiringRow, names: Names): string {
  if (!row.owner)
    return `Owner: ${source(row.ownerNote ?? "No component or space lead found")}.`;
  const name =
    names(row.owner.accountId) ?? "the owner shown in the Retiring models tab";
  return `Owner: ${name} (${source(row.owner.source)}).`;
}

/** One line per model: every inferred fact names where it came from (the project's hard rules). */
export function modelLine(row: RetiringRow, names: Names): string {
  const parts = [
    `${row.sample ? "[Sample] " : ""}${row.model} in ${row.repository}: ${row.status.text}.`,
  ];
  const vendor = row.vendorPage?.text ?? "Modelpin's registry";
  // "Retirement", not "Retires": the date may already have passed ("Retired 3 days ago").
  if (row.retires)
    parts.push(
      `Retirement: ${row.retires}, ${row.left.toLowerCase()} (${vendor}).`,
    );
  else if (row.retiresNote)
    parts.push(`Retirement date not known: ${source(row.retiresNote)}.`);
  else parts.push(`Retirement: ${row.left.toLowerCase()} (${vendor}).`);
  if (row.successor) parts.push(`Successor: ${row.successor}.`);
  if (row.mustShip !== "—")
    parts.push(
      `Must ship in: ${row.mustShip}${row.mustShipSource ? ` (${source(row.mustShipSource)})` : ""}.`,
    );
  if (row.late)
    parts.push(
      `Planned after retirement: ${row.late.text.replace(/\.$/, "")} (${source(row.late.source)}).`,
    );
  parts.push(ownerText(row, names));
  if (row.workItem)
    parts.push(`Work item ${row.workItem}: ${row.outcome.text}.`);
  return parts.join(" ");
}

/** list-retiring-models for Automation: the count, a summary, one line per model, and the soonest retirement. */
export function retiringOutputs(
  view: RetiringView,
  withinDays: number | null,
  names: Names,
): RetiringOutputs {
  const rows = view.rows.filter(
    (r) =>
      withinDays === null || (r.daysLeft !== null && r.daysLeft <= withinDays),
  );
  const dated = rows.filter((r) => r.daysLeft !== null);
  const soonest = dated.reduce<RetiringRow | null>(
    (best, r) =>
      best === null || (r.daysLeft as number) < (best.daysLeft as number)
        ? r
        : best,
    null,
  );
  const scope =
    withinDays === null
      ? "tracked"
      : `retiring within ${withinDays} days or already retired`;
  const counted =
    rows.length === 1 ? `1 model ${scope}.` : `${rows.length} models ${scope}.`;
  const hidden = view.hiddenResolved;
  // A model with no known date can't be placed by the date filter; say so rather than drop it unnamed.
  const undated =
    withinDays === null ? [] : view.rows.filter((r) => r.daysLeft === null);
  const notes = [
    view.capped ? "Only the 200 most recently updated models were read." : "",
    undated.length > 0
      ? `${undated.length === 1 ? "1 model" : `${undated.length} models`} with no known retirement date ${undated.length === 1 ? "is" : "are"} left out: ${undated.map((r) => r.model).join(", ")}.`
      : "",
    hidden > 0
      ? `${hidden === 1 ? "1 model" : `${hidden} models`} no longer used or tracked ${hidden === 1 ? "is" : "are"} left out.`
      : "",
  ].filter(Boolean);
  return plainOutputs({
    count: rows.length,
    summary: [counted, ...notes].join(" "),
    models: rows.map((r) => modelLine(r, names)).join("\n"),
    soonestModel: soonest?.model ?? null,
    soonestDaysLeft: soonest?.daysLeft ?? null,
    soonestWorkItem: soonest?.workItem ?? null,
  });
}

/** Automation allows at most 10 outputs per action (forge lint), so related facts share one output. */
export interface EvidenceOutputs {
  found: boolean;
  status: string | null;
  summary: string | null;
  check: string | null;
  changes: string | null;
  notMeasured: string | null;
  deadline: string | null;
  owner: string | null;
  decision: string | null;
  report: string;
  [key: string]: string | boolean | null;
}

const NOT_FOUND =
  "There's no Modelpin migration on this work item, or the rule's user can't browse it.";

const SAMPLE_NOTE =
  "Sample data: the results are real Modelpin runs recorded for a demo support bot; the releases and the switch plan are examples.";

const CONFIRMED_ALL = "Each regression was confirmed on a second set of runs.";

/** "3 regressions, 1 minor change, 4 unchanged, 0 not compared", from the panel's badges. "Not compared" counts
 *  scenarios, so it isn't read against the Not measured paragraph about what the check can't see (D1, 11 Nov 2026). */
const COUNT_WORDS: Record<string, [string, string]> = {
  Regressions: ["regression", "regressions"],
  "Minor changes": ["minor change", "minor changes"],
  Unchanged: ["unchanged", "unchanged"],
  "Couldn't measure": ["not compared", "not compared"],
};

function countsText(run: CheckView): string | null {
  if (!run.measuredAny) return null;
  return run.badges
    .map((b) => {
      const words = COUNT_WORDS[b.label];
      return `${b.count} ${words ? words[b.count === 1 ? 0 : 1] : b.label.toLowerCase()}`;
    })
    .join(", ");
}

function day(ms: number | null): string | null {
  return ms === null ? null : new Date(ms).toISOString().slice(0, 10);
}

function notFound(issueKey: string, report: string): EvidenceOutputs {
  return {
    found: false,
    status: null,
    summary: null,
    check: null,
    changes: null,
    notMeasured: null,
    deadline: null,
    owner: null,
    decision: null,
    report: `${issueKey}: ${report}`,
  };
}

/** What changed, scenario by scenario. A check that compared nothing never reads as "nothing changed". */
function changesText(run: CheckView): string {
  if (!run.measuredAny) return "No scenario was compared.";
  const changed = run.scenarios.filter((s) => s.verdict !== "Unchanged");
  if (changed.length === 0) return "No scenario changed.";
  const lines = changed.map((s) =>
    `${s.id}: ${s.verdict}. ${s.whatChanged}`.trim(),
  );
  // The rows leave "confirmed" to the headline; a smart value used on its own says it here.
  if (
    run.regressionsConfirmed &&
    changed.some((s) => s.verdict === "Regression")
  )
    lines.push(CONFIRMED_ALL);
  return lines.join("\n");
}

function notMeasuredText(run: CheckView): string {
  if (run.notMeasured.length > 0) return run.notMeasured.join(" ");
  return (
    run.notMeasuredEmpty ?? "Nothing was measured: the check gave no result."
  );
}

/** get-migration-evidence for Automation. `report` is the whole answer in one block, the finding first. */
export function evidenceOutputs(
  issueKey: string,
  result: PanelResult,
  names: Names,
  latestRun: RunView | null = null,
): EvidenceOutputs {
  if (!result.ok)
    return notFound(
      issueKey,
      result.error === "failed"
        ? "Modelpin couldn't load this work item's results just now."
        : NOT_FOUND,
    );
  const v = result.view;
  // A migration Modelpin stopped tracking shows no check in its panel; its latest check still says what was and
  // wasn't measured, so the report uses it (as the agent does, 11 Nov 2026).
  const run = v.check ?? latestRun?.check ?? null;
  // Sample data says so first, so no output can pass it off as this site's (agent, 10 Nov 2026).
  const summary = v.sample ? `${SAMPLE_NOTE} ${v.summary}` : v.summary;
  const counts = run ? countsText(run) : null;
  // A live demo work item holds checks of every prompt, so its check says which one (code review, 15 Nov 2026).
  const on = run?.prompt
    ? `, on the ${run.prompt.charAt(0).toLowerCase()}${run.prompt.slice(1)}`
    : "";
  const check = run
    ? `${run.fromModel} to ${run.toModel}${on}, ${run.scope}${counts ? `: ${counts}` : ""}.`
    : null;
  const changes = run ? changesText(run) : null;
  const notMeasured = run ? notMeasuredText(run) : null;
  const retirement = v.retirement
    ? `${v.retirement.text} (${
        v.retirement.source
          ? source(v.retirement.source)
          : [v.retirement.link?.text, v.retirement.read]
              .filter(Boolean)
              .join(", ")
      }).`
    : null;
  // Each sentence carries its own source inside it: "… on 1 Apr 2027 (from SUP releases)."
  const sourced = (sentence: string, from: string) =>
    `${sentence.replace(/\.\s*$/, "")} (${source(from)}).`;
  const deadline =
    [
      retirement,
      v.deadline?.sentence
        ? sourced(v.deadline.sentence, v.deadline.caption)
        : null,
      ...(v.deadline?.late ?? []).map((l) => sourced(l.body, l.source)),
    ]
      .filter((s): s is string => !!s)
      .join(" ") || null;
  const ownerRow = v.context?.find((r) => r.label === "Owner") ?? null;
  const owner =
    ownerRow?.user !== undefined
      ? `${names(ownerRow.user) ?? "The owner shown in the Model migration panel"}${ownerRow.source ? ` (${source(ownerRow.source)})` : ""}`
      : (ownerRow?.empty ?? null);
  const recorded = v.decision?.recorded ?? null;
  const by = recorded?.by ? names(recorded.by) : null;
  const decision = recorded
    ? `${recorded.label}: ${recorded.summary} Recorded${by ? ` by ${by}` : ""} on ${day(recorded.at)}.${
        recorded.stale ? " A newer check has arrived since." : ""
      }`
    : null;

  // The panel's order: the finding, what wasn't measured, then when and who. A regression's message repeats the
  // changes, so only its last line (the next step) is kept; any other message explains the outcome and stays whole.
  const message = run?.message ?? null;
  const regressed = message !== null && message.appearance === "error";
  const report = [
    v.sample ? SAMPLE_NOTE : null,
    `${issueKey}: ${v.status.text}. ${v.summary}`,
    message && !regressed
      ? `${message.title}. ${message.lines.join(" ")}`
      : null,
    run && run.measuredAny ? changes : null,
    regressed ? (message.lines.at(-1) ?? null) : null,
    notMeasured ? `Not measured: ${notMeasured}` : null,
    check,
    deadline,
    owner ? `Owner: ${owner}.` : null,
    decision ? `Decision: ${decision}` : null,
    v.contextUnavailable
      ? "The releases or the owner couldn't be read just now; the evidence above is complete."
      : null,
  ]
    .filter((s): s is string => !!s)
    .join("\n");

  return plainOutputs({
    found: true,
    status: v.status.text,
    summary,
    check,
    changes,
    notMeasured,
    deadline,
    owner,
    decision,
    report,
  });
}
