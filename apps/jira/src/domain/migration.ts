// The `migration` and `checkrun` Custom Entity rows (BUILD_BRIEF 7.5 as corrected in docs/DESIGN_SPEC.md 7):
// times are float epoch milliseconds, and an attribute with no value is left out, never written as "".

import type { CheckEvent, WatchModel } from "@modelpin/contract";
import { displayDate, hasPassed, isAddedRepo, repoName } from "./copy";

export type MigrationState =
  "watching" | "regression" | "clean" | "unmeasurable" | "error" | "resolved";

export interface MigrationRow {
  repoKey: string;
  currentModel: string;
  state: MigrationState;
  sample: boolean;
  updatedAt: number;
  targetModel?: string;
  issueKey?: string;
  projectKey?: string;
  provider?: string;
  vendorStatus?: "active" | "deprecated" | "retired";
  affected?: boolean;
  successor?: string;
  sourceUrl?: string;
  fetchedAt?: string;
  deprecatedAt?: string;
  retiredAt?: string;
  registryKnown?: boolean;
  ownerAccountId?: string;
  ownerSource?: "setup" | "component" | "project" | "none";
  deadlineVersionId?: string;
  deadlineDate?: string;
  lateDependents?: number;
  latestRunKey?: string;
  latestRegressions?: number;
  latestPrId?: number;
  lastCheckedAt?: number;
  decision?: "go" | "no-go" | "pin";
  decidedAt?: number;
  decisionRunKey?: string;
  /** The branch whose scan first reported the model; only a scan of that branch can resolve it. */
  watchBranch?: string;
  /** Created by a repository scan a Jira admin started (domain/live.ts): Setup's removal deletes only these. */
  scan?: boolean;
}

export interface CheckrunRow {
  migrationKey: string;
  runKey: string;
  toModel: string;
  outcome: string;
  regressions: number;
  minor: number;
  unchanged: number;
  unmeasurable: number;
  sample: boolean;
  createdAt: number;
  commit?: string;
  prId?: number;
}

/** Drops undefined, null and empty-string values: entity strings must not be empty. */
export function compact<T extends object>(row: T): T {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (value === undefined || value === null) continue;
    if (typeof value === "string" && value.trim() === "") continue;
    out[key] = value;
  }
  return out as T;
}

/** "Migrate x off y before <date>", or "..., retired <date>" when the work item opens on or after that date. */
export function watchSummary(
  repoKey: string,
  model: WatchModel,
  nowMs: number,
): string {
  const base = baseSummary(repoKey, model.id);
  if (!model.retired_at) return base;
  const date = displayDate(model.retired_at);
  return (
    hasPassed(model.retired_at, nowMs)
      ? `${base}, retired ${date}`
      : `${base} before ${date}`
  ).slice(0, 250);
}

/** The title without a date: what a check gives, and what a later watch may still date (apply.ts, fillDates). */
export function baseSummary(repoKey: string, model: string): string {
  // An added model has no repository: the team calls it, wherever that is.
  return (
    isAddedRepo(repoKey)
      ? `Migrate off ${model}`
      : `Migrate ${repoName(repoKey)} off ${model}`
  ).slice(0, 250);
}

/**
 * The model as an earlier scan described it, from the facts its row keeps, for a check that opens the work item once
 * the retirement date is known (QUALITY_REVIEW_4, C-01): the work item then opens as a scan's would. Null before any
 * scan gave a date. The row keeps neither the files that name the model nor who named the successor, so those are left
 * out; the command tests the named successor, as Modelpin's own does.
 */
export function knownModel(row: MigrationRow): WatchModel | null {
  if (!row.retiredAt) return null;
  return {
    id: row.currentModel,
    known: row.registryKnown ?? true,
    status: row.vendorStatus ?? null,
    effective_status: null,
    deprecated_at: row.deprecatedAt ?? null,
    retired_at: row.retiredAt,
    days_remaining: null,
    affected: row.affected ?? true,
    replacement_id: row.successor ?? null,
    replacement_provider: null,
    source_url: row.sourceUrl ?? null,
    fetched_at: row.fetchedAt ?? null,
    has_baseline: false,
    check_command: row.successor
      ? `modelpin check --from ${row.currentModel} --to ${row.successor}`
      : null,
    sources: [],
    role: "app",
    notes: null,
    code_refs: [],
    history_keys: [],
  };
}

/** The same title a watch gives, so a migration's title doesn't go stale when another candidate is tested. */
export function checkSummary(event: CheckEvent): string {
  return baseSummary(event.source.repo_key, event.check.from_model);
}

/** When the run was sent (the relay's clock, checked on ingest), so history follows run order, not delivery. */
export function sentAtMs(event: { sent_at: string }, fallback: number): number {
  const ms = Date.parse(event.sent_at);
  return Number.isFinite(ms) ? ms : fallback;
}

export function newRow(
  repoKey: string,
  currentModel: string,
  sample: boolean,
  now: number,
): MigrationRow {
  return { repoKey, currentModel, state: "watching", sample, updatedAt: now };
}

/** Registry facts from a watch row. A check outcome already stored stays the state; a resolved model that is
 *  reported again goes back to watching. */
export function withWatchFacts(
  row: MigrationRow,
  model: WatchModel,
  now: number,
): MigrationRow {
  return compact<MigrationRow>({
    ...row,
    state: row.state === "resolved" ? "watching" : row.state,
    vendorStatus: model.status ?? undefined,
    affected: model.affected,
    successor: model.replacement_id ?? undefined,
    sourceUrl: model.source_url ?? undefined,
    fetchedAt: model.fetched_at ?? undefined,
    deprecatedAt: model.deprecated_at ?? undefined,
    retiredAt: model.retired_at ?? undefined,
    registryKnown: model.known,
    updatedAt: now,
  });
}

export function withCheckOutcome(
  row: MigrationRow,
  event: CheckEvent,
  now: number,
): MigrationRow {
  const c = event.check;
  return compact<MigrationRow>({
    ...row,
    state: c.outcome,
    targetModel: c.to_model,
    provider: c.provider ?? row.provider,
    latestRunKey: c.run_key,
    latestRegressions: c.counts.regression,
    latestPrId: event.source.pr_id ?? undefined,
    lastCheckedAt: sentAtMs(event, now),
    updatedAt: now,
  });
}

export function checkrunRow(
  migrationKey: string,
  event: CheckEvent,
  now: number,
): CheckrunRow {
  const c = event.check;
  return compact<CheckrunRow>({
    migrationKey,
    runKey: c.run_key,
    toModel: c.to_model,
    outcome: c.outcome,
    regressions: c.counts.regression,
    minor: c.counts.changed_minor,
    unchanged: c.counts.unchanged,
    unmeasurable: c.counts.insufficient_evidence + c.not_compared.length,
    sample: event.sample,
    createdAt: sentAtMs(event, now),
    commit: event.source.commit ?? undefined,
    prId: event.source.pr_id ?? undefined,
  });
}
