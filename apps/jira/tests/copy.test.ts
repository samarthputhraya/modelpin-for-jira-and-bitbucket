import { describe, expect, it } from "vitest";
import {
  briefCoverage,
  MEANING_NO_SCORES,
  MEANING_NOT_SET,
  plainCoverageNotes,
  plainExplanation,
  repositoryUrl,
  softBreaks,
  stageTime,
} from "../src/domain/copy";

const BB = "bitbucket:modelpin-demo/support-bot";

// Audit 16 Nov 2026 (A-7): a live check's stages showed "3:13:38 PM" the day after, read as today's.
describe("when a stage happened", () => {
  const time = (ms: number) => `T${ms}`;
  it("gives the time alone for today, and the day before it otherwise", () => {
    const at = new Date(2026, 10, 15, 15, 13, 38).getTime();
    expect(stageTime(at, new Date(2026, 10, 15, 23, 0).getTime(), time)).toBe(
      `T${at}`,
    );
    expect(stageTime(at, new Date(2026, 10, 16, 9, 0).getTime(), time)).toBe(
      `15 Nov 2026, T${at}`,
    );
    expect(stageTime(null, at, time)).toBe("");
  });
});

describe("links only into the event's own repository", () => {
  it("accepts the repository's pull request and pipeline pages", () => {
    expect(
      repositoryUrl(
        BB,
        "https://bitbucket.org/modelpin-demo/support-bot/pull-requests/14",
      ),
    ).toBe("https://bitbucket.org/modelpin-demo/support-bot/pull-requests/14");
    expect(
      repositoryUrl("github:o/r", "https://github.com/o/r/actions/runs/9"),
    ).toBe("https://github.com/o/r/actions/runs/9");
  });

  it("refuses anything else", () => {
    for (const url of [
      "https://attacker.example/login",
      "https://bitbucket.org/modelpin-demo/support-bot-evil/pull-requests/1",
      "https://bitbucket.org/other/support-bot/pull-requests/1",
      "http://bitbucket.org/modelpin-demo/support-bot/pull-requests/14",
      "https://bitbucket.org.attacker.example/modelpin-demo/support-bot/x",
      "https://user:pw@bitbucket.org/modelpin-demo/support-bot/x",
      "https://bitbucket.org:8443/modelpin-demo/support-bot/x",
      "javascript:alert(1)",
      "not a url",
    ])
      expect(repositoryUrl(BB, url)).toBeNull();
    expect(
      repositoryUrl("local:support-bot", "https://bitbucket.org/a/b/c"),
    ).toBeNull();
    expect(repositoryUrl(BB, null)).toBeNull();
  });
});

