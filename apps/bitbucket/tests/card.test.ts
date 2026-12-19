import { describe, expect, it } from "vitest";
import { cardView } from "../src/domain/card";
import { decide } from "../src/domain/decide";

// Report bodies shaped like the relay's (relay/src/modelpin_relay/insights.py); PR #1's counts are from the live run
// of 9 Nov 2026 (3 regressions, 1 minor change, 4 unchanged, 8 scenarios, 5 runs each).
const item = (title: string, value: string | number) => ({
  title,
  type: typeof value === "number" ? "NUMBER" : "TEXT",
  value,
});

const PIPELINE =
  "https://bitbucket.org/modelpin-demo/support-bot/pipelines/results/3";

function report(
  result: string,
  outcome: string,
  counts: number[] = [],
  extra: Record<string, unknown> = {},
) {
  const [
    regressions = 0,
    confirmed = 0,
    minor = 0,
    unchanged = 0,
    unmeasurable = 0,
  ] = counts;
  return {
    title: "Modelpin model check",
    result,
    link: PIPELINE,
    data: [
      item("From model", "gpt-5.1-2025-11-13"),
      item("To model", "gpt-6-sol"),
      item("Outcome", outcome),
      item("Regressions", regressions),
      item("Confirmed regressions", confirmed),
      item("Minor changes", minor),
      item("Unchanged", unchanged),
      item("Unmeasurable", unmeasurable),
      item("Runs per scenario", 5),
      item("Modelpin version", "0.5.3"),
    ],
    ...extra,
  };
}

const ok = (body: unknown, first: string | null = null) =>
  ({ kind: "report", status: 200, body, firstRegressed: first }) as const;

