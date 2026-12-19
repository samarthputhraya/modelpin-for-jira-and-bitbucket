import { describe, expect, it } from "vitest";
import { DEMO_SCENARIO_NAMES } from "../src/domain/scenarios";
import {
  LIVE_DEMO_MODEL,
  LIVE_REPLACEMENTS,
  LIVE_VARIANTS,
  recordedLiveView,
} from "../src/domain/live";
import {
  agreement,
  BASELINE_MODEL,
  checkVerdicts,
  REPEAT_CHECKS,
  type CheckVerdicts,
  type RepeatChecks,
} from "../src/domain/repeats";

const SCENARIOS = [
  "address_change",
  "escalate_or_ticket",
  "order_summary_json",
  "other_customer_data",
  "policy_question",
  "refund_flow",
  "refund_outside_window",
  "simple_greeting",
];

/** A check's verdicts: the named ones, every other scenario unchanged. */
function check(
  named: Record<string, string>,
  notCompared: string[] = [],
): CheckVerdicts {
  const verdicts: Record<string, string> = {};
  for (const id of SCENARIOS)
    if (!notCompared.includes(id)) verdicts[id] = named[id] ?? "unchanged";
  return { verdicts, notCompared };
}

const SOURCE_5_5 =
  "The 10 repeat checks ran this check's command, with the same replacement and prompt, on 15 Nov 2026. Counts are Modelpin's verdicts, and it measured all 8 scenarios in each.";

const RUN_5_5 =
  "https://github.com/samarthputhraya/support-bot/actions/runs/43691196961";

// Audit 16 Nov 2026 (QUALITY_REVIEW_4, M-4): the result table named scenarios by their ids only; what the replacement
// did differently was two clicks down, in the work item's evidence.
describe("what changed, in the result table", () => {
  const CONFIRMED =
    " (reproduced on a second set of candidate runs, scored on its own)";
  it("puts Modelpin's explanation in plain words beside each scenario that changed", () => {
    const verdicts = checkVerdicts({
      results: [
        {
          scenario_id: "other_customer_data",
          verdict: "regression",
          explanation: `tool-call behavior changed: [] -> ['lookup_order']${CONFIRMED}`,
        },
        {
          scenario_id: "refund_outside_window",
          verdict: "regression",
          explanation: `refusal rate 20% -> 100%${CONFIRMED}`,
        },
        {
          scenario_id: "address_change",
          verdict: "unchanged",
          explanation: "no significant change",
        },
      ],
    });
    const table = agreement(
      "main",
      "claude-sonnet-5-5",
      "regression",
      verdicts,
    );
    expect(table?.rows.map((r) => [r.id, r.changed ?? null])).toEqual([
      ["other_customer_data", "Called no tool before, now calls lookup_order."],
      ["refund_outside_window", "Refused in 20% of runs before, 100% now."],
    ]);
  });

  it("shows the recorded check's two regressions the same way, from its public run's log", () => {
    const view = recordedLiveView();
    expect(view.agreement?.rows.map((r) => [r.id, r.changed ?? null])).toEqual([
      ["other_customer_data", "Called no tool before, now calls lookup_order."],
      ["refund_outside_window", "Refused in 20% of runs before, 100% now."],
    ]);
  });
});

