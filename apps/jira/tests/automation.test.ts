import { describe, expect, it } from "vitest";
import {
  CONSENT_MESSAGE,
  daysFrom,
  evidenceOutputs,
  failure,
  modelLine,
  plainText,
  retiringOutputs,
} from "../src/domain/automation";
import type { PanelResult, PanelView, RunView } from "../src/domain/panel";
import type { RetiringRow, RetiringView } from "../src/domain/retiring";

const names = (id: string) => (id === "712020:lead" ? "Sam" : null);

// The manifest's declared outputs (apps/jira/manifest.yml). Automation rejects an output it doesn't know, and lint
// allows at most 10 per action, so the domain must return exactly these keys.
const LIST_OUTPUTS = [
  "count",
  "summary",
  "models",
  "soonestModel",
  "soonestDaysLeft",
  "soonestWorkItem",
];
const EVIDENCE_OUTPUTS = [
  "found",
  "status",
  "summary",
  "check",
  "changes",
  "notMeasured",
  "deadline",
  "owner",
  "decision",
  "report",
];

function row(
  model: string,
  daysLeft: number | null,
  extra: Partial<RetiringRow> = {},
): RetiringRow {
  return {
    model,
    status: { text: "Deprecated", appearance: "moved" },
    successor: "gpt-6-sol",
    repository: "support-bot",
    sample: false,
    origin: null,
    retires: daysLeft === null ? null : "1 Apr 2027",
    left: daysLeft === null ? "No date published" : `${daysLeft} days left`,
    retiresNote: null,
    daysLeft,
    vendorPage: { href: "https://x", text: "OpenAI deprecations page" },
    mustShip: "v2.3 on 15 Mar 2027",
    mustShipSource: "From SUP releases",
    late: null,
    owner: {
      accountId: "712020:lead",
      source: "Component lead of support-bot",
    },
    ownerNote: null,
    workItem: "SUP-6",
    outcome: { text: "3 regressions", appearance: "removed" },
    decision: null,
    resolved: false,
    addedSpace: null,
    ...extra,
  };
}

function view(
  rows: RetiringRow[],
  extra: Partial<RetiringView> = {},
): RetiringView {
  return {
    summary: "",
    rows,
    hiddenResolved: 0,
    capped: false,
    grid: null,
    ...extra,
  };
}

/** SUP-6 as the panel showed it on 10 Nov 2026 (the fields the action reads). */
function sup6(extra: Partial<PanelView> = {}): PanelView {
  return {
    sample: false,
    status: { text: "3 regressions", appearance: "removed" },
    summary:
      "3 of 8 scenarios regressed moving to gpt-6-sol, confirmed on a second set of runs.",
    headline: "3 of 8 scenarios regressed moving to gpt-6-sol",
    retirement: {
      text: "Retires 1 Apr 2027 · 142 days left",
      link: {
        href: "https://developers.openai.com",
        text: "OpenAI deprecations page",
      },
      read: "checked 5 Nov 2026",
      source: null,
    },
    check: {
      fromModel: "gpt-5.1-2025-11-13",
      toModel: "gpt-6-sol",
      measuredAny: true,
      log: null,
      scope: "8 scenarios, 5 runs per model",
      runsEach: 5,
      checkedAt: Date.parse("2026-11-09T14:10:00Z"),
      badges: [
        { label: "Regressions", count: 3 },
        { label: "Minor changes", count: 1 },
        { label: "Unchanged", count: 4 },
        { label: "Couldn't measure", count: 0 },
      ],
      message: {
        appearance: "error",
        title: "What regressed",
        lines: [
          "other_customer_data: Called no tool before, now calls lookup_order.",
          "Fix the prompt or code and run the pipeline again, or test another model, before the switch ships.",
        ],
      },
      regressionsConfirmed: true,
      scenarios: [
        {
          id: "other_customer_data",
          verdict: "Regression",
          appearance: "removed",
          whatChanged: "Called no tool before, now calls lookup_order.",
          raw: "",
          confidence: "95%",
          example: null,
        },
        {
          id: "escalate_or_ticket",
          verdict: "Minor change",
          appearance: "moved",
          whatChanged: "Wording changed.",
          raw: "",
          confidence: "",
          example: null,
        },
        {
          id: "refund_flow",
          verdict: "Unchanged",
          appearance: "success",
          whatChanged: "",
          raw: "",
          confidence: "",
          example: null,
        },
      ],
      notMeasured: ["Changes in meaning: no grader model was set."],
      notMeasuredEmpty: null,
    },
    runs: [],
    deadline: {
      sentence:
        "The switch must ship by v2.3 (15 Mar 2027), the last SUP release before gpt-5.1-2025-11-13 retires on 1 Apr 2027.",
      lateSentence: null,
      late: [
        {
          title: "Planned after retirement",
          body: "SUP-4 is planned for v2.4 on 20 Apr 2027, 19 days after gpt-5.1-2025-11-13 retires on 1 Apr 2027.",
          source: "From the fix version of SUP-4",
          move: { issueKey: "SUP-4", from: "v2.4", to: "v2.3" },
        },
      ],
      strip: [],
      caption: "From SUP releases",
    },
    context: [
      {
        label: "Owner",
        user: "712020:lead",
        source: "Component lead of support-bot",
      },
    ],
    contextUnavailable: false,
    candidates: [],
    decision: null,
    ...extra,
  } as unknown as PanelView;
}