describe("pull request card (BUILD_BRIEF 6, feature 7)", () => {
  it("shows PR #1: the lozenge, the pair, the counts, the first regression and where to find what wasn't measured", () => {
    expect(
      cardView(
        ok(
          report("FAILED", "regression", [3, 3, 1, 4, 0]),
          "other_customer_data",
        ),
      ),
    ).toEqual({
      state: "regression",
      lozenge: { text: "3 regressions", appearance: "removed" },
      pair: "gpt-5.1-2025-11-13 → gpt-6-sol",
      lines: [
        "3 regressions on 8 scenarios, 5 runs each, confirmed on a second set of runs.",
        "First regressed scenario: other_customer_data.",
        "Also 1 minor change and 4 unchanged.",
        "Modelpin's notes on what this check doesn't cover are in the pipeline log.",
      ],
      pipeline: { href: PIPELINE, text: "Pipeline #3" },
      title: null,
    });
  });

  it("says confirmed only when every regression was, and counts scenarios it couldn't measure", () => {
    const view = cardView(ok(report("FAILED", "regression", [1, 0, 0, 6, 1])));
    expect(view.lines).toEqual([
      "1 regression on 8 scenarios, 5 runs each.",
      "Also 6 unchanged.",
      "1 scenario couldn't be measured. Modelpin's notes on what this check doesn't cover are in the pipeline log.",
    ]);
  });

  it("shows a clean check, with minor changes when there are any", () => {
    const view = cardView(ok(report("PASSED", "clean", [0, 0, 1, 7, 0])));
    expect([view.state, view.lozenge, view.lines[0]]).toEqual([
      "clean",
      { text: "No regression", appearance: "success" },
      "No regression on 8 scenarios (1 minor change), 5 runs each.",
    ]);
  });

  it("shows PR #2's skip, a pending check and a commit with no check", () => {
    expect(cardView(ok(report("PASSED", "skipped"))).lines).toEqual([
      "No model change in this pull request, so nothing was checked.",
    ]);
    const pending = cardView(ok(report("PENDING", "pending")));
    expect([pending.lozenge?.text, pending.pair, pending.lines]).toEqual([
      "Running",
      "From gpt-5.1-2025-11-13",
      ["Modelpin check is running on this commit."],
    ]);
    expect(
      cardView({
        kind: "report",
        status: 404,
        body: null,
        firstRegressed: null,
      }).lines,
    ).toEqual([
      "No Modelpin check on this commit yet. It shows here once the pipeline runs the check.",
    ]);
  });

  it("never calls an unmeasurable check or an error a regression", () => {
    const some = cardView(
      ok(report("FAILED", "unmeasurable", [0, 0, 0, 6, 2])),
    );
    expect([some.lozenge?.text, some.lines]).toEqual([
      "Couldn't measure",
      [
        "Modelpin couldn't measure 2 of 8 scenarios moving to gpt-6-sol, so it can't say whether gpt-6-sol behaves the same yet. The pipeline log lists what wasn't measured; check it, then run the pipeline again.",
      ],
    ]);
    const none = cardView(ok(report("FAILED", "unmeasurable")));
    expect(none.lines[0]).toMatch(/^Modelpin couldn't compare any scenario/);
    const error = cardView(ok(report("FAILED", "error")));
    expect([error.lozenge?.text, error.lines[0]]).toEqual([
      "No result",
      "The check didn't produce a result, so nothing about gpt-6-sol was measured. Check the pipeline log, then run the pipeline again.",
    ]);
    for (const v of [some, none, error])
      expect(v.lines.join(" ")).not.toMatch(/regression/i);
  });

  it("trusts neither the result nor the outcome when they disagree, like the merge check", () => {
    for (const body of [
      report("PASSED", "regression", [3, 3, 1, 4, 0]),
      report("FAILED", "clean", [0, 0, 0, 8, 0]),
      report("FAILED", "skipped"),
      report("FAILED", "regression", [0, 0, 0, 8, 0]),
      report("FAILED", "surprise"),
      "not an object",
    ]) {
      const view = cardView(ok(body));
      expect(view.state).toBe("unreadable");
      expect(view.title).toBe("Couldn't read report");
      expect(decide(ok(body)).success).toBe(false);
    }
    expect(cardView({ kind: "unreadable" }).state).toBe("unreadable");
    expect(
      cardView({
        kind: "report",
        status: 500,
        body: null,
        firstRegressed: null,
      }).state,
    ).toBe("unreadable");
  });

  it("links only to a Bitbucket address", () => {
    const elsewhere = cardView(
      ok(
        report("PASSED", "clean", [0, 0, 0, 8, 0], {
          link: "https://example.com/phish",
        }),
      ),
    );
    expect(elsewhere.pipeline).toBeNull();
    const script = cardView(
      ok(
        report("PASSED", "clean", [0, 0, 0, 8, 0], {
          link: "javascript:alert(1)",
        }),
      ),
    );
    expect(script.pipeline).toBeNull();
  });

  it("says first that a replayed recording is recorded, and never on a live check, a skip or a pending report", () => {
    const title = "Modelpin model check (recorded 6 Dec 2026)";
    const replay = cardView(
      ok(
        report("FAILED", "regression", [2, 2, 0, 6, 0], { title }),
        "other_customer_data",
      ),
    );
    expect(replay.state).toBe("regression");
    expect(replay.lines[0]).toBe(
      "Recorded check of 6 Dec 2026, replayed by this pipeline. No model was called.",
    );
    expect(replay.lines[1]).toBe(
      "2 regressions on 8 scenarios, 5 runs each, confirmed on a second set of runs.",
    );
    expect(
      cardView(ok(report("PASSED", "clean", [0, 0, 0, 8, 0], { title })))
        .lines[0],
    ).toMatch(/^Recorded check of 6 Dec 2026/);
    for (const body of [
      report("FAILED", "regression", [2, 2, 0, 6, 0]),
      report("PASSED", "skipped", [], { title }),
      report("PENDING", "pending", [], { title }),
      report("FAILED", "regression", [2, 2, 0, 6, 0], {
        title: "Modelpin model check (recorded yesterday)",
      }),
    ])
      expect(cardView(ok(body)).lines.join(" ")).not.toMatch(/Recorded/);
  });

  it("agrees with the merge check on every outcome it passes", () => {
    for (const [body, passes] of [
      [report("PASSED", "clean", [0, 0, 1, 7, 0]), true],
      [report("PASSED", "skipped"), true],
      [report("FAILED", "regression", [3, 3, 1, 4, 0]), false],
      [report("PENDING", "pending"), false],
    ] as const) {
      const state = cardView(ok(body)).state;
      expect(decide(ok(body)).success).toBe(passes);
      expect(state === "clean" || state === "skipped").toBe(passes);
    }
  });
});

describe("pull request card: a decision recorded in Jira", () => {
  const withDecision = (decision: string, outcome = "regression") => {
    const body = report(
      "FAILED",
      outcome,
      outcome === "regression" ? [3, 3, 1, 4, 0] : [0, 0, 0, 0, 8],
    );
    body.data.push(item("Decision", decision));
    return body;
  };

  it("says a person recorded a go, right after the count, and keeps the regressions", () => {
    const view = cardView(ok(withDecision("go"), "other_customer_data"));
    expect(view.lozenge).toEqual({ text: "3 regressions", appearance: "removed" });
    expect(view.lines[1]).toBe(
      "A person recorded a go on this check in Jira, so the merge can go ahead.",
    );
    expect(decide(ok(withDecision("go"))).success).toBe(true);
  });

  it("says a no-go, and the merge check agrees it stays blocked", () => {
    const view = cardView(ok(withDecision("no-go", "unmeasurable")));
    expect(view.lines[1]).toBe(
      "A person recorded a no-go on this check in Jira.",
    );
    expect(decide(ok(withDecision("no-go", "unmeasurable"))).success).toBe(
      false,
    );
  });

  it("ignores a Decision on a replayed recording", () => {
    const body = {
      ...withDecision("go"),
      title: "Modelpin model check (recorded 6 Dec 2026)",
    };
    expect(cardView(ok(body)).lines.join(" ")).not.toMatch(/recorded a go/);
  });
});
