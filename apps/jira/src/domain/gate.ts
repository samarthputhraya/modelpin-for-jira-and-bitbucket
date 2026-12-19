// Bitbucket's merge gate reads the decision recorded in Jira (DECISIONS, 10 Dec 2026, item 3). `modelpin-relay
// decision` sends a signed query (schema/modelpin-decision-query.v1.schema.json) from the pipeline; this answers it
// from what Jira already stores, and nothing is written. Pure: the adapter reads the three rows.
//
// A go opens the gate only when all of these hold, so a go never carries over to a check nobody decided on:
// - it is the decision on this switch's migration (the repository and the model it moves from), to this model;
// - it was recorded on the very check the report is from (the query's run key, kept on the report link's fragment since relay 0.2.1);
// - that check is still the migration's latest (a newer check needs a new decision);
// - that check ran on the commit the report is on.
// The pipeline carries the answer onto the report when its modelpin-decision step runs; a later change in Jira
// reaches the report the next time it runs (the panel says so under a Bitbucket check's decision). Deleting the
// decision's comment doesn't undo the decision: recording a no-go does.
// A no-go or a pin on that same check answers "no-go"; anything else, "none". Sample data and repository scans
// have their own migration ids (domain/keys.ts), so the query never reads them.

import type { DecisionQuery } from "@modelpin/contract";
import type { DecisionRecord } from "./decision";
import type { CheckrunRow, MigrationRow } from "./migration";

export type GateAnswer = "go" | "no-go" | "none";

export function gateAnswer(
  query: DecisionQuery,
  record: DecisionRecord | null,
  migration: MigrationRow | null,
  run: CheckrunRow | null,
): GateAnswer {
  if (!record || !migration || !run) return "none";
  if (
    record.fromModel !== query.from_model ||
    record.toModel !== query.to_model
  )
    return "none";
  if (record.runKey !== query.run_key) return "none";
  if (migration.latestRunKey !== record.runKey) return "none";
  if (run.runKey !== record.runKey || run.commit !== query.commit)
    return "none";
  return record.decision === "go" ? "go" : "no-go";
}