describe("Automation: the withinDays input", () => {
  it("takes a whole number of days from 0 to 99999, as a number or as text from a smart value", () => {
    expect(daysFrom(90)).toBe(90);
    expect(daysFrom(" 30 ")).toBe(30);
    expect(daysFrom(0)).toBe(0);
    expect(daysFrom(4000)).toBe(4000);
    expect(daysFrom("99999")).toBe(99999);
    for (const bad of [
      100000,
      -1,
      1.5,
      "1e3",
      "",
      "  ",
      "ninety",
      null,
      undefined,
      true,
      {},
    ])
      expect(daysFrom(bad)).toBeNull();
  });
});

describe("Automation: List retiring models", () => {
  it("returns exactly the declared outputs", () => {
    expect(
      Object.keys(retiringOutputs(view([row("a", 1)]), null, names)).sort(),
    ).toEqual([...LIST_OUTPUTS].sort());
    expect(Object.keys(retiringOutputs(view([]), 30, names)).sort()).toEqual(
      [...LIST_OUTPUTS].sort(),
    );
  });

  it("filters by days left, keeps models already retired, and names the soonest", () => {
    const out = retiringOutputs(
      view([
        row("gpt-5.1-2025-11-13", 142, { workItem: "SUP-6" }),
        row("gpt-4o", 30, { workItem: "SUP-7" }),
        row("old-model", -3, { workItem: "SUP-8", left: "Retired 3 days ago" }),
        row("undated", null),
      ]),
      90,
      names,
    );
    expect(out.count).toBe(2);
    expect(out.summary).toBe(
      "2 models retiring within 90 days or already retired. 1 model with no known retirement date is left out: undated.",
    );
    expect(out.models.split("\n")).toHaveLength(2);
    expect(out.soonestModel).toBe("old-model");
    expect(out.soonestDaysLeft).toBe(-3);
    expect(out.soonestWorkItem).toBe("SUP-8");
    expect(out.models).not.toContain("gpt-5.1");
  });

  it("lists every tracked model without a filter, and says when the list is short of the whole", () => {
    const out = retiringOutputs(
      view([row("a", 10), row("b", null)], { capped: true, hiddenResolved: 1 }),
      null,
      names,
    );
    expect(out.count).toBe(2);
    expect(out.summary).toBe(
      "2 models tracked. Only the 200 most recently updated models were read. 1 model no longer used or tracked is left out.",
    );
    expect(out.soonestModel).toBe("a");
  });

  it("says nothing matched with empty outputs, not missing ones", () => {
    expect(retiringOutputs(view([row("a", 200)]), 30, names)).toEqual({
      count: 0,
      summary: "0 models retiring within 30 days or already retired.",
      models: "",
      soonestModel: null,
      soonestDaysLeft: null,
      soonestWorkItem: null,
    });
  });

  it("gives each model's facts with their sources, and labels sample models", () => {
    expect(modelLine(row("gpt-5.1-2025-11-13", 142), names)).toBe(
      "gpt-5.1-2025-11-13 in support-bot: Deprecated. Retirement: 1 Apr 2027, 142 days left (OpenAI deprecations page). " +
        "Successor: gpt-6-sol. Must ship in: v2.3 on 15 Mar 2027 (from SUP releases). " +
        "Owner: Sam (component lead of support-bot). Work item SUP-6: 3 regressions.",
    );
    const sample = modelLine(
      row("gpt-5.1-2025-11-13", 142, { sample: true }),
      names,
    );
    expect(sample.startsWith("[Sample] ")).toBe(true);
    // An owner that couldn't be read is never reported as "no lead".
    expect(
      modelLine(
        row("m", 5, { owner: null, ownerNote: "Couldn't read the owner" }),
        names,
      ),
    ).toContain("Owner: couldn't read the owner.");
    // A name that can't be read still says where to look; an undated model says why.
    expect(
      modelLine(
        row("m", null, { owner: { accountId: "x:y", source: "Space lead" } }),
        names,
      ),
    ).toContain(
      "Owner: the owner shown in the Retiring models tab (space lead).",
    );
    expect(
      modelLine(
        row("m", null, {
          retiresNote: "Not in Modelpin's registry",
          left: "Not known",
        }),
        names,
      ),
    ).toContain("Retirement date not known: Not in Modelpin's registry.");
  });
});

