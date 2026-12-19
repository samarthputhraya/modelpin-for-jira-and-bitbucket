import { describe, expect, it } from "vitest";
import { decide, firstRegressed } from "../src/domain/decide";

// Report bodies shaped like the relay's (relay/src/modelpin_relay/insights.py), from tonight's live run on PR #1.
const item = (title: string, value: string | number) => ({
  title,
  type: typeof value === "number" ? "NUMBER" : "TEXT",
  value,
});

function report(
  result: string,
  outcome: string,
  counts: number[] = [],
  title = "Modelpin model check",
) {
  const [
    regressions = 0,
    confirmed = 0,
    minor = 0,
    unchanged = 0,
    unmeasurable = 0,
  ] = counts;
  return {
    title,
    result,
    data: [
      item("From model", "gpt-5.1-2025-11-13"),
      item("To model", "gpt-6-sol"),
      item("Outcome", outcome),
      item("Regressions", regressions),
      item("Confirmed regressions", confirmed),
      item("Minor changes", minor),
      item("Unchanged", unchanged),
      item("Unmeasurable", unmeasurable),
    ],
  };
}

const ok = (body: unknown, first: string | null = null) =>
  ({ kind: "report", status: 200, body, firstRegressed: first }) as const;

describe("merge decision (BUILD_BRIEF section 6)", () => {
  it("blocks a regression and names the first regressed scenario", () => {
    const d = decide(
      ok(
        report("FAILED", "regression", [3, 3, 1, 4, 0]),
        "other_customer_data",
      ),
    );
    expect(d).toEqual({
      success: false,
      message:
        "Modelpin: 3 confirmed regressions moving to gpt-6-sol (other_customer_data). Review them in the report before you merge.",
    });
  });

  it("says confirmed only when every regression was", () => {
    const d = decide(ok(report("FAILED", "regression", [1, 0, 0, 7, 0])));
    expect(d.message).toBe(
      "Modelpin: 1 regression moving to gpt-6-sol. Review it in the report before you merge.",
    );
  });

  it("passes a clean check and a skipped one", () => {
    expect(decide(ok(report("PASSED", "clean", [0, 0, 1, 7, 0])))).toEqual({
      success: true,
      message: "Modelpin: no regression on 8 scenarios (1 minor change).",
    });
    expect(decide(ok(report("PASSED", "skipped")))).toEqual({
      success: true,
      message: "Modelpin: no model change in this pull request.",
    });
  });

  it("never calls a run it couldn't measure a regression", () => {
    for (const outcome of ["unmeasurable", "error"]) {
      const d = decide(ok(report("FAILED", outcome)));
      expect(d.success).toBe(false);
      expect(d.message).not.toMatch(/regression/i);
    }
  });

  it("waits for a pending check and for a missing report, unless the repository allows it", () => {
    expect(decide(ok(report("PENDING", "pending"))).message).toBe(
      "Modelpin check is still running. Merge again when it finishes.",
    );
    const missing = {
      kind: "report",
      status: 404,
      body: null,
      firstRegressed: null,
    } as const;
    expect(decide(missing).success).toBe(false);
    expect(decide(missing, "allow").success).toBe(true);
  });

  it("fails closed on anything it can't read or that doesn't agree", () => {
    expect(decide({ kind: "unreadable" }).success).toBe(false);
    // Result and Outcome disagree: neither is trusted.
    expect(decide(ok(report("PASSED", "regression", [2, 2]))).success).toBe(
      false,
    );
    expect(decide(ok(report("FAILED", "clean"))).success).toBe(false);
    expect(decide(ok(report("PASSED", "something-new"))).success).toBe(false);
    expect(
      decide({ kind: "report", status: 500, body: null, firstRegressed: null })
        .success,
    ).toBe(false);
    // A regression report without a usable count or model is unreadable, not a pass.
    expect(decide(ok(report("FAILED", "regression", [0]))).success).toBe(false);
  });

  it("keeps every message within 200 characters", () => {
    const long = report("FAILED", "regression", [2, 2]);
    long.data[1] = item("To model", "x".repeat(300));
    expect(decide(ok(long, "y".repeat(90))).message.length).toBeLessThanOrEqual(
      200,
    );
  });
});