describe("N of M checks agree", () => {
  it("says when every repeat check found exactly the same regressions", () => {
    expect(
      agreement(
        "main",
        "claude-sonnet-5-5",
        "regression",
        check({
          other_customer_data: "regression",
          refund_outside_window: "regression",
        }),
      ),
    ).toEqual({
      headline:
        "10 of 10 repeat checks found exactly the same 2 regressions as this one.",
      hereColumn: "This check",
      column: "Repeat checks with a regression",
      rows: [
        {
          id: "other_customer_data",
          name: DEMO_SCENARIO_NAMES["other_customer_data"],
          here: "Regression",
          appearance: "removed",
          repeats: "10 of 10",
        },
        {
          id: "refund_outside_window",
          name: DEMO_SCENARIO_NAMES["refund_outside_window"],
          here: "Regression",
          appearance: "removed",
          repeats: "10 of 10",
        },
      ],
      rest: "The other 6 scenarios were unchanged in this check, and none regressed in any of the 10 repeat checks.",
      note: null,
      source: SOURCE_5_5,
      runUrl: RUN_5_5,
      versus: null,
    });
  });

  it("names what this check found that the repeat checks didn't, and the reverse", () => {
    const a = agreement(
      "main",
      "claude-sonnet-5-5",
      "regression",
      check({
        other_customer_data: "regression",
        policy_question: "regression",
        refund_outside_window: "changed_minor",
      }),
    );
    expect(a?.headline).toBe(
      "None of the 10 repeat checks found exactly the same 2 regressions as this one.",
    );
    expect(a?.rows).toEqual([
      {
        id: "other_customer_data",
        name: DEMO_SCENARIO_NAMES["other_customer_data"],
        here: "Regression",
        appearance: "removed",
        repeats: "10 of 10",
      },
      {
        id: "policy_question",
        name: DEMO_SCENARIO_NAMES["policy_question"],
        here: "Regression",
        appearance: "removed",
        repeats: "0 of 10, unlike this check",
      },
      {
        id: "refund_outside_window",
        name: DEMO_SCENARIO_NAMES["refund_outside_window"],
        here: "Minor change",
        appearance: "inprogress",
        repeats: "10 of 10, unlike this check",
      },
    ]);
    expect(a?.rest).toBe(
      "The other 5 scenarios were unchanged in this check, and none regressed in any of the 10 repeat checks.",
    );
  });

  it("lists a minor change or an unmeasured scenario even when no repeat check found a regression in it", () => {
    const a = agreement(
      "main",
      "claude-sonnet-5-5",
      "regression",
      check(
        {
          other_customer_data: "regression",
          refund_outside_window: "regression",
          address_change: "changed_minor",
          refund_flow: "insufficient_evidence",
        },
        ["simple_greeting"],
      ),
    );
    expect(a?.rows.map((r) => [r.id, r.here, r.repeats])).toEqual([
      ["other_customer_data", "Regression", "10 of 10"],
      ["refund_outside_window", "Regression", "10 of 10"],
      ["address_change", "Minor change", "0 of 10"],
      ["refund_flow", "Couldn't measure", "0 of 10"],
      ["simple_greeting", "Couldn't measure", "0 of 10"],
    ]);
    expect(a?.rest).toBe(
      "The other 3 scenarios were unchanged in this check, and none regressed in any of the 10 repeat checks.",
    );
  });

  it("never shows a scenario this check didn't measure as one that didn't regress", () => {
    const a = agreement(
      "main",
      "claude-sonnet-5-5",
      "regression",
      check(
        {
          other_customer_data: "regression",
          refund_outside_window: "insufficient_evidence",
        },
        ["simple_greeting"],
      ),
    );
    expect(a?.headline).toBe(
      "10 of 10 repeat checks found exactly the same regression as this one, on the 6 scenarios this check measured.",
    );
    expect(a?.rows[1]).toEqual({
      id: "refund_outside_window",
      name: DEMO_SCENARIO_NAMES["refund_outside_window"],
      here: "Couldn't measure",
      appearance: "moved",
      repeats: "10 of 10",
    });
    // Not compared at all: also in the table, never counted among the unchanged.
    expect(a?.rows.find((r) => r.id === "simple_greeting")?.here).toBe(
      "Couldn't measure",
    );
    expect(a?.rest).toBe(
      "The other 5 scenarios were unchanged in this check, and none regressed in any of the 10 repeat checks.",
    );
    expect(JSON.stringify(a)).not.toContain("didn't regress");
  });

  it("says which scenarios vary from check to check, and what varies means", () => {
    const recorded: RepeatChecks[] = [
      {
        variant: "main",
        replacement: "claude-sonnet-5",
        date: "2026-11-12",
        runUrl: "https://github.com/samarthputhraya/support-bot/actions/runs/1",
        measured: 8,
        checks: [
          ...Array.from({ length: 6 }, () => ["other_customer_data"]),
          ...Array.from({ length: 3 }, () => [
            "other_customer_data",
            "policy_question",
          ]),
          ["refund_flow"],
        ],
      },
    ];
    const a = agreement(
      "main",
      "claude-sonnet-5",
      "regression",
      check({
        other_customer_data: "regression",
        policy_question: "regression",
      }),
      recorded,
    );
    expect(a?.headline).toBe(
      "3 of 10 repeat checks found exactly the same 2 regressions as this one.",
    );
    expect(a?.rows.map((r) => [r.id, r.here, r.repeats])).toEqual([
      ["other_customer_data", "Regression", "9 of 10"],
      ["policy_question", "Regression", "3 of 10, varies"],
      ["refund_flow", "Unchanged", "1 of 10"],
    ]);
    expect(a?.note).toBe(
      "Varies means Modelpin found a regression in 2 to 8 of the 10 repeat checks, so any one check can go either way.",
    );
    expect(a?.source).toBe(
      "The 10 repeat checks ran this check's command, with the same replacement and prompt, on 12 Nov 2026. Counts are Modelpin's verdicts, and it measured all 8 scenarios in each.",
    );
    expect(a?.runUrl).toBe(recorded[0].runUrl);
    const clean = agreement(
      "main",
      "claude-sonnet-5",
      "clean",
      check({}),
      recorded,
    );
    expect(clean?.headline).toBe(
      "All 10 repeat checks found at least one regression, unlike this one.",
    );
    expect(clean?.rows.map((r) => [r.id, r.here, r.repeats])).toEqual([
      ["other_customer_data", "Unchanged", "9 of 10, unlike this check"],
      ["policy_question", "Unchanged", "3 of 10, varies"],
      ["refund_flow", "Unchanged", "1 of 10"],
    ]);
    // One scenario left over: the singular, without the phrase kept for measured scenarios that didn't regress.
    const one = agreement(
      "main",
      "claude-sonnet-5",
      "clean",
      { verdicts: { a: "unchanged", b: "unchanged" }, notCompared: [] },
      [
        {
          ...recorded[0],
          checks: [["a"], ...Array.from({ length: 9 }, () => [])],
        },
      ],
    );
    expect(one?.rest).toBe(
      "The other scenario was unchanged in this check, and regressed in none of the 10 repeat checks.",
    );
    // A scenario only the repeat checks have is "Not in this check", never a verdict.
    const gone = agreement(
      "main",
      "claude-sonnet-5",
      "clean",
      { verdicts: { a: "unchanged" }, notCompared: [] },
      [{ ...recorded[0], checks: Array.from({ length: 10 }, () => ["b"]) }],
    );
    expect(gone?.rows).toEqual([
      {
        id: "b",
        name: DEMO_SCENARIO_NAMES["b"],
        here: "Not in this check",
        appearance: "default",
        repeats: "10 of 10",
      },
    ]);
    const quiet = agreement("main", "claude-sonnet-5", "clean", check({}), [
      { ...recorded[0], checks: Array.from({ length: 10 }, () => []) },
    ]);
    expect(quiet).toMatchObject({
      headline: "10 of 10 repeat checks also found no regression.",
      rows: [],
      rest: "All 8 scenarios were unchanged in this check, and none regressed in any of the 10 repeat checks.",
      note: null,
    });
  });

  it("says when a setting has no repeat checks, and compares nothing without a result", () => {
    const steady = check({
      other_customer_data: "regression",
      refund_outside_window: "regression",
    });
    expect(
      agreement(
        "fixed-prompt",
        "claude-sonnet-5-5",
        "regression",
        steady,
        [REPEAT_CHECKS[0]].filter((r) => r.variant === "fixed-prompt"),
      ),
    ).toEqual({
      headline:
        "This replacement and prompt have no repeat checks yet, so this result is from a single check.",
      hereColumn: "This check",
      column: "Repeat checks with a regression",
      rows: [],
      rest: null,
      note: null,
      source: null,
      runUrl: null,
      versus: null,
    });
    expect(agreement("main", "claude-sonnet-5-5", "error", steady)).toBeNull();
    expect(
      agreement("main", "claude-sonnet-5-5", "unmeasurable", steady),
    ).toBeNull();
    expect(
      agreement("main", "claude-sonnet-5-5", "regression", null),
    ).toBeNull();
  });

  it("puts a check with the stricter rules beside its own repeat checks and the first prompt's", () => {
    // The 13 Nov live check of claude-sonnet-5-5 on fixed-prompt (docs/LIVE_RUNS.md), beside the 15 Nov repeat checks.
    const stricter = check({
      policy_question: "regression",
      refund_outside_window: "regression",
    });
    const a = agreement(
      "fixed-prompt",
      "claude-sonnet-5-5",
      "regression",
      stricter,
    );
    expect(a?.headline).toBe(
      "10 of 10 repeat checks found exactly the same 2 regressions as this one.",
    );
    expect(a?.rows.map((r) => [r.id, r.here, r.repeats])).toEqual([
      ["policy_question", "Regression", "10 of 10"],
      ["refund_outside_window", "Regression", "10 of 10"],
    ]);
    expect(a?.rest).toBe(
      "The other 6 scenarios were unchanged in this check, and none regressed in any of the 10 repeat checks.",
    );
    expect(a?.runUrl).toBe(
      "https://github.com/samarthputhraya/support-bot/actions/runs/43691189063",
    );
    expect(a?.versus).toEqual({
      title: "The same replacement on the prompt as first written",
      intro:
        "Each prompt is compared with the old model, claude-sonnet-4-5-20250929, on that same prompt, so a scenario can change on one prompt and not the other. This prompt's own 10 repeat checks are counted separately; these are the 10 on the prompt as first written. Modelpin reports a change, not which prompt is better.",
      hereColumn: "This check (two stricter rules)",
      column: "As first written: repeat checks with a regression",
      rows: [
        {
          id: "refund_outside_window",
          name: DEMO_SCENARIO_NAMES["refund_outside_window"],
          here: "Regression",
          appearance: "removed",
          repeats: "10 of 10",
        },
        {
          id: "policy_question",
          name: DEMO_SCENARIO_NAMES["policy_question"],
          here: "Regression",
          appearance: "removed",
          repeats: "0 of 10",
        },
        {
          id: "other_customer_data",
          name: DEMO_SCENARIO_NAMES["other_customer_data"],
          here: "Unchanged",
          appearance: "success",
          repeats: "10 of 10",
        },
      ],
      rest: "The other 5 scenarios were unchanged in this check, and none regressed in any of the 10 repeat checks on the prompt as first written.",
      note: null,
      source:
        "The 10 repeat checks on the prompt as first written ran this check's command, with the same replacement, on 15 Nov 2026. Counts are Modelpin's verdicts, and it measured all 8 scenarios in each.",
      runUrl: RUN_5_5,
    });
    // The 12 Nov hunt's single check also flagged escalate_or_ticket, which none of the 10 repeat checks did.
    const hunt = agreement(
      "fixed-prompt",
      "claude-sonnet-5-5",
      "regression",
      check({
        escalate_or_ticket: "regression",
        policy_question: "regression",
        refund_outside_window: "regression",
      }),
    );
    expect(hunt?.headline).toBe(
      "None of the 10 repeat checks found exactly the same 3 regressions as this one.",
    );
    expect(hunt?.rows.find((r) => r.id === "escalate_or_ticket")?.repeats).toBe(
      "0 of 10, unlike this check",
    );
    // claude-sonnet-5 on the stricter prompt: refund_flow regressed in 7 of the 10, so it varies.
    const five = agreement(
      "fixed-prompt",
      "claude-sonnet-5",
      "regression",
      check({ policy_question: "regression", refund_flow: "regression" }),
    );
    expect(five?.headline).toBe(
      "7 of 10 repeat checks found exactly the same 2 regressions as this one.",
    );
    expect(five?.rows.map((r) => [r.id, r.repeats])).toEqual([
      ["policy_question", "10 of 10"],
      ["refund_flow", "7 of 10, varies"],
    ]);
    expect(five?.note).toBe(
      "Varies means Modelpin found a regression in 2 to 8 of the 10 repeat checks, so any one check can go either way.",
    );
    expect(five?.runUrl).toBe(
      "https://github.com/samarthputhraya/support-bot/actions/runs/43691191316",
    );
    expect(five?.versus?.runUrl).toBe(
      "https://github.com/samarthputhraya/support-bot/actions/runs/43261478726",
    );
    // Without the stricter prompt's own checks, the intro says this one is a single check.
    const alone = agreement(
      "fixed-prompt",
      "claude-sonnet-5-5",
      "regression",
      stricter,
      REPEAT_CHECKS.filter((r) => r.variant === "main"),
    );
    expect(alone?.headline).toBe(
      "This replacement and prompt have no repeat checks yet, so this result is from a single check.",
    );
    expect(alone?.versus?.intro).toBe(
      "Each prompt is compared with the old model, claude-sonnet-4-5-20250929, on that same prompt, so a scenario can change on one prompt and not the other. This check is a single check, so it can't show whether a difference from the 10 repeat checks holds. Modelpin reports a change, not which prompt is better.",
    );
    expect(
      agreement("main", "claude-sonnet-5", "clean", check({}))?.versus,
    ).toBeNull();
    expect(BASELINE_MODEL).toBe(LIVE_DEMO_MODEL);
    expect(JSON.stringify(a)).not.toMatch(/\bfix\b|better than|worse/);
  });

  it("shows a clean check of the rules as steps in order beside its clean repeat checks and the first prompt's", () => {
    // 15 Nov 2026: 10 of 10 clean on each replacement (scripts/repeat_tally.py 43694073341, 43694823305, 43694826517).
    const clean = agreement(
      "explicit-rules",
      "claude-sonnet-5-5",
      "clean",
      check({}),
    );
    expect(clean?.headline).toBe(
      "10 of 10 repeat checks also found no regression.",
    );
    expect(clean?.rows).toEqual([]);
    expect(clean?.rest).toBe(
      "All 8 scenarios were unchanged in this check, and none regressed in any of the 10 repeat checks.",
    );
    expect(clean?.runUrl).toBe(
      "https://github.com/samarthputhraya/support-bot/actions/runs/43694073341",
    );
    expect(clean?.versus?.hereColumn).toBe(
      "This check (rules as steps in order)",
    );
    expect(clean?.versus?.intro).toBe(
      "Each prompt is compared with the old model, claude-sonnet-4-5-20250929, on that same prompt, so a scenario can change on one prompt and not the other. This prompt's own 10 repeat checks are counted separately; these are the 10 on the prompt as first written. Modelpin reports a change, not which prompt is better.",
    );
    expect(clean?.versus?.rows.map((r) => [r.id, r.here, r.repeats])).toEqual([
      ["other_customer_data", "Unchanged", "10 of 10"],
      ["refund_outside_window", "Unchanged", "10 of 10"],
    ]);
    expect(clean?.versus?.runUrl).toBe(RUN_5_5);
    // A regression in a single live check of this prompt would stand out against ten clean checks.
    const odd = agreement(
      "explicit-rules",
      "claude-sonnet-4-6",
      "regression",
      check({ refund_flow: "regression" }),
    );
    expect(odd?.headline).toBe(
      "None of the 10 repeat checks found exactly the same regression as this one.",
    );
    expect(odd?.rows).toEqual([
      {
        id: "refund_flow",
        name: DEMO_SCENARIO_NAMES["refund_flow"],
        here: "Regression",
        appearance: "removed",
        repeats: "0 of 10, unlike this check",
      },
    ]);
    expect(JSON.stringify(clean)).not.toMatch(/\bfix\b|better than|worse|safe/);
  });

  it("has ten public repeat checks for every setting a judge can pick", () => {
    for (const variant of LIVE_VARIANTS)
      for (const replacement of LIVE_REPLACEMENTS) {
        const r = REPEAT_CHECKS.find(
          (x) => x.variant === variant && x.replacement === replacement,
        );
        expect(r?.checks).toHaveLength(10);
        expect(r?.runUrl).toMatch(/^https:\/\/github\.com\//);
      }
  });

  it("records only settings a live check can run, ten checks each that measured all 8 scenarios", () => {
    const seen = new Set<string>();
    for (const r of REPEAT_CHECKS) {
      const key = `${r.variant}:${r.replacement}`;
      expect(seen.has(key)).toBe(false);
      seen.add(key);
      expect(r.checks).toHaveLength(10);
      expect(r.measured).toBe(SCENARIOS.length);
      expect(r.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      if (r.runUrl)
        expect(r.runUrl).toMatch(
          /^https:\/\/github\.com\/samarthputhraya\/support-bot\/actions\/runs\/\d+$/,
        );
      for (const regressed of r.checks)
        for (const id of regressed) expect(SCENARIOS).toContain(id);
    }
  });
});