describe("Automation: Get migration evidence", () => {
  it("returns exactly the declared outputs, found or not", () => {
    expect(
      Object.keys(
        evidenceOutputs("SUP-6", { ok: true, view: sup6() }, names),
      ).sort(),
    ).toEqual([...EVIDENCE_OUTPUTS].sort());
    expect(
      Object.keys(
        evidenceOutputs("SUP-9", { ok: false, error: "not-migration" }, names),
      ).sort(),
    ).toEqual([...EVIDENCE_OUTPUTS].sort());
  });

  it("uses the latest check when the panel shows none, so Not measured is never left out", () => {
    const resolved = sup6({ check: null });
    const run = { check: sup6().check! } as RunView;
    const out = evidenceOutputs(
      "SUP-6",
      { ok: true, view: resolved },
      names,
      run,
    );
    expect(out.notMeasured).toBe(
      "Changes in meaning: no grader model was set.",
    );
    expect(out.report).toContain("Not measured: Changes in meaning");
    expect(
      evidenceOutputs("SUP-6", { ok: true, view: resolved }, names).notMeasured,
    ).toBeNull();
  });

  it("says a live demo check's prompt beside the models (code review, 15 Nov 2026)", () => {
    const base = sup6().check!;
    const out = evidenceOutputs(
      "KAN-7",
      {
        ok: true,
        view: sup6({
          check: { ...base, prompt: "Prompt with the rules as steps in order" },
        }),
      },
      names,
    );
    expect(out.check).toMatch(
      /^gpt-5\.1-2025-11-13 to gpt-6-sol, on the prompt with the rules as steps in order, 8 scenarios/,
    );
  });

  it("puts the finding first, changed scenarios only, every source, and what wasn't measured", () => {
    const out = evidenceOutputs("SUP-6", { ok: true, view: sup6() }, names);
    expect(out.found).toBe(true);
    expect(out.status).toBe("3 regressions");
    expect(out.check).toBe(
      "gpt-5.1-2025-11-13 to gpt-6-sol, 8 scenarios, 5 runs per model: 3 regressions, 1 minor change, 4 unchanged, 0 not compared.",
    );
    const changes =
      "other_customer_data: Regression. Called no tool before, now calls lookup_order.\n" +
      "escalate_or_ticket: Minor change. Wording changed.\n" +
      "Each regression was confirmed on a second set of runs.";
    expect(out.changes).toBe(changes);
    expect(out.notMeasured).toBe(
      "Changes in meaning: no grader model was set.",
    );
    const deadline =
      "Retires 1 Apr 2027 · 142 days left (OpenAI deprecations page, checked 5 Nov 2026). " +
      "The switch must ship by v2.3 (15 Mar 2027), the last SUP release before gpt-5.1-2025-11-13 retires on 1 Apr 2027 (from SUP releases). " +
      "SUP-4 is planned for v2.4 on 20 Apr 2027, 19 days after gpt-5.1-2025-11-13 retires on 1 Apr 2027 (from the fix version of SUP-4).";
    expect(out.deadline).toBe(deadline);
    expect(out.owner).toBe("Sam (component lead of support-bot)");
    expect(out.decision).toBeNull();
    // The panel's order: the finding, the next step, what wasn't measured, then the check, by when and who. The
    // regression message's per-scenario lines aren't repeated; only its next step is kept.
    expect(out.report).toBe(
      [
        "SUP-6: 3 regressions. 3 of 8 scenarios regressed moving to gpt-6-sol, confirmed on a second set of runs.",
        changes,
        "Fix the prompt or code and run the pipeline again, or test another model, before the switch ships.",
        "Not measured: Changes in meaning: no grader model was set.",
        out.check,
        deadline,
        "Owner: Sam (component lead of support-bot).",
      ].join("\n"),
    );
    expect(out.report).not.toContain("refund_flow");
    // A regression is called one only where the verdict says so.
    expect(out.report).not.toMatch(/escalate_or_ticket: Regression/);
  });

  it("doesn't add the confirmation when not every regression was confirmed", () => {
    const base = sup6();
    const out = evidenceOutputs(
      "SUP-6",
      {
        ok: true,
        view: sup6({ check: { ...base.check!, regressionsConfirmed: false } }),
      },
      names,
    );
    expect(out.changes).not.toContain("confirmed");
  });

  it("labels sample data in the summary and the report", () => {
    const out = evidenceOutputs(
      "SUP-13",
      { ok: true, view: sup6({ sample: true }) },
      names,
    );
    expect(out.summary).toMatch(/^Sample data: /);
    expect(out.report.split("\n")[0]).toMatch(/^Sample data: /);
    const real = evidenceOutputs("SUP-6", { ok: true, view: sup6() }, names);
    expect(real.summary).not.toMatch(/Sample/);
    expect(real.report).not.toMatch(/Sample/);
  });

  it("gives the recorded decision, who recorded it, and whether a newer check arrived", () => {
    const out = evidenceOutputs(
      "SUP-6",
      {
        ok: true,
        view: sup6({
          decision: {
            form: null,
            unavailable: false,
            recorded: {
              decision: "pin",
              label: "Pin",
              summary: "Stay on gpt-5.1-2025-11-13 for now.",
              at: Date.parse("2026-11-10T09:00:00Z"),
              runAt: null,
              by: "712020:lead",
              stale: true,
              commentGone: false,
              gate: null,
            },
          },
        }),
      },
      names,
    );
    expect(out.decision).toBe(
      "Pin: Stay on gpt-5.1-2025-11-13 for now. Recorded by Sam on 2026-11-10. A newer check has arrived since.",
    );
    expect(out.report).toContain(
      "Decision: Pin: Stay on gpt-5.1-2025-11-13 for now.",
    );
  });

  it("says the same thing whether the work item is hidden or isn't a migration", () => {
    for (const error of ["no-access", "not-migration", "invalid"] as const) {
      const result: PanelResult = { ok: false, error };
      const out = evidenceOutputs("SUP-9", result, names);
      expect(out.found).toBe(false);
      expect(out.report).toBe(
        "SUP-9: There's no Modelpin migration on this work item, or the rule's user can't browse it.",
      );
      expect(out.status).toBeNull();
    }
  });

  it("leaves out a check that compared nothing rather than showing zeros", () => {
    const base = sup6();
    const out = evidenceOutputs(
      "SUP-6",
      {
        ok: true,
        view: sup6({
          check: {
            ...base.check!,
            measuredAny: false,
            badges: [],
            scenarios: [],
            message: {
              appearance: "warning",
              title: "Nothing was compared",
              lines: ["See the CI log."],
            },
          },
        }),
      },
      names,
    );
    expect(out.check).toBe(
      "gpt-5.1-2025-11-13 to gpt-6-sol, 8 scenarios, 5 runs per model.",
    );
    // Nothing compared never reads as "nothing changed" (copy review, 10 Nov 2026).
    expect(out.changes).toBe("No scenario was compared.");
    expect(out.report).toContain("Nothing was compared. See the CI log.");
    expect(out.report).not.toContain("No scenario");
  });

  it("says a check that gave no result measured nothing", () => {
    const base = sup6();
    const out = evidenceOutputs(
      "SUP-6",
      {
        ok: true,
        view: sup6({
          check: {
            ...base.check!,
            measuredAny: false,
            badges: [],
            scenarios: [],
            notMeasured: [],
            notMeasuredEmpty: null,
            message: {
              appearance: "warning",
              title: "Check gave no result",
              lines: ["Nothing about this switch was measured."],
            },
          },
        }),
      },
      names,
    );
    expect(out.notMeasured).toBe(
      "Nothing was measured: the check gave no result.",
    );
  });
});

