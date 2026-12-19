import Ajv2020 from "ajv/dist/2020";
import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import {
  DECISION_QUERY_SCHEMA,
  isDecisionQuery,
  validateDecisionQuery,
} from "../src";

const root = join(__dirname, "..");
const schema = JSON.parse(
  readFileSync(
    join(root, "schema", "modelpin-decision-query.v1.schema.json"),
    "utf8",
  ),
) as Record<string, unknown>;
const fixtures = JSON.parse(
  readFileSync(join(root, "fixtures", "decision-queries.json"), "utf8"),
) as { valid: unknown[]; invalid: { why: string; query: unknown }[] };
const ajv = new Ajv2020({ strict: true, allErrors: true });
const bySchema = ajv.compile(schema);

describe("decision query v1", () => {
  it("names the schema the file declares", () => {
    expect(
      (schema.properties as Record<string, { const?: string }>).schema.const,
    ).toBe(DECISION_QUERY_SCHEMA);
  });

  it.each(fixtures.valid.map((q, i) => [i, q]))(
    "accepts valid fixture %i, as the schema does",
    (_, query) => {
      expect(bySchema(query)).toBe(true);
      expect(validateDecisionQuery(query)).toEqual(query);
    },
  );

  it.each(fixtures.invalid.map((c) => [c.why, c.query]))(
    "refuses %s, as the schema does",
    (_, query) => {
      expect(bySchema(query)).toBe(false);
      expect(validateDecisionQuery(query)).toBeNull();
    },
  );

  it("tells a query from an event by its schema field only", () => {
    expect(isDecisionQuery({ schema: DECISION_QUERY_SCHEMA })).toBe(true);
    expect(isDecisionQuery({ schema: "modelpin.atlassian/v1" })).toBe(false);
    expect(isDecisionQuery([DECISION_QUERY_SCHEMA])).toBe(false);
    expect(isDecisionQuery(null)).toBe(false);
  });
});
