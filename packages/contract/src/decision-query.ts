// The decision query (schema/modelpin-decision-query.v1.schema.json): `modelpin-relay decision` asks the web trigger
// whether a person recorded a go in Jira on this exact check (its run key), still the switch's latest, on this
// commit. A hand-written validator for a flat object of nine strings; tests/decision-query.test.ts checks it against
// the JSON schema with ajv on the shared fixtures, so the two can't drift.

/** Value of the query's `schema` field. */
export const DECISION_QUERY_SCHEMA = "modelpin.atlassian/decision-query/v1";

export interface DecisionQuery {
  schema: typeof DECISION_QUERY_SCHEMA;
  event_id: string;
  sent_at: string;
  relay_version: string;
  repo_key: string;
  commit: string;
  /** The checked run's key: the report's external_id, the event's check.run_key. */
  run_key: string;
  from_model: string;
  to_model: string;
}

const PATTERNS: Record<Exclude<keyof DecisionQuery, "schema">, RegExp> = {
  event_id:
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  sent_at: /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$/,
  relay_version: /^[0-9]+\.[0-9]+\.[0-9]+([.+-][0-9A-Za-z.+-]+)?$/,
  repo_key: /^(bitbucket|github):[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/,
  commit: /^[0-9a-f]{40}([0-9a-f]{24})?$/,
  run_key: /^[0-9a-f]{64}$/,
  from_model: /^[\s\S]{1,200}$/u,
  to_model: /^[\s\S]{1,200}$/u,
};

const MAX_LENGTH: Partial<Record<keyof DecisionQuery, number>> = {
  relay_version: 32,
  repo_key: 300,
  from_model: 200,
  to_model: 200,
};

const FIELDS = new Set<string>(["schema", ...Object.keys(PATTERNS)]);

/** Whether a parsed body is a decision query at all (its `schema` field), before it is validated. */
export function isDecisionQuery(value: unknown): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    (value as Record<string, unknown>).schema === DECISION_QUERY_SCHEMA
  );
}

/** The query, or null when anything is missing, extra or out of pattern. */
export function validateDecisionQuery(value: unknown): DecisionQuery | null {
  if (!isDecisionQuery(value)) return null;
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) if (!FIELDS.has(key)) return null;
  for (const [key, pattern] of Object.entries(PATTERNS)) {
    const field = record[key];
    if (typeof field !== "string") return null;
    const max = MAX_LENGTH[key as keyof DecisionQuery];
    // JSON Schema's maxLength counts code points, as [...field] does.
    if (max !== undefined && [...field].length > max) return null;
    if (!pattern.test(field)) return null;
  }
  return record as unknown as DecisionQuery;
}
