// The decision control (docs/DESIGN_SPEC.md 3.6): a go, no-go or pin recorded on the latest check, posted once as a
// comment by the person deciding. Pure: Jira and storage sit behind ports (adapters/panel.ts).
//
// Rules:
// - The work item comes from the module's context; the browse check runs first (domain/lookup.ts), and the comment
//   is posted as the user, so Jira itself refuses someone who can't comment.
// - A decision is on the run the person was shown (`runKey`): when a newer check has arrived, nothing is recorded.
// - A go on anything but a clean check needs `acknowledged`, sent only after the warning was on screen.
// - The user's Add comments permission is checked first (GET mypermissions, as the user), and the comment is posted
//   as the user.
// - The same decision, reason and run is posted once while its comment exists; one decision is in flight per
//   migration at a time (a short KVS claim), so a double submit or a repeated Rovo action can't post twice.
// - Stored: the decision, when, on which run, the comment's id and a hash of the reason, under `decision:<id>`. Not
//   the reason (it's in the comment) and not who decided: that is read from the comment's author when the panel is
//   shown, so no personal data is stored. The decision fields on the `migration` row stay unused: the consumer
//   rewrites that row while it works, so a copy there could be lost or could undo a newer check (code review).

import type { CheckPayload } from "@modelpin/contract";
import { decisionComment, type Doc } from "./adf";
import { displayDate, hasPassed, plural, unmeasurable } from "./copy";
import { shortHash } from "./keys";
import { belongsTo, findMigration, type LookupPorts } from "./lookup";
import type { CheckrunRow, MigrationRow } from "./migration";
import { liveVariantOf } from "./live";
import type { RunRecord } from "./panel";
import { promptPhrase } from "./variants";

export type Decision = "go" | "no-go" | "pin";

const DECISIONS: readonly Decision[] = ["go", "no-go", "pin"];
export const MAX_REASON = 500;
const RUN_KEY = /^[0-9a-f]{64}$/;
const CHECKED = new Set(["regression", "clean", "unmeasurable", "error"]);

export interface DecisionRecord {
  decision: Decision;
  /** Epoch milliseconds. */
  at: number;
  runKey: string;
  fromModel: string;
  toModel: string;
  commentId: string;
  /** SHA-256 prefix of the reason, so a retry of the same request is recognised without storing the reason. */
  reasonHash?: string;
}

export interface DecisionForm {
  /** The run the form decides on; sent back so a newer check is never decided on unseen. */
  runKey: string;
  fromModel: string;
  toModel: string;
  options: { value: Decision; label: string }[];
  /** The warning shown when Go is selected and the check wasn't clean. */
  confirmGo: { title: string; body: string } | null;
  /** The evidence is sample data; the modal and the comment say so. */
  sample: boolean;
  /** A live demo check's prompt ("the prompt with the rules as steps in order"): the decision holds on it. */
  prompt?: string;
}

export interface RecordedDecision {
  decision: Decision;
  label: string;
  /** What was decided, in the comment's words: "Stay on gpt-5.1-2025-11-13 for now." */
  summary: string;
  at: number;
  /** When the decided run was sent; null when it is no longer among the stored runs. */
  runAt: number | null;
  /** The comment author's account id, read as the viewer; null when it can't be read. */
  by: string | null;
  /** A newer check exists than the one decided on. */
  stale: boolean;
  /** The comment that recorded the decision was deleted. */
  commentGone: boolean;
  /** For a decision on a Bitbucket repository's latest check: how Bitbucket's merge check comes to read it
   *  (domain/gate.ts). Said for a no-go or a pin too, since the report keeps a go until the step runs again. */
  gate: string | null;
}

/** The check outcomes whose decision Bitbucket's modelpin-decision step reads; on any other outcome it reads
 *  nothing (relay decision.py DECIDABLE; cli.py exits before asking Jira), so the note isn't said. */