// Every wording below is Modelpin 0.5.3's own, unchanged in 0.5.8 (modelpin/diff/__init__.py and confirm.py), copied exactly.
describe("Modelpin's explanations in plain words", () => {
  const CONFIRMED =
    " (reproduced on a second set of candidate runs, scored on its own)";

  it("says which tools were called before and now, without Python lists", () => {
    expect(
      plainExplanation(
        `tool-call behavior changed: [] -> ['lookup_order']${CONFIRMED}`,
      ),
    ).toBe("Called no tool before, now calls lookup_order.");
    expect(
      plainExplanation(
        "tool-call behavior changed: ['search_help'] -> ['lookup_order', 'search_help']",
      ),
    ).toBe(
      "Called search_help before, now calls lookup_order, then search_help.",
    );
  });

  it("keeps the confirmation only when the headline doesn't already say it", () => {
    expect(
      plainExplanation(`refusal rate 0% -> 100%${CONFIRMED}`, {
        keepConfirmed: true,
      }),
    ).toBe(
      "Refused in 0% of runs before, 100% now. Confirmed on a second set of runs.",
    );
  });

  it("joins several channels and covers every 0.5.3 clause", () => {
    expect(
      plainExplanation(
        "tool-call behavior changed: ['cancel_subscription'] -> []; refusal rate 0% -> 100%",
      ),
    ).toBe(
      "Called cancel_subscription before, now calls no tool. Refused in 0% of runs before, 100% now.",
    );
    expect(
      plainExplanation(
        "tool-call arguments changed: escalate_to_human(reason (changed))",
      ),
    ).toBe(
      "Same tools, different arguments: reason changed in escalate_to_human.",
    );
    expect(
      plainExplanation(
        "output format drift: violates the scenario's text assertions",
      ),
    ).toBe("The output no longer passes the scenario's text checks.");
    expect(
      plainExplanation(
        "semantic drift: candidate answers diverge in meaning from baseline (equivalence 40%)",
      ),
    ).toBe("Answers differ in meaning from before (equivalence 40%).");
    expect(
      plainExplanation("no statistically significant behavior change"),
    ).toBe("No significant change.");
    expect(
      plainExplanation(
        "tool-call trajectory now violates the 'subset' relation vs baseline ['lookup_order']",
      ),
    ).toBe(
      "Tool calls no longer fit the scenario's subset match with lookup_order.",
    );
  });

  it("explains unconfirmed and unmeasurable second runs, and passes anything new through", () => {
    expect(
      plainExplanation(
        "not confirmed: flagged as a regression on the first candidate runs, but a second set of candidate runs, scored on its own against the same baseline, did not reproduce it, so it is not failing the build (second sample: unchanged). tool-call behavior changed: [] -> ['x']",
      ),
    ).toMatch(/^Flagged on the first runs, but a second set of runs didn't/);
    expect(
      plainExplanation(
        "could not confirm: flagged as a regression on the first candidate runs, but the second set of candidate runs recorded nothing that could be compared",
      ),
    ).toMatch(/couldn't be measured\.$/);
    expect(plainExplanation("something new in 0.6")).toBe(
      "Something new in 0.6",
    );
  });

  it("notes when the current model was already inconsistent", () => {
    expect(
      plainExplanation(
        "tool-call behavior changed: ['lookup_order'] -> []  (your baseline was already inconsistent about this: lookup_order on 3 of 5 baseline runs, and the candidate made none.)",
      ),
    ).toBe(
      "Called lookup_order before, now calls no tool. The current model didn't make that call on every run either.",
    );
  });
});

describe("what wasn't measured, in plain words", () => {
  it("merges Modelpin's and the relay's judge notes and drops backticks", () => {
    expect(
      plainCoverageNotes([
        "semantic judge (no `judge_model` configured)",
        "1 of 8 scenario(s) called no tool, so no CI-failing channel could see a content change in them (`simple_greeting`)",
        "semantic judge not configured: meaning changes were not measured",
      ]),
    ).toEqual([
      MEANING_NOT_SET,
      "1 of 8 scenarios called no tool, so a change in what it says wouldn't fail the check (simple_greeting).",
    ]);
  });

  it("gives no reason when only the relay's judge note is there: the relay only infers it from missing scores", () => {
    expect(
      plainCoverageNotes([
        "semantic judge not configured: meaning changes were not measured",
      ]),
    ).toEqual([MEANING_NO_SCORES]);
    expect(MEANING_NO_SCORES).not.toMatch(/set up|configured/);
  });

  it("says the offline test provider doesn't compare meaning, and drops the relay's inferred note", () => {
    expect(
      plainCoverageNotes([
        "semantic judge (disabled on the offline `fake` provider)",
        "semantic judge not configured: meaning changes were not measured",
      ]),
    ).toEqual([
      "Changes in meaning weren't measured: this check ran on Modelpin's offline test provider, which doesn't compare meaning.",
    ]);
  });

  it("keeps a judge that was set but failed apart from one that wasn't set", () => {
    expect(
      plainCoverageNotes([
        "semantic judge ('gpt-4o-mini'): provider error: 401",
        "semantic judge not configured: meaning changes were not measured",
      ]),
    ).toEqual([
      "Changes in meaning weren't measured: comparing what answers mean failed in this check. Run the check again, and if it fails again, check the judge model in Modelpin's config.",
    ]);
  });

  it("shows a judge note it doesn't know as Modelpin wrote it, not as a missing judge model", () => {
    expect(plainCoverageNotes(["semantic judge (some new reason)"])).toEqual([
      "Semantic judge (some new reason)",
    ]);
  });

  it("gives the box one line of short phrases, one for the two judge notes", () => {
    expect(
      briefCoverage([
        "semantic judge (no `judge_model` configured)",
        "2 of 8 scenario(s) called no tool, so no CI-failing channel could see a content change in them (`other_customer_data`, `simple_greeting`)",
        "semantic judge not configured: meaning changes were not measured",
      ]),
    ).toBe(
      "Not measured: changes in meaning, and what 2 of 8 scenarios say (they call no tool).",
    );
    expect(
      briefCoverage([
        "1 of 8 scenario(s) called no tool, so no CI-failing channel could see a content change in them (`simple_greeting`)",
      ]),
    ).toBe("Not measured: what 1 of 8 scenarios says (it calls no tool).");
    expect(briefCoverage(["no scenario called a tool"])).toBe(
      "Not measured: changes in tool calls.",
    );
  });

  it("counts what it has no phrase for, never drops it, and says nothing when nothing is listed", () => {
    expect(
      briefCoverage(
        [
          "semantic judge (disabled on the offline `fake` provider)",
          "scenario x was skipped: `y`",
        ],
        1,
      ),
    ).toBe("Not measured: changes in meaning, and 2 more.");
    expect(briefCoverage(["scenario x was skipped"])).toBe(
      "Not measured: 1 item.",
    );
    expect(briefCoverage([], 0)).toBeNull();
  });

  it("keeps an unknown note, capitalised", () => {
    expect(plainCoverageNotes(["scenario x was skipped: `y`"])).toEqual([
      "Scenario x was skipped: y",
    ]);
  });
});

describe("long identifiers wrap in a narrow table cell (Gate 2, 15 Nov 2026)", () => {
  const ZWSP = "\u200B";
  it("adds a break chance after / . _ and inside camel case, only to a long run with no hyphen", () => {
    expect(softBreaks("Qwen2VLForConditionalGeneration.from_pretrained")).toBe(
      `Qwen2VLFor${ZWSP}Conditional${ZWSP}Generation.${ZWSP}from_${ZWSP}pretrained`,
    );
    // Hyphens wrap already, so a hyphenated ID keeps its exact characters.
    expect(softBreaks("anthropic/claude-sonnet-latest")).toBe(
      "anthropic/claude-sonnet-latest",
    );
    expect(softBreaks("gpt-5.4-nano-2026-03-17")).toBe(
      "gpt-5.4-nano-2026-03-17",
    );
    expect(softBreaks("chatgpt_telegram_bot")).toBe(
      `chatgpt_${ZWSP}telegram_${ZWSP}bot`,
    );
  });

  it("leaves short ones as they are, and never changes the visible characters", () => {
    expect(softBreaks("gpt-4o")).toBe("gpt-4o");
    expect(softBreaks("GPTCache")).toBe("GPTCache");
    const long = "Qwen2VLForConditionalGeneration.from_pretrained";
    expect(softBreaks(long).replaceAll(ZWSP, "")).toBe(long);
  });
});
