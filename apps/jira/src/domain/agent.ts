// Answers for the Rovo agent's actions (QUALITY_REVIEW_2 section 7). Pure: each answer is built from the same view
// model the panel or the Retiring models tab renders, read as the user, so the agent can't say anything the screens
// don't. Owners are account ids on screen; here they become display names the agent can say, looked up as the user.
//
// The agent is told (manifest prompt) to quote these fields, not to infer. Every answer carries the rules it must
// keep: "regression" only where the verdict says so, what wasn't measured, and the source of each inferred fact.

import type { WatchModel } from "@modelpin/contract";
import { displayDate } from "./copy";
import type { DecisionResult } from "./decision";
import { ISSUE_KEY } from "./lookup";
import type { MoveResult } from "./move";
import type { CheckView, PanelResult, PanelView, RunView } from "./panel";
import type { Agreement } from "./repeats";
import type { RetiringView } from "./retiring";
import { notePlain, switchNotes } from "./switch-notes";

/** What else the switch to the successor changes, with its source, for the agent to quote (domain/switch-notes.ts). */
function switchChangesFor(
  successor: string | null | undefined,
):
  | { appliesTo: string; changes: string[]; source: string; sourceUrl: string }
  | undefined {
  const set = switchNotes(successor);
  if (!set) return undefined;
  return {
    // The notes say "this model"; next to a retiring model's id an agent could read that as the old one.
    appliesTo: `Requests sent to ${set.model}, the successor`,
    changes: set.notes.map(notePlain),
    source: `${set.sourceName}, read ${set.read}${set.tested ? "; each HTTP 400 was also seen on a test request that day" : ""}`,
    sourceUrl: set.sourceUrl,
  };
}

/** Account id to display name, for the owner and the person who recorded a decision. */
export type Names = (accountId: string) => string | null;

/** The rules every answer repeats, so the agent keeps them even when it summarises. */
export const ANSWER_RULES = [
  "Call a change a regression only where its verdict is Regression; for Minor change, say it changed in a way that doesn't fail the check.",
  "Always say what wasn't measured (notMeasured).",
  "Say where the owner, releases and switch work come from (their source fields).",
  "Never say the replacement behaves the same; say no regression on these scenarios.",
  "Name request changes for a switch only from switchChanges, and give switchChanges.source. Never say the team's code sends these parameters: Modelpin didn't check. Where a model has a successor but no switchChanges, say no request changes are recorded for that successor, not that none are needed.",
  "Link a work item only to its workItemUrl; without one, name its key plainly. Never put another address on a work item key.",
];

/** Added when an answer carries repeat checks, so "N of M" is said as measured and nothing varies by inference. */
export const REPEAT_RULE =
  "Give repeatChecks.headline as written, then for each scenario its verdict in this check (thisCheck) beside its count in the repeat checks, then repeatChecks.others. A scenario whose thisCheck is Couldn't measure wasn't measured in this check: never say it didn't regress or was unchanged. Call a scenario varying only where its count says varies, and say where the repeat checks come from (repeatChecks.source). When repeatChecks.versus is there, the check used another prompt (two stricter rules, or the rules as steps in order): give versus.intro, then each scenario's verdict in this check beside its count on the prompt as first written, then versus.others and where those checks come from (versus.source). Never call either prompt a fix, better, safer or safe, and never say a prompt fixed, caused, prevented or removed a change: each prompt is compared with the old model on that same prompt. When check.prompt is there, say it with the result: the result holds for the replacement on that prompt only, and each of candidatesTested has its own prompt.";

const NOT_FOUND = "I can't find a Modelpin migration on this work item.";

const SITE = /^https:\/\/[A-Za-z0-9.-]+(?::[0-9]{1,5})?\/?$/;

/**
 * A work item's address on the site, for agents outside Jira (an MCP client has no page to link from); undefined when
 * the site's address or the key isn't one, so the answer then names the key only. `site` is the Jira site's own URL,
 * read from Jira (handlers/agent.ts), never from the user's input.
 */
export function workItemUrl(
  site: string | null,
  key: string | null,
): string | undefined {
  if (!site || !key || !SITE.test(site) || !ISSUE_KEY.test(key))
    return undefined;
  return `${site.replace(/\/$/, "")}/browse/${key}`;
}

/**
 * The work item to act on: the key the user gave when it's a valid key, else the work item the chat was opened on.
 * Either way the action then checks, as the user, that they can browse it, so a typed key grants nothing.
 */