const READ_BY_GATE: ReadonlySet<MigrationRow["state"]> = new Set([
  "regression",
  "unmeasurable",
]);

/** Said under a decision on a Bitbucket check: the merge check reads it only once the pipeline carries it. */
export const GATE_NOTE =
  "Bitbucket's merge check reads this decision the next time the pipeline's modelpin-decision step runs on this commit.";

export interface DecisionView {
  form: DecisionForm | null;
  recorded: RecordedDecision | null;
  /** The recorded decision couldn't be read just now: the panel says so instead of "none recorded". */
  unavailable: boolean;
}

/** The comment author, read at view time: an account id, "gone" when the comment was deleted, null otherwise. */
export type CommentAuthor = string | "gone" | null;

const LABELS: Record<Decision, string> = {
  go: "Go",
  "no-go": "No-go",
  pin: "Pin",
};

export function decisionLabel(decision: Decision): string {
  return LABELS[decision];
}

export function isDecision(value: unknown): value is Decision {
  return typeof value === "string" && (DECISIONS as string[]).includes(value);
}

/** "retires" or "retired", by the viewer's date (both yyyy-mm-dd); the day itself is retired (copy.ts, hasPassed). */
export function retiresWord(retiredAt: string, today: string): string {
  return retiredAt.slice(0, 10) <= today ? "retired" : "retires";
}

/** Go, no-go and pin; from the retirement day on, no pin: there is no staying on a model its vendor has switched
 *  off (copy.ts, hasPassed, counts the day itself). Audit 16 Nov 2026, D3-6. */
export function decisionOptions(
  fromModel: string,
  toModel: string,
  retiredAt: string | null,
  today: string,
): DecisionForm["options"] {
  const options: DecisionForm["options"] = [
    { value: "go", label: `Go: switch to ${toModel}` },
    { value: "no-go", label: `No-go: don't switch to ${toModel}` },
  ];
  if (retiredAt && retiredAt.slice(0, 10) <= today) return options;
  return [
    ...options,
    {
      value: "pin",
      label: retiredAt
        ? `Pin: stay on ${fromModel} for now (${retiresWord(retiredAt, today)} ${displayDate(retiredAt)})`
        : `Pin: stay on ${fromModel} for now`,
    },
  ];
}

/** The first sentence of the decision comment, also shown with the recorded decision. */
export function decisionSummary(
  decision: Decision,
  fromModel: string,
  toModel: string,
  /** A live demo decision's prompt ("the prompt as first written"): a go or no-go holds on that prompt. */
  prompt: string | null = null,
): string {
  const on = prompt ? ` on ${prompt}` : "";
  return decision === "go"
    ? `Switch to ${toModel}${on}.`
    : decision === "no-go"
      ? `Don't switch to ${toModel}${on}.`
      : `Stay on ${fromModel} for now.`;
}

const POSTED =
  "If you select Record go, it's posted as a comment on this work item with this evidence.";

/** Design spec 3.6: the warning before a go on a check that wasn't clean; null for a clean one. */
export function goConfirm(
  check: CheckPayload,
): { title: string; body: string } | null {
  const to = check.to_model;
  if (check.outcome === "clean") return null;
  if (check.outcome === "regression") {
    const ids = check.results
      .filter((r) => r.verdict === "regression")
      .map((r) => r.scenario_id);
    const n = Math.max(check.counts.regression, ids.length, 1);
    const named =
      ids.length > 0
        ? ` (${ids.slice(0, 5).join(", ")}${ids.length > 5 ? " and more" : ""})`
        : "";
    return {
      title:
        n === 1 ? "Switch with a regression" : `Switch with ${n} regressions`,
      body: `Modelpin found ${plural(n, "regression")} moving to ${to}${named}. Switching now changes how ${n === 1 ? "this scenario behaves" : "these scenarios behave"}. ${POSTED}`,
    };
  }
  if (check.outcome === "unmeasurable") {
    const missing = unmeasurable(check);
    return missing > 0
      ? {
          title: "Switch not fully measured",
          body: `Modelpin couldn't measure ${plural(missing, "scenario")} moving to ${to}, so there's no evidence that ${to} behaves the same on ${missing === 1 ? "it" : "them"}. ${POSTED}`,
        }
      : {
          title: "Switch not measured",
          body: `Modelpin couldn't measure this switch, so there's no evidence that ${to} behaves the same. ${POSTED}`,
        };
  }
  return {
    title: "Switch not measured",
    body: `The latest check didn't produce a result, so there's no evidence that ${to} behaves the same. ${POSTED}`,
  };
}

