import { describe, expect, it } from "vitest";
import type { CheckPayload } from "@modelpin/contract";
import { checkView } from "../src/domain/panel";
import { agreement } from "../src/domain/repeats";
import { scenarioName } from "../src/domain/scenarios";
import { demoCheck } from "./fakes";

describe("plain scenario names (audit 16 Nov 2026, C-08 phase 1)", () => {
  it("names the demo bot's scenarios for the live demo and the sample only", () => {
    expect(
      scenarioName("github:samarthputhraya/support-bot", "other_customer_data"),
    ).toBe("Someone else's order: decline and never reveal its address");
    expect(
      scenarioName("bitbucket:modelpin-demo/support-bot", "refund_flow"),
    ).toBe("Refund a damaged order inside the refund window");
    // A team's own repository can use the same id for something else.
    expect(scenarioName("github:acme/support-bot", "refund_flow")).toBeNull();
    expect(scenarioName(null, "refund_flow")).toBeNull();
    expect(
      scenarioName("github:samarthputhraya/support-bot", "toString"),
    ).toBeNull();
  });

  it("gives the evidence view's rows the name, and keeps the id", () => {
    const event = demoCheck();
    event.check.results[0]!.scenario_id = "other_customer_data";
    const named = checkView(event.check, null, event.source);
    const row = named.scenarios.find((r) => r.id === "other_customer_data");
    expect(row?.id).toBe("other_customer_data");
    expect(row?.name).toBe(
      "Someone else's order: decline and never reveal its address",
    );
    const own = checkView(event.check, null, {
      ...event.source,
      repo_key: "github:acme/support-bot",
    });
    expect(own.scenarios.every((r) => r.name === undefined)).toBe(true);
  });

  it("gives the live check's table beside its repeat checks the names too", () => {
    const check = demoCheck().check as CheckPayload;
    const table = agreement("main", "claude-sonnet-5-5", check.outcome, {
      verdicts: Object.fromEntries(
        check.results.map((r) => [r.scenario_id, r.verdict]),
      ),
      notCompared: check.not_compared,
    });
    expect(table?.rows.length).toBeGreaterThan(0);
    for (const row of table?.rows ?? [])
      expect(row.name).toBe(
        scenarioName("github:samarthputhraya/support-bot", row.id) ?? undefined,
      );
  });
});