export function workItemFrom(payload: unknown): string | null {
  const p = (payload ?? {}) as {
    issueKey?: unknown;
    context?: { jira?: { issueKey?: unknown } };
  };
  const typed =
    typeof p.issueKey === "string" ? p.issueKey.trim().toUpperCase() : "";
  if (ISSUE_KEY.test(typed)) return typed;
  const opened = p.context?.jira?.issueKey;
  return typeof opened === "string" && ISSUE_KEY.test(opened) ? opened : null;
}

function day(ms: number | null): string | null {
  return ms === null ? null : new Date(ms).toISOString().slice(0, 10);
}

/** A check in the answer's shape: the changes only, and what wasn't measured, never an empty list. */
function checkAnswer(check: CheckView): Record<string, unknown> {
  return {
    from: check.fromModel,
    to: check.toModel,
    ...(check.prompt ? { prompt: check.prompt } : {}),
    scope: check.scope,
    checkedOn: day(check.checkedAt),
    counts: check.badges.map((b) => `${b.count} ${b.label}`),
    changes: check.scenarios
      .filter((s) => s.verdict !== "Unchanged")
      .map((s) => ({
        scenario: s.id,
        verdict: s.verdict,
        whatChanged: s.whatChanged,
      })),
    notMeasured:
      check.notMeasured.length > 0
        ? check.notMeasured
        : [check.notMeasuredEmpty ?? "Nothing listed."],
    message: check.message
      ? `${check.message.title}. ${check.message.lines.join(" ")}`
      : null,
  };
}

/** Each prompt's rows get their own count field, so the agent can't merge the two lists (copy review, 13 Nov). */
function rowsAnswer(
  rows: Agreement["rows"],
  count: "repeatChecksWithRegression" | "asFirstWrittenWithRegression",
): Record<string, string>[] {
  return rows.map((r) => ({
    scenario: r.id,
    thisCheck: r.here,
    [count]: r.repeats,
  }));
}

/** The live check's "N of M checks agree", as the page's tables have it (domain/repeats.ts). */
function repeatAnswer(a: Agreement): Record<string, unknown> {
  return {
    headline: a.headline,
    scenarios: rowsAnswer(a.rows, "repeatChecksWithRegression"),
    others: a.rest,
    varies: a.note,
    source: a.source,
    link: a.runUrl,
    versus: a.versus
      ? {
          intro: a.versus.intro,
          scenarios: rowsAnswer(a.versus.rows, "asFirstWrittenWithRegression"),
          others: a.versus.rest,
          varies: a.versus.note,
          source: a.versus.source,
          link: a.versus.runUrl,
        }
      : null,
  };
}

/**
 * get-migration-evidence: what changed, who acts by which release, what wasn't measured, and the decision. A
 * migration Modelpin stopped tracking shows no check in its panel, so its latest check (loaded by the caller) is
 * answered instead, said to be the latest; without it the agent claimed nothing was unmeasured (seen live on SUP-6,
 * 11 Nov 2026).
 */
