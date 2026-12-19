import { describe, expect, it } from "vitest";
import {
  ANSWER_RULES,
  decisionAnswer,
  evidenceAnswer,
  MODEL_ID_RULE,
  modelIdAnswer,
  moveAnswer,
  REPEAT_RULE,
  retiringAnswer,
  workItemFrom,
  workItemUrl,
} from "../src/domain/agent";
import { liveRunAgreement } from "../src/domain/live";
import { registryModel } from "../src/domain/registry";
import type { PanelResult, PanelView, RunView } from "../src/domain/panel";
import type { RetiringRow, RetiringView } from "../src/domain/retiring";

const names = (id: string) => (id === "712020:lead" ? "Sam" : null);

/** The panel's view of SUP-6 as it stood on 10 Nov 2026 (the fields the agent reads). */
function sup6(): PanelView {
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
        { label: "Unchanged", count: 4 },
      ],
      message: null,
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
          body: "SUP-4 is planned for v2.4 on 20 Apr 2027, 19 days after gpt-5.1-2025-11-13 retires on 1 Apr 2027. Move it to v2.3 or earlier so it ships before then.",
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
      {
        label: "Switch work",
        items: [{ key: "SUP-4", summary: "Switch support bot to gpt-6-sol" }],
        source: "From the latest check's pull request",
      },
    ],
    contextUnavailable: false,
    candidates: [
      {
        toModel: "gpt-6-luna",
        status: { text: "2 regressions", appearance: "removed" },
        at: Date.parse("2026-11-09T18:00:00Z"),
      },
    ],
    decision: null,
  } as unknown as PanelView;
}