/** What the panel shows: the form when there is a check to decide on, and the decision already recorded. */
export function decisionView(
  row: MigrationRow,
  latest: RunRecord | null,
  record: DecisionRecord | null,
  checkruns: CheckrunRow[],
  author: CommentAuthor,
  unavailable: boolean,
  today: string,
  /** The prompt a live demo check ran on, by run key (null when unknown or not the live demo). */
  promptOf: (runKey: string) => string | null = () => null,
): DecisionView | null {
  const runKey = row.latestRunKey;
  const decidable =
    CHECKED.has(row.state) &&
    runKey !== undefined &&
    latest !== null &&
    latest.check.run_key === runKey;
  const form: DecisionForm | null =
    decidable && latest
      ? {
          runKey: runKey as string,
          fromModel: latest.check.from_model,
          toModel: latest.check.to_model,
          options: decisionOptions(
            latest.check.from_model,
            latest.check.to_model,
            row.retiredAt ?? null,
            today,
          ),
          confirmGo: goConfirm(latest.check),
          sample: row.sample,
          ...(liveVariantOf(latest.source)
            ? { prompt: promptPhrase(liveVariantOf(latest.source)!) }
            : {}),
        }
      : null;
  const recorded: RecordedDecision | null = record
    ? {
        decision: record.decision,
        label: decisionLabel(record.decision),
        summary: decisionSummary(
          record.decision,
          record.fromModel,
          record.toModel,
          promptOf(record.runKey),
        ),
        at: record.at,
        runAt:
          checkruns.find((r) => r.runKey === record.runKey)?.createdAt ?? null,
        by: author && author !== "gone" ? author : null,
        stale: record.runKey !== runKey,
        commentGone: author === "gone",
        gate:
          record.runKey === runKey &&
          row.repoKey.startsWith("bitbucket:") &&
          READ_BY_GATE.has(row.state)
            ? GATE_NOTE
            : null,
      }
    : null;
  return form || recorded || unavailable
    ? { form, recorded, unavailable }
    : null;
}