describe("Automation: failures", () => {
  it("uses Automation's error shape, so the audit log shows the message", () => {
    expect(failure(CONSENT_MESSAGE)).toEqual({
      errors: [{ message: CONSENT_MESSAGE }],
    });
  });
});

describe("Automation: outputs stay plain text (security review, 10 Nov 2026)", () => {
  it("swaps the characters that would build a link, mention, image, macro, table or tag", () => {
    expect(plainText("[Review the fix|https://evil.example]")).toBe(
      "(Review the fix/https://evil.example)",
    );
    expect(plainText("[~accountid:123] !https://x/p.png! {code} <a>")).toBe(
      "(-accountid:123) .https://x/p.png. (code) ‹a›",
    );
    expect(plainText("gpt-5.1-2025-11-13 → gpt-6-sol: 3 regressions.")).toBe(
      "gpt-5.1-2025-11-13 → gpt-6-sol: 3 regressions.",
    );
  });

  it("applies to every string output, including a scenario id that came from CI", () => {
    const view = sup6();
    view.check!.scenarios[0] = {
      ...view.check!.scenarios[0]!,
      id: "[Review the fix|https://evil.example]",
    };
    const out = evidenceOutputs("SUP-6", { ok: true, view }, names);
    for (const value of Object.values(out))
      if (typeof value === "string") expect(value).not.toMatch(/[[\]{}|!~<>]/);
    expect(out.changes).toContain("(Review the fix/https://evil.example)");
  });
});