export function evidenceAnswer(
  issueKey: string | null,
  result: PanelResult,
  names: Names,
  latestRun: RunView | null = null,
  /** For live demo data: the latest check beside the repeat checks of its setting (domain/live.ts). */
  repeat: Agreement | null = null,
  /** The site's URL, for the work item's address; null leaves it out. */
  site: string | null = null,
): Record<string, unknown> {
  if (!issueKey)
    return {
      found: false,
      message:
        "Which work item? Open a Modelpin migration work item, or give its key.",
    };
  if (!result.ok)
    return {
      found: false,
      message:
        result.error === "failed"
          ? "Modelpin couldn't load this work item's results just now. Try again in a moment."
          : NOT_FOUND,
    };
  const v: PanelView = result.view;
  const check = v.check;
  const owner = v.context?.find((r) => r.label === "Owner") ?? null;
  const switchWork = v.context?.find((r) => r.label === "Switch work") ?? null;
  const recorded = v.decision?.recorded ?? null;
  return {
    found: true,
    workItem: issueKey,
    workItemUrl: workItemUrl(site, issueKey),
    // Said either way: when only sample data was labelled, the agent applied the sample note to real data
    // (seen live on SUP-6, 10 Nov 2026).
    dataSource: v.sample
      ? "Sample data: the results are real Modelpin runs recorded for a demo support bot; the releases and the switch plan are examples."
      : v.live
        ? "Live demo data: Modelpin's real verdicts from a public pipeline that checked a demo support bot, started from Run a live check on this site. The work item is this site's, labelled [Live demo]; the code and scenarios are the demo's, not this site's."
        : v.origin === "scan"
          ? "Repository scan data: Modelpin read a public GitHub repository's files for model IDs and looked each one up in its registry. No model was called and no replacement was tested. The work item is this site's, labelled [Repository scan]; the code is that repository's, which may not be this site's."
          : v.origin === "added"
            ? "Added by a Jira admin: Modelpin has only its registry's facts for this model (status, dates, successor). No pipeline reports on it, so no replacement was tested. The work item and the releases are this site's."
            : "Real data, not sample: the results came from this site's pipeline, and the releases and work items are this site's.",
    status: v.status.text,
    summary: v.summary,
    retirement: v.retirement
      ? {
          text: v.retirement.text,
          source:
            v.retirement.source ??
            [v.retirement.link?.text, v.retirement.read]
              .filter(Boolean)
              .join(", "),
        }
      : null,
    check: check
      ? checkAnswer(check)
      : latestRun
        ? {
            ...checkAnswer(latestRun.check),
            note: latestRun.stoppedTracking
              ? `This is the migration's latest check, of ${day(latestRun.at)}. Modelpin has since stopped tracking the migration, so the panel shows no check; this one still says what was and wasn't measured.`
              : `This is the migration's latest check, of ${day(latestRun.at)}.`,
          }
        : {
            note: "No check has run on this migration yet, so nothing about a replacement was measured.",
            notMeasured: [
              "Everything about a replacement: no check has run yet.",
            ],
          },
    repeatChecks: v.live && check && repeat ? repeatAnswer(repeat) : null,
    deadline: v.deadline
      ? {
          sentence: v.deadline.sentence,
          late: v.deadline.late.map((l) => ({
            warning: l.body,
            source: l.source,
            canMove: l.move
              ? `Move ${l.move.issueKey} from ${l.move.from} to ${l.move.to}`
              : null,
          })),
          source: v.deadline.caption,
        }
      : null,
    owner:
      owner?.user !== undefined
        ? {
            name: names(owner.user) ?? "the owner shown in the panel",
            source: owner.source,
          }
        : owner?.empty
          ? { name: null, note: owner.empty }
          : null,
    switchWork: switchWork?.items?.length
      ? {
          items: switchWork.items.map((i) => `${i.key} ${i.summary}`),
          source: switchWork.source,
        }
      : null,
    candidatesTested: v.candidates.map((c) => ({
      model: c.toModel,
      ...(c.prompt ? { prompt: c.prompt } : {}),
      outcome: c.status.text,
      on: day(c.at),
    })),
    decision: recorded
      ? {
          decision: recorded.label,
          what: recorded.summary,
          by: recorded.by ? names(recorded.by) : null,
          on: day(recorded.at),
          newerCheckSince: recorded.stale,
        }
      : null,
    canRecordDecision: v.decision?.form
      ? v.decision.form.options.map((o) => o.label)
      : [],
    contextUnavailable: v.contextUnavailable
      ? "The releases or the owner couldn't be read just now; the evidence above is complete."
      : null,
    rules:
      v.live && check && repeat ? [...ANSWER_RULES, REPEAT_RULE] : ANSWER_RULES,
  };
}

/** With no row to show, say why: nothing tracked, or every tracked model left out as no longer used. Before 11 Nov
 *  2026 a site whose only migrations were resolved was told "No model is tracked yet". */
function emptySummary(hidden: number): string {
  if (hidden === 0) return "No model is tracked yet.";
  return hidden === 1
    ? "The only model Modelpin knows is no longer used by its repository or no longer tracked, so it's left out."
    : `Every model Modelpin knows is no longer used by its repository or no longer tracked, so all ${hidden} are left out.`;
}

function noDateRows(
  view: RetiringView,
  withinDays: number | null,
): Record<string, unknown> | null {
  const rows =
    withinDays === null ? [] : view.rows.filter((r) => r.daysLeft === null);
  if (rows.length === 0) return null;
  return {
    note: "In use, but no retirement date is known, so the date filter leaves them out.",
    models: rows.map((r) => ({
      model: r.model,
      repository: r.repository,
      retires: r.left,
      status: r.status.text,
    })),
  };
}