/** Trims, keeps line breaks (at most one blank line in a row), and drops other control characters. */
export function cleanReason(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function outcomeWords(run: CheckrunRow): string {
  switch (run.outcome) {
    case "regression":
      return plural(Math.max(run.regressions, 1), "regression");
    case "clean":
      return "no regression";
    case "unmeasurable":
      return "couldn't measure";
    default:
      return "no result";
  }
}

/** The newest runs whose prompts a live demo decision reads: the panel's Run history length (RUN_HISTORY, kept as a
 *  number here so this module imports no values from domain/panel, which imports from it). */
const PROMPTS_READ = 10;

/** "gpt-6-luna (2 regressions)" for each other candidate, newest run each, newest first. On the live demo a
 *  candidate is a replacement on a prompt (`prompts`: a run key's prompt phrase, "the prompt as first written"), so
 *  the same replacement on another prompt is listed too, with its prompt: "claude-sonnet-5-5 on the prompt as first
 *  written (2 regressions)". `prompt` is the decided check's. */
export function alsoTested(
  checkruns: CheckrunRow[],
  toModel: string,
  prompts: ReadonlyMap<string, string> = new Map(),
  prompt: string | null = null,
): string[] {
  const newest = new Map<string, CheckrunRow>();
  for (const run of checkruns) {
    const on = prompts.get(run.runKey) ?? null;
    // On the live demo (a prompt is given) a run whose prompt wasn't read is left out, not listed without it.
    if (prompt && !on) continue;
    if (run.toModel === toModel && on === prompt) continue;
    const key = `${run.toModel}|${on ?? ""}`;
    const seen = newest.get(key);
    if (!seen || run.createdAt > seen.createdAt) newest.set(key, run);
  }
  return [...newest.values()]
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((run) => {
      const on = prompts.get(run.runKey);
      return `${run.toModel}${on ? ` on ${on}` : ""} (${outcomeWords(run)})`;
    });
}

export interface DecisionPorts extends LookupPorts {
  runRecord(runKey: string): Promise<RunRecord | null>;
  checkruns(migrationId: string): Promise<CheckrunRow[]>;
  decisionRecord(migrationId: string): Promise<DecisionRecord | null>;
  /** Whether the user has Add comments on the work item (GET /rest/api/3/mypermissions, as the user). */
  canComment(issueKey: string): Promise<boolean>;
  /** The author of a comment, read as the user; "gone" when it was deleted. */
  commentAuthor(issueKey: string, commentId: string): Promise<CommentAuthor>;
  /** Claims the right to post a decision on this migration for a short time; false when someone else holds it. */
  claimDecision(migrationId: string): Promise<boolean>;
  releaseDecision(migrationId: string): Promise<void>;
  /** Posts the comment as the user, with a `modelpin-decision` property. */
  postDecisionComment(
    issueKey: string,
    body: Doc,
    property: { runKey: string; decision: Decision },
  ): Promise<
    | { status: "posted"; id: string }
    | { status: "forbidden" | "limit" | "failed" }
  >;
  saveDecision(migrationId: string, record: DecisionRecord): Promise<void>;
  nowMs(): number;
}

export interface DecisionInput {
  decision?: unknown;
  reason?: unknown;
  runKey?: unknown;
  acknowledged?: unknown;
}

export type DecisionError =
  | "invalid"
  | "no-access"
  | "not-migration"
  | "no-check"
  | "stale"
  | "needs-confirmation"
  | "no-pin"
  | "too-long"
  | "cannot-comment"
  | "comment-limit"
  | "comment-failed"
  | "in-progress"
  | "not-saved"
  | "failed";

export type DecisionResult =
  | { ok: true; decision: Decision; already: boolean }
  | { ok: false; error: DecisionError };

const SAVE_ATTEMPTS = 3;

export async function recordDecision(
  ports: DecisionPorts,
  issueKey: unknown,
  input: DecisionInput | null | undefined,
): Promise<DecisionResult> {
  const decision = input?.decision;
  const runKey = input?.runKey;
  if (
    !isDecision(decision) ||
    typeof runKey !== "string" ||
    !RUN_KEY.test(runKey)
  )
    return { ok: false, error: "invalid" };
  const reason = cleanReason(input?.reason);
  if (reason.length > MAX_REASON) return { ok: false, error: "too-long" };

  const found = await findMigration(ports, issueKey);
  if (!found.ok) return found;
  const row = found.row;
  if (!CHECKED.has(row.state) || !row.latestRunKey)
    return { ok: false, error: "no-check" };
  if (runKey !== row.latestRunKey) return { ok: false, error: "stale" };
  const latest = await ports.runRecord(runKey);
  if (!latest || latest.check.run_key !== runKey || !belongsTo(latest, row))
    return { ok: false, error: "no-check" };
  if (
    decision === "go" &&
    goConfirm(latest.check) !== null &&
    input?.acknowledged !== true
  )
    return { ok: false, error: "needs-confirmation" };
  // From the retirement day on there is no pin (decisionOptions): the form doesn't offer one, and a request from
  // elsewhere (the Rovo agent) is refused here too (review of 27 Nov 2026: the agent recorded a pin on a retired
  // model, and the grid then said "Pinned on … Ship the switch now.").
  if (
    decision === "pin" &&
    row.retiredAt &&
    hasPassed(row.retiredAt, ports.nowMs())
  )
    return { ok: false, error: "no-pin" };
  if (!(await ports.canComment(found.issueKey)))
    return { ok: false, error: "cannot-comment" };

  // The same decision, reason and run, whose comment is still there, is already recorded: a retry after a lost
  // reply or a second run of the same request posts nothing. A new reason, or a deleted comment, posts again.
  const reasonHash = shortHash(reason);
  const existing = await ports.decisionRecord(found.id);
  if (
    existing &&
    existing.runKey === runKey &&
    existing.decision === decision &&
    existing.reasonHash === reasonHash &&
    (await ports.commentAuthor(found.issueKey, existing.commentId)) !== "gone"
  )
    return { ok: true, decision, already: true };

  // One decision in flight per migration: two requests at once can't both post.
  if (!(await ports.claimDecision(found.id)))
    return { ok: false, error: "in-progress" };
  try {
    const runs = await ports.checkruns(found.id);
    // A live demo work item holds checks of every prompt: the comment says which one the decision rests on, and
    // the other prompts' checks are read for theirs (at most the 10 newest, as the panel lists).
    const variant = liveVariantOf(latest.source);
    const prompts = new Map<string, string>();
    if (variant) {
      const newest = [...runs]
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, PROMPTS_READ);
      // These reads only name the other checks' prompts: one that fails leaves its check out of "Also tested" and
      // never stops the decision (code review, 15 Nov 2026).
      const records = await Promise.all(
        newest.map((r) =>
          r.runKey === runKey
            ? latest
            : Promise.resolve()
                .then(() => ports.runRecord(r.runKey))
                .catch(() => null),
        ),
      );
      newest.forEach((r, i) => {
        const other = liveVariantOf(records[i]?.source);
        if (other) prompts.set(r.runKey, promptPhrase(other));
      });
    }
    const prompt = variant ? promptPhrase(variant) : null;
    const body = decisionComment({
      decision,
      reason,
      check: latest.check,
      source: latest.source,
      retiredAt: row.retiredAt ?? null,
      sourceUrl: row.sourceUrl ?? null,
      today: new Date(ports.nowMs()).toISOString().slice(0, 10),
      alsoTested: alsoTested(runs, latest.check.to_model, prompts, prompt),
      sample: row.sample,
      prompt,
    });
    const posted = await ports.postDecisionComment(found.issueKey, body, {
      runKey,
      decision,
    });
    if (posted.status === "forbidden")
      return { ok: false, error: "cannot-comment" };
    if (posted.status === "limit") return { ok: false, error: "comment-limit" };
    if (posted.status !== "posted")
      return { ok: false, error: "comment-failed" };

    const record: DecisionRecord = {
      decision,
      at: ports.nowMs(),
      runKey,
      fromModel: latest.check.from_model,
      toModel: latest.check.to_model,
      commentId: posted.id,
      reasonHash,
    };
    for (let attempt = 1; ; attempt += 1) {
      try {
        await ports.saveDecision(found.id, record);
        return { ok: true, decision, already: false };
      } catch {
        // The comment is already posted, so the save is retried rather than the whole decision.
        if (attempt >= SAVE_ATTEMPTS) return { ok: false, error: "not-saved" };
      }
    }
  } finally {
    await ports.releaseDecision(found.id).catch(() => undefined);
  }
}

/** A stored record read back from KVS, or null when it isn't one. */
export function asDecisionRecord(value: unknown): DecisionRecord | null {
  const v = value as Partial<DecisionRecord> | null;
  return v &&
    typeof v === "object" &&
    isDecision(v.decision) &&
    typeof v.at === "number" &&
    typeof v.runKey === "string" &&
    typeof v.fromModel === "string" &&
    typeof v.toModel === "string" &&
    typeof v.commentId === "string"
    ? (v as DecisionRecord)
    : null;
}