describe("a replayed recording (the try-it repository)", () => {
  const title = "Modelpin model check (recorded 6 Dec 2026)";
  it("names the recording's date before the result, and blocks a regression the same way", () => {
    const d = decide(
      ok(
        report("FAILED", "regression", [2, 2, 0, 6, 0], title),
        "other_customer_data",
      ),
    );
    expect(d).toEqual({
      success: false,
      message:
        "Modelpin, recorded 6 Dec 2026: 2 confirmed regressions moving to gpt-6-sol (other_customer_data). Review them in the report before you merge.",
    });
    expect(d.message.length).toBeLessThanOrEqual(200);
    expect(
      decide(ok(report("PASSED", "clean", [0, 0, 0, 8, 0], title))),
    ).toEqual({
      success: true,
      message: "Modelpin, recorded 6 Dec 2026: no regression on 8 scenarios.",
    });
    expect(
      decide(ok(report("FAILED", "unmeasurable", [0, 0, 0, 7, 1], title))),
    ).toEqual({
      success: false,
      message:
        "Modelpin, recorded 6 Dec 2026: this change couldn't be measured. See the pipeline log.",
    });
  });
  it("reads only the exact title, so a live check's message is unchanged", () => {
    for (const other of [
      "Modelpin model check",
      "Modelpin model check (recorded)",
      "Recorded 6 Dec 2026",
    ])
      expect(
        decide(ok(report("FAILED", "regression", [1, 1, 0, 7, 0], other)))
          .message,
      ).toMatch(/^Modelpin: 1 confirmed regression moving to gpt-6-sol\./);
  });
});

describe("first regressed scenario from the annotations", () => {
  it("takes the first failed annotation's scenario id", () => {
    expect(
      firstRegressed({
        values: [
          { title: "Modelpin: escalate_or_ticket", result: undefined },
          { title: "Modelpin: refund_outside_window", result: "FAILED" },
          { title: "Modelpin: other_customer_data", result: "FAILED" },
        ],
      }),
    ).toBe("refund_outside_window");
  });

  it("falls back to the summary when the title isn't returned", () => {
    expect(
      firstRegressed({
        values: [
          {
            summary: "Regression in policy_question moving to gpt-6-sol",
            result: "FAILED",
          },
        ],
      }),
    ).toBe("policy_question");
  });

  it("ignores anything that isn't a plain scenario id", () => {
    expect(
      firstRegressed({
        values: [{ title: "Modelpin: <b>x</b>", result: "FAILED" }],
      }),
    ).toBeNull();
    expect(firstRegressed(null)).toBeNull();
  });
});

describe("merge decision: a decision recorded in Jira (modelpin-relay decision)", () => {
  const decided = (decision: string, outcome = "regression", title?: string) => {
    const body = report(
      "FAILED",
      outcome,
      outcome === "regression" ? [2, 2, 1, 5, 0] : [0, 0, 0, 0, 8],
      title,
    );
    body.data.push(item("Decision", decision));
    return body;
  };

  it("lets a failed check merge once a person recorded a go on it, and says so", () => {
    expect(decide(ok(decided("go"), "refund_outside_window"))).toEqual({
      success: true,
      message:
        "Modelpin: 2 confirmed regressions moving to gpt-6-sol (refund_outside_window). A person recorded a go on this check in Jira, so the merge can go ahead.",
    });
  });

  it("keeps a no-go blocked and says who held it", () => {
    expect(decide(ok(decided("no-go")))).toEqual({
      success: false,
      message:
        "Modelpin: 2 confirmed regressions moving to gpt-6-sol. A person recorded a no-go on this check in Jira.",
    });
  });

  it("lets an unmeasurable check merge on a go too, and never an error", () => {
    expect(decide(ok(decided("go", "unmeasurable")))).toEqual({
      success: true,
      message:
        "Modelpin could not measure this change. A person recorded a go on this check in Jira, so the merge can go ahead.",
    });
    expect(decide(ok(decided("go", "error"))).success).toBe(false);
  });

  it("never opens for a go on a replayed recording, or for any other value", () => {
    const recorded = decided(
      "go",
      "regression",
      "Modelpin model check (recorded 6 Dec 2026)",
    );
    expect(decide(ok(recorded)).success).toBe(false);
    expect(decide(ok(decided("Go"))).success).toBe(false);
    expect(decide(ok(decided("yes"))).success).toBe(false);
  });

  it("never turns a passed result with a stray Decision into anything else", () => {
    const clean = report("PASSED", "clean", [0, 0, 0, 8, 0]);
    clean.data.push(item("Decision", "no-go"));
    expect(decide(ok(clean)).success).toBe(true);
  });
});