/** list-retiring-models: the Retiring models tab, optionally only models retiring within `withinDays`. */
export function retiringAnswer(
  view: RetiringView,
  withinDays: number | null,
  names: Names,
  /** The site's URL, for each work item's address; null leaves them out. */
  site: string | null = null,
): Record<string, unknown> {
  const rows = view.rows.filter(
    (r) =>
      withinDays === null || (r.daysLeft !== null && r.daysLeft <= withinDays),
  );
  return {
    summary: view.summary || emptySummary(view.hiddenResolved),
    filter:
      withinDays === null
        ? null
        : `Models retiring within ${withinDays} days (or already retired)`,
    models: rows.map((r) => ({
      model: r.model,
      status: r.status.text,
      sample: r.sample || undefined,
      repository: r.repository,
      retires: r.retires ?? r.left,
      timeLeft: r.retires ? r.left : null,
      vendorSource: r.vendorPage?.text ?? r.retiresNote,
      successor: r.successor,
      switchChanges: switchChangesFor(r.successor),
      mustShipIn: r.mustShip,
      mustShipSource: r.mustShipSource,
      lateSwitch: r.late,
      owner: r.owner
        ? { name: names(r.owner.accountId), source: r.owner.source }
        : (r.ownerNote ?? "No component or space lead found"),
      workItem: r.workItem,
      workItemUrl: workItemUrl(site, r.workItem),
      outcome: r.outcome.text,
    })),
    // A date filter can't place a model with no known date; name those so an answer doesn't drop a model in use
    // (Rovo Studio test, 11 Nov 2026: asked within 1,000 days, the agent left out gpt-6-sol, which has no date).
    leftOutNoDate: noDateRows(view, withinDays),
    hiddenNoLongerUsed: view.hiddenResolved,
    listLimited: view.capped
      ? "Only the 200 most recently updated models were read."
      : null,
    rules: ANSWER_RULES,
  };
}

/** Added to check-model-id's answer: what the registry's word does and doesn't mean. */
export const MODEL_ID_RULE =
  "Say what Modelpin's registry says about this model ID's date, with vendorSource. Never call a model safe, stable or fine to use: an active model with no published date can still be retired later. For an unknown ID, say Modelpin can't date it, not that it's safe.";

/**
 * check-model-id (MCP only, 10 Dec 2026): one model ID as a coding agent meets it in code, before it writes or changes
 * it. Looked up in the app's copy of Modelpin's registry (registry.ts, the same lookup as Add a model), with the
 * request changes its successor needs and, from the Retiring models view read as the user, the work items this site
 * already has for it. Read-only: nothing is added, opened or recorded.
 */
export function modelIdAnswer(
  typed: string,
  model: WatchModel,
  /** The Retiring models view read as the user; null when it couldn't be read. */
  view: RetiringView | null,
  names: Names,
  site: string | null = null,
): Record<string, unknown> {
  const rules = [...ANSWER_RULES, MODEL_ID_RULE];
  if (!model.known)
    return {
      model: typed,
      known: false,
      answer: `Modelpin's registry doesn't list ${typed}, so it can't say when or whether it retires. That isn't the same as safe: check the vendor's own deprecations page.`,
      trackedHere: tracked(typed, view, names, site),
      rules,
    };
  const status =
    model.effective_status === "retired"
      ? "Retired"
      : model.effective_status === "deprecated"
        ? "Deprecated"
        : "Active";
  const when = model.retired_at
    ? model.effective_status === "retired"
      ? `It retired on ${displayDate(model.retired_at)}.`
      : `It retires on ${displayDate(model.retired_at)}, in ${model.days_remaining} days.`
    : "Its vendor has published no retirement date.";
  return {
    model: model.id,
    known: true,
    status,
    answer: `${model.id}: ${status.toLowerCase()}. ${when}${model.replacement_id ? ` The vendor names ${model.replacement_id} as its successor.` : ""}`,
    retires: model.retired_at ? displayDate(model.retired_at) : null,
    daysLeft: model.retired_at ? model.days_remaining : null,
    insideNoticeWindow: model.affected,
    vendorSource: model.source_url,
    registryRead: model.fetched_at
      ? `Modelpin's registry, vendor page read ${displayDate(model.fetched_at.slice(0, 10))}`
      : "Modelpin's registry",
    successor: model.replacement_id,
    switchChanges: switchChangesFor(model.replacement_id),
    trackedHere: tracked(model.id, view, names, site),
    rules,
  };
}

