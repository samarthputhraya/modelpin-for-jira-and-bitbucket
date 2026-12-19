// TypeScript shape of the v1 event (schema/modelpin-event.v1.schema.json, BUILD_BRIEF 5.2). The schema is the
// source of truth; tests/schema.test.ts checks that typed examples of this shape validate against it.

export type Verdict =
  "unchanged" | "changed_minor" | "regression" | "insufficient_evidence";
export type Outcome = "clean" | "regression" | "unmeasurable" | "error";
export type WatchStatus = "active" | "deprecated" | "retired";
export type MatchMode = "strict" | "unordered" | "subset" | "superset";
export type Truncated =
  | "migration_report_markdown"
  | "examples"
  | "unchanged_results"
  | "history_keys";

export interface EventSource {
  ci: "bitbucket" | "github" | "local";
  repo_key: string;
  repo_url: string | null;
  commit: string | null;
  branch: string | null;
  pr_id: number | null;
  pr_url: string | null;
  build_url: string | null;
  build_number: string | null;
  jira_keys: string[];
  code_refs: string[];
  history_keys: string[];
}

export interface Signals {
  tool_call_match: number | null;
  tool_arg_match: number | null;
  format_valid: boolean | null;
  refusal_delta: number | null;
  semantic_score: number | null;
  latency_delta_ms: number | null;
  token_delta: number | null;
  degenerate_baseline: number | null;
  degenerate_candidate: number | null;
  baseline_runs: number | null;
  candidate_runs: number | null;
}

export interface ExampleSide {
  tool_calls: string[];
  output: string | null;
  refused: boolean;
}

export interface ScenarioResult {
  scenario_id: string;
  scenario_path: string | null;
  verdict: Verdict;
  confidence: number;
  explanation: string;
  confirmed: boolean | null;
  signals: Signals;
  example: {
    baseline: ExampleSide | null;
    candidate: ExampleSide | null;
  } | null;
}

export interface CheckPayload {
  run_key: string;
  from_model: string;
  to_model: string;
  provider: string | null;
  judge_model: string | null;
  exit_code: number | null;
  outcome: Outcome;
  record_found: boolean;
  not_compared: string[];
  counts: {
    unchanged: number;
    changed_minor: number;
    regression: number;
    insufficient_evidence: number;
  };
  results: ScenarioResult[];
  coverage_notes: string[];
  match_overrides: Record<string, MatchMode>;
  migration_report_markdown: string | null;
}

export interface WatchModel {
  id: string;
  known: boolean;
  status: WatchStatus | null;
  effective_status: WatchStatus | null;
  deprecated_at: string | null;
  retired_at: string | null;
  days_remaining: number | null;
  affected: boolean;
  replacement_id: string | null;
  replacement_provider: string | null;
  source_url: string | null;
  fetched_at: string | null;
  has_baseline: boolean;
  check_command: string | null;
  sources: ("config" | "scan" | "baseline")[];
  role: "app" | "judge";
  notes: string | null;
  code_refs: string[];
  history_keys: string[];
}

export interface WatchPayload {
  registry_newest_fetched_at: string | null;
  exit_code: number | null;
  models: WatchModel[];
}

interface EventBase {
  schema: "modelpin.atlassian/v1";
  event_id: string;
  sent_at: string;
  relay_version: string;
  modelpin_version: string | null;
  sample: boolean;
  source: EventSource;
  truncated: Truncated[];
}

export interface CheckEvent extends EventBase {
  kind: "check";
  check: CheckPayload;
  watch: null;
}

export interface WatchEvent extends EventBase {
  kind: "watch";
  check: null;
  watch: WatchPayload;
}

export type ModelpinEvent = CheckEvent | WatchEvent;