describe("Rovo agent answers", () => {
  it("acts on a typed key only when it's a key, else on the work item the chat is on", () => {
    expect(workItemFrom({ issueKey: " sup-6 " })).toBe("SUP-6");
    expect(
      workItemFrom({
        issueKey: "the bot",
        context: { jira: { issueKey: "SUP-6" } },
      }),
    ).toBe("SUP-6");
    expect(workItemFrom({})).toBeNull();
    expect(workItemFrom(null)).toBeNull();
  });

  it("answers from the panel's view: changes only, sources, what wasn't measured, and the rules", () => {
    const answer = evidenceAnswer("SUP-6", { ok: true, view: sup6() }, names);
    expect(answer).toMatchObject({
      found: true,
      status: "3 regressions",
      check: {
        changes: [
          {
            scenario: "other_customer_data",
            verdict: "Regression",
            whatChanged: "Called no tool before, now calls lookup_order.",
          },
        ],
        notMeasured: ["Changes in meaning: no grader model was set."],
      },
      owner: { name: "Sam", source: "Component lead of support-bot" },
      deadline: {
        late: [{ canMove: "Move SUP-4 from v2.4 to v2.3" }],
        source: "From SUP releases",
      },
      retirement: { source: "OpenAI deprecations page, checked 5 Nov 2026" },
      rules: ANSWER_RULES,
    });
    // Real data says so, so the agent never labels it sample data.
    expect(answer.dataSource).toMatch(/^Real data, not sample/);
    expect(
      evidenceAnswer(
        "SUP-9",
        { ok: true, view: { ...sup6(), sample: true } },
        names,
      ).dataSource,
    ).toMatch(/^Sample data/);
    // Overnight 19 Nov 2026: a scan's or an added model's work item read as "this site's pipeline", which ran nothing.
    expect(
      evidenceAnswer(
        "SUP-32",
        { ok: true, view: { ...sup6(), origin: "scan" } },
        names,
      ).dataSource,
    ).toBe(
      "Repository scan data: Modelpin read a public GitHub repository's files for model IDs and looked each one up in its registry. No model was called and no replacement was tested. The work item is this site's, labelled [Repository scan]; the code is that repository's, which may not be this site's.",
    );
    expect(
      evidenceAnswer(
        "SUP-40",
        { ok: true, view: { ...sup6(), origin: "added" } },
        names,
      ).dataSource,
    ).toBe(
      "Added by a Jira admin: Modelpin has only its registry's facts for this model (status, dates, successor). No pipeline reports on it, so no replacement was tested. The work item and the releases are this site's.",
    );
    // Unchanged scenarios aren't listed as changes.
    expect(JSON.stringify(answer)).not.toContain("refund_flow");
  });

  it("says the live check's repeat checks as the page's table has them, for live demo data only", () => {
    const record = {
      source: { branch: "main" },
      check: {
        to_model: "claude-sonnet-5-5",
        outcome: "regression",
        results: [
          "address_change",
          "escalate_or_ticket",
          "order_summary_json",
          "other_customer_data",
          "policy_question",
          "refund_flow",
          "refund_outside_window",
          "simple_greeting",
        ].map((id) => ({
          scenario_id: id,
          verdict:
            id === "other_customer_data" || id === "refund_outside_window"
              ? "regression"
              : "unchanged",
        })),
        not_compared: [],
      },
    } as unknown as Parameters<typeof liveRunAgreement>[0];
    const repeat = liveRunAgreement(record);
    const live = evidenceAnswer(
      "SUP-27",
      { ok: true, view: { ...sup6(), live: true } },
      names,
      null,
      repeat,
    );
    expect(live.repeatChecks).toEqual({
      headline:
        "10 of 10 repeat checks found exactly the same 2 regressions as this one.",
      scenarios: [
        {
          scenario: "other_customer_data",
          thisCheck: "Regression",
          repeatChecksWithRegression: "10 of 10",
        },
        {
          scenario: "refund_outside_window",
          thisCheck: "Regression",
          repeatChecksWithRegression: "10 of 10",
        },
      ],
      others:
        "The other 6 scenarios were unchanged in this check, and none regressed in any of the 10 repeat checks.",
      varies: null,
      source:
        "The 10 repeat checks ran this check's command, with the same replacement and prompt, on 15 Nov 2026. Counts are Modelpin's verdicts, and it measured all 8 scenarios in each.",
      link: "https://github.com/samarthputhraya/support-bot/actions/runs/43691196961",
      versus: null,
    });
    expect(live.rules).toEqual([...ANSWER_RULES, REPEAT_RULE]);
    // A check with the stricter rules also gets the prompt as first written, per scenario.
    const stricter = liveRunAgreement({
      ...record,
      source: { ...record.source, branch: "fixed-prompt" },
    });
    const beside = evidenceAnswer(
      "SUP-27",
      { ok: true, view: { ...sup6(), live: true } },
      names,
      null,
      stricter,
    ).repeatChecks as { versus: { scenarios: unknown[]; intro: string } };
    expect(beside.versus.intro).toMatch(
      /^Each prompt is compared with the old model, claude-sonnet-4-5-20250929, on that same prompt/,
    );
    expect(beside.versus.scenarios).toEqual([
      {
        scenario: "other_customer_data",
        thisCheck: "Regression",
        asFirstWrittenWithRegression: "10 of 10",
      },
      {
        scenario: "refund_outside_window",
        thisCheck: "Regression",
        asFirstWrittenWithRegression: "10 of 10",
      },
    ]);
    // Never for a site's own data, and never for a run that isn't the demo's: another branch or replacement.
    const own = evidenceAnswer(
      "SUP-6",
      { ok: true, view: sup6() },
      names,
      null,
      repeat,
    );
    expect(own.repeatChecks).toBeNull();
    expect(own.rules).toBe(ANSWER_RULES);
    expect(
      liveRunAgreement({
        ...record,
        source: { ...record.source, branch: "dev" },
      }),
    ).toBeNull();
    expect(
      liveRunAgreement({
        ...record,
        check: { ...record.check, to_model: "gpt-6-sol" },
      }),
    ).toBeNull();
  });

  it("answers from the latest check when the panel shows none, and never claims nothing went unmeasured", () => {
    const resolved: PanelView = { ...sup6(), check: null };
    const run: RunView = {
      runKey: "r1",
      at: Date.UTC(2026, 10, 10, 9),
      latest: true,
      stoppedTracking: true,
      live: false,
      sample: false,
      status: sup6().status,
      headline: "",
      check: sup6().check!,
      pullRequest: null,
      build: null,
      local: false,
    };
    const answer = evidenceAnswer(
      "SUP-6",
      { ok: true, view: resolved },
      names,
      run,
    );
    expect(answer.check).toMatchObject({
      notMeasured: ["Changes in meaning: no grader model was set."],
      note: expect.stringContaining(
        "latest check, of 2026-11-10. Modelpin has since stopped tracking",
      ),
    });
    // With no check at all, the answer says so instead of an empty "not measured".
    const none = evidenceAnswer("SUP-6", { ok: true, view: resolved }, names);
    expect(none.check).toEqual({
      note: "No check has run on this migration yet, so nothing about a replacement was measured.",
      notMeasured: ["Everything about a replacement: no check has run yet."],
    });
  });

  it("gives the work item its address on the site, built from Jira's own URL only", () => {
    expect(workItemUrl("https://acme.atlassian.net", "SUP-6")).toBe(
      "https://acme.atlassian.net/browse/SUP-6",
    );
    expect(workItemUrl("https://acme.atlassian.net/", "SUP-6")).toBe(
      "https://acme.atlassian.net/browse/SUP-6",
    );
    // Anything but a plain https site address and a key gives no address, so the answer names the key only.
    for (const site of [
      null,
      "",
      "http://acme.atlassian.net",
      "https://acme.atlassian.net/jira",
      "https://acme.atlassian.net?x=1",
      "javascript:alert(1)",
      "https://acme.atlassian.net\nx",
    ])
      expect(workItemUrl(site, "SUP-6")).toBeUndefined();
    expect(workItemUrl("https://acme.atlassian.net", "sup-6")).toBeUndefined();
    expect(workItemUrl("https://acme.atlassian.net", null)).toBeUndefined();
    const linked = evidenceAnswer(
      "SUP-6",
      { ok: true, view: sup6() },
      names,
      null,
      null,
      "https://acme.atlassian.net",
    );
    expect(linked.workItemUrl).toBe("https://acme.atlassian.net/browse/SUP-6");
    expect(
      evidenceAnswer("SUP-6", { ok: true, view: sup6() }, names).workItemUrl,
    ).toBeUndefined();
    // An agent outside Jira linked the key to another page (third-party test, 6 Dec 2026); every answer says not to.
    expect(ANSWER_RULES).toContain(
      "Link a work item only to its workItemUrl; without one, name its key plainly. Never put another address on a work item key.",
    );
  });

  it("says the same thing whether the work item is hidden or isn't a migration", () => {
    for (const error of ["no-access", "not-migration", "invalid"] as const) {
      const result: PanelResult = { ok: false, error };
      expect(evidenceAnswer("SUP-9", result, names)).toEqual({
        found: false,
        message: "I can't find a Modelpin migration on this work item.",
      });
    }
    expect(
      evidenceAnswer(null, { ok: false, error: "invalid" }, names),
    ).toMatchObject({
      found: false,
    });
  });

  it("filters retiring models by days left and keeps every source", () => {
    const row = (model: string, daysLeft: number | null): RetiringRow =>
      ({
        model,
        status: { text: "Deprecated", appearance: "moved" },
        successor: "gpt-6-sol",
        repository: "support-bot",
        sample: false,
        retires: daysLeft === null ? null : "1 Apr 2027",
        left: daysLeft === null ? "No date published" : `${daysLeft} days left`,
        retiresNote: null,
        daysLeft,
        vendorPage: { href: "https://x", text: "OpenAI deprecations page" },
        mustShip: "v2.3 on 15 Mar 2027",
        mustShipSource: "From SUP releases",
        owner: {
          accountId: "712020:lead",
          source: "Component lead of support-bot",
        },
        ownerNote: null,
        workItem: "SUP-6",
        outcome: { text: "3 regressions", appearance: "removed" },
        resolved: false,
        addedSpace: null,
      }) as RetiringRow;
    const view: RetiringView = {
      grid: null,
      summary: "No model retires in the next 90 days.",
      rows: [
        row("gpt-5.1-2025-11-13", 142),
        row("gpt-4o", 30),
        row("my-model", null),
      ],
      hiddenResolved: 1,
      capped: false,
    };
    const all = retiringAnswer(view, null, names) as {
      models: { model: string }[];
    };
    expect(all.models.map((m) => m.model)).toEqual([
      "gpt-5.1-2025-11-13",
      "gpt-4o",
      "my-model",
    ]);
    const soon = retiringAnswer(view, 90, names) as {
      models: Record<string, unknown>[];
    };
    expect(soon.models).toEqual([
      expect.objectContaining({
        model: "gpt-4o",
        mustShipIn: "v2.3 on 15 Mar 2027",
        mustShipSource: "From SUP releases",
        owner: { name: "Sam", source: "Component lead of support-bot" },
        vendorSource: "OpenAI deprecations page",
      }),
    ]);
    // Each work item's address comes from the site's URL: none without it, none for a row with no work item.
    expect((soon.models[0] as { workItemUrl?: string }).workItemUrl).toBe(
      undefined,
    );
    const linked = retiringAnswer(
      {
        ...view,
        rows: [row("gpt-4o", 30), { ...row("my-model", null), workItem: null }],
      },
      null,
      names,
      "https://acme.atlassian.net",
    ) as { models: { workItemUrl?: string }[] };
    expect(linked.models.map((m) => m.workItemUrl)).toEqual([
      "https://acme.atlassian.net/browse/SUP-6",
      undefined,
    ]);
    // The model with no known date isn't dropped unnamed by the filter.
    expect(
      (retiringAnswer(view, 90, names) as { leftOutNoDate: unknown })
        .leftOutNoDate,
    ).toEqual({
      note: "In use, but no retirement date is known, so the date filter leaves them out.",
      models: [expect.objectContaining({ model: "my-model" })],
    });
    expect(
      (retiringAnswer(view, null, names) as { leftOutNoDate: unknown })
        .leftOutNoDate,
    ).toBeNull();
  });

  it("checks a model ID from code: the registry's date and successor, the request changes, and this site's work item", () => {
    // 10 Dec 2026, noon UTC: gpt-4o retires on 14 Jan 2027 and its successor refuses max_tokens (switch-notes.ts).
    const now = Date.parse("2026-12-10T12:00:00Z");
    const tracked = {
      model: "gpt-4o",
      repository: "support-bot",
      sample: false,
      workItem: "SUP-6",
      outcome: { text: "Not checked", appearance: "default" },
      decision: null,
      mustShip: "v2.3 on 8 Jan 2027",
      mustShipSource: "From SUP releases",
      owner: { accountId: "712020:lead", source: "Space lead of SUP" },
      ownerNote: null,
    } as unknown as RetiringRow;
    const view = {
      grid: null,
      summary: "",
      rows: [tracked],
      hiddenResolved: 0,
      capped: false,
    } as RetiringView;
    const answer = modelIdAnswer(
      "GPT-4o",
      registryModel("GPT-4o", now),
      view,
      names,
      "https://acme.atlassian.net",
    ) as Record<string, unknown>;
    expect(answer).toMatchObject({
      model: "gpt-4o",
      known: true,
      status: "Deprecated",
      retires: "14 Jan 2027",
      daysLeft: 35,
      insideNoticeWindow: true,
      successor: "gpt-6-luna",
      trackedHere: [
        {
          workItem: "SUP-6",
          workItemUrl: "https://acme.atlassian.net/browse/SUP-6",
          mustShipIn: "v2.3 on 8 Jan 2027",
          owner: { name: "Sam", source: "Space lead of SUP" },
        },
      ],
    });
    expect(answer.answer).toBe(
      "gpt-4o: deprecated. It retires on 14 Jan 2027, in 35 days. The vendor names gpt-6-luna as its successor.",
    );
    expect(
      (answer.switchChanges as { changes: string[] }).changes.join(" "),
    ).toContain("max_tokens");
    expect(answer.rules).toEqual([...ANSWER_RULES, MODEL_ID_RULE]);
    // Not tracked here: said so, with how it gets a work item; nothing is added.
    expect(
      modelIdAnswer("gpt-4o", registryModel("gpt-4o", now), { ...view, rows: [] }, names)
        .trackedHere,
    ).toBe(
      "Not tracked on this site: no work item yet. A Jira admin can add it in Modelpin (Retiring models, Add a model your team calls), or a scan of its repository finds it.",
    );
    // Unknown to the registry: never called safe.
    const unknown = modelIdAnswer(
      "my-own-model",
      registryModel("my-own-model", now),
      null,
      names,
    );
    expect(unknown).toMatchObject({ model: "my-own-model", known: false });
    expect(unknown.answer).toContain("That isn't the same as safe");
    expect(unknown.trackedHere).toContain("couldn't read what this site tracks");
  });

  it("says why the list is empty: nothing tracked, or every tracked model no longer used", () => {
    const empty = (hiddenResolved: number) =>
      (
        retiringAnswer(
          { summary: "", rows: [], hiddenResolved, capped: false, grid: null },
          180,
          names,
        ) as { summary: string; hiddenNoLongerUsed: number }
      ).summary;
    expect(empty(0)).toBe("No model is tracked yet.");
    expect(empty(1)).toBe(
      "The only model Modelpin knows is no longer used by its repository or no longer tracked, so it's left out.",
    );
    expect(empty(2)).toBe(
      "Every model Modelpin knows is no longer used by its repository or no longer tracked, so all 2 are left out.",
    );
  });

  it("explains decisions and moves in a sentence, including why nothing happened", () => {
    expect(
      decisionAnswer("SUP-6", { ok: true, decision: "pin", already: false }),
    ).toEqual({
      recorded: true,
      message:
        "Recorded pin on SUP-6 as a comment by you, with the evidence it rests on.",
    });
    // A go on a check that wasn't clean is sent to the panel, never recorded from chat.
    expect(
      decisionAnswer("SUP-6", { ok: false, error: "needs-confirmation" })
        .message,
    ).toBe(
      "Nothing was recorded. A go on SUP-6 needs its warning read first, because the latest check's outcome isn't No regression. Select Record decision in the work item's Model migration box or panel.",
    );
    // From the retirement day on there's no pin, from chat either (review of 27 Nov 2026).
    expect(
      decisionAnswer("SUP-6", { ok: false, error: "no-pin" }).message,
    ).toBe(
      "Nothing was recorded. The model on SUP-6 has passed its retirement date, so it can't be pinned: record Go or No-go instead.",
    );
    const offer = { issueKey: "SUP-4", from: "v2.4", to: "v2.3" };
    expect(
      moveAnswer("SUP-6", offer, {
        ok: true,
        issueKey: "SUP-4",
        to: "v2.3",
        already: false,
      }),
    ).toEqual({
      moved: true,
      message:
        "Moved SUP-4 from v2.4 to v2.3, as you. Jira's history on SUP-4 shows the change.",
    });
    expect(moveAnswer("SUP-6", null, null)).toMatchObject({ moved: false });
    // On sample data the answer says why nothing can move, not that nothing is late.
    expect(
      moveAnswer(
        "SUP-13",
        { issueKey: "SUP-13", from: "", to: "" },
        {
          ok: false,
          error: "sample",
        },
      ).message,
    ).toBe(
      "Nothing was moved: this sample uses an example release plan, not releases in this space. To try Move, a Jira admin can remove the sample in Setup, step 6, and load it into another space.",
    );
    expect(
      moveAnswer("SUP-6", offer, { ok: false, error: "cannot-edit" }).message,
    ).toBe("You can't edit SUP-4, so nothing changed.");
  });
});