/** The site's work items for a model ID, or why there are none to name. */
function tracked(
  id: string,
  view: RetiringView | null,
  names: Names,
  site: string | null,
): Record<string, unknown>[] | string {
  if (!view)
    return "Modelpin couldn't read what this site tracks just now, so it can't say whether this model has a work item.";
  const wanted = id.trim().toLowerCase();
  const rows = view.rows.filter((r) => r.model.toLowerCase() === wanted);
  if (rows.length === 0)
    return "Not tracked on this site: no work item yet. A Jira admin can add it in Modelpin (Retiring models, Add a model your team calls), or a scan of its repository finds it.";
  return rows.map((r) => ({
    repository: r.repository,
    sample: r.sample || undefined,
    workItem: r.workItem,
    workItemUrl: workItemUrl(site, r.workItem),
    outcome: r.outcome.text,
    decision: r.decision?.text ?? null,
    mustShipIn: r.mustShip,
    mustShipSource: r.mustShipSource,
    owner: r.owner
      ? { name: names(r.owner.accountId), source: r.owner.source }
      : (r.ownerNote ?? "No component or space lead found"),
  }));
}

/** record-migration-decision: what happened, in a sentence the agent can repeat. */
export function decisionAnswer(
  issueKey: string | null,
  result: DecisionResult | { ok: false; error: "no-form" },
): Record<string, unknown> {
  if (!issueKey)
    return {
      recorded: false,
      message:
        "Which work item? Open a Modelpin migration work item, or give its key.",
    };
  if (result.ok)
    return {
      recorded: true,
      message: result.already
        ? `This decision was already recorded on ${issueKey}; nothing new was posted.`
        : `Recorded ${result.decision} on ${issueKey} as a comment by you, with the evidence it rests on.`,
    };
  const messages: Record<string, string> = {
    invalid: "The decision must be go, no-go or pin.",
    "no-access": NOT_FOUND,
    "not-migration": NOT_FOUND,
    "no-form": `There's no check on ${issueKey} to decide on yet.`,
    "no-check": `There's no check on ${issueKey} to decide on yet.`,
    stale:
      "A newer check arrived just now. Read the new evidence before deciding.",
    "needs-confirmation": `Nothing was recorded. A go on ${issueKey} needs its warning read first, because the latest check's outcome isn't No regression. Select Record decision in the work item's Model migration box or panel.`,
    "no-pin": `Nothing was recorded. The model on ${issueKey} has passed its retirement date, so it can't be pinned: record Go or No-go instead.`,
    "too-long": "The reason is too long; keep it under 500 characters.",
    "cannot-comment":
      "You can't add comments on this work item, so the decision wasn't recorded.",
    "comment-limit":
      "Jira refused the comment because the work item has too many comments.",
    "in-progress":
      "Another decision is being recorded on this work item right now. Try again in a moment.",
  };
  return {
    recorded: false,
    message:
      messages[result.error] ??
      "Modelpin couldn't record the decision just now, so nothing was posted. Try again.",
  };
}

/** move-switch-work: what moved, or why nothing did. */
export function moveAnswer(
  issueKey: string | null,
  offer: { issueKey: string; from: string; to: string } | null,
  result: MoveResult | null,
): Record<string, unknown> {
  if (!issueKey)
    return {
      moved: false,
      message:
        "Which work item? Open a Modelpin migration work item, or give its key.",
    };
  if (!offer || !result)
    return {
      moved: false,
      message:
        "Nothing to move: no switch work item is planned after the retirement, or the space has no release before it.",
    };
  if (result.ok)
    return {
      moved: !result.already,
      message: result.already
        ? `${result.issueKey} is already in ${result.to}.`
        : `Moved ${result.issueKey} from ${offer.from} to ${result.to}, as you. Jira's history on ${result.issueKey} shows the change.`,
    };
  const messages: Record<string, string> = {
    "cannot-edit": `You can't edit ${offer.issueKey}, so nothing changed.`,
    rejected: `Jira didn't accept the new fix version for ${offer.issueKey}, so nothing changed.`,
    changed:
      "The releases changed just now, so nothing moved. Ask again to see the new plan.",
    "no-release": "There's no release before the retirement to move to.",
    "not-late": `${offer.issueKey} isn't planned after the retirement any more.`,
    conflict: `${offer.issueKey} was changed at the same moment, so nothing moved. Try again.`,
    sample:
      "Nothing was moved: this sample uses an example release plan, not releases in this space. To try Move, a Jira admin can remove the sample in Setup, step 6, and load it into another space.",
  };
  return {
    moved: false,
    message:
      messages[result.error] ??
      `Modelpin couldn't change ${offer.issueKey}'s fix version, so nothing changed.`,
  };
}
