import { describe, expect, it } from "vitest";
import type { CheckEvent, WatchEvent } from "@modelpin/contract";
import {
  checkDescription,
  doc,
  link,
  OUTCOME_PREFIX,
  outcomeLine,
  resolvedComment,
  text,
  verdictComment,
  watchDescription,
  withOutcomeLine,
  type Doc,
} from "../src/domain/adf";
import {
  displayDate,
  outcomeSentence,
  repoName,
  vendorPageName,
} from "../src/domain/copy";
import { watchSummary } from "../src/domain/migration";
import { demoCheck, demoWatch, golden } from "./fakes";

/** 12 Nov 2026, before the demo model's retirement on 1 Apr 2027. */
const NOW = Date.UTC(2026, 10, 12);

/** Every node the ADF spec requires: a doc root, non-empty text, https-only links, heading levels. */
function assertValidAdf(doc: Doc): void {
  expect(doc.type).toBe("doc");
  expect(doc.version).toBe(1);
  const walk = (node: unknown): void => {
    const n = node as {
      type: string;
      text?: string;
      marks?: { type: string; attrs?: { href?: string } }[];
      content?: unknown[];
      attrs?: { level?: number };
    };
    if (n.type === "text") {
      expect(n.text && n.text.length > 0).toBe(true);
      for (const mark of n.marks ?? [])
        if (mark.type === "link")
          expect(mark.attrs?.href).toMatch(/^https:\/\//);
    }
    if (n.type === "heading") expect(n.attrs?.level).toBeGreaterThan(0);
    for (const child of n.content ?? []) walk(child);
  };
  walk(doc);
}

describe("ADF builders", () => {
  it("watch description", () => {
    const event = demoWatch();
    const doc = watchDescription(
      event.source.repo_key,
      event.watch.models[0]!,
      NOW,
    );
    assertValidAdf(doc);
    expect(doc).toMatchSnapshot();
  });

  it("gives the status as Retired in the facts table once the date has passed", () => {
    const event = demoWatch();
    const model = {
      ...event.watch.models[0]!,
      status: "deprecated" as const,
      retired_at: "2026-11-30",
    };
    const status = (now: number) =>
      JSON.stringify(watchDescription(event.source.repo_key, model, now));
    expect(status(Date.UTC(2026, 11, 1))).toContain('"Retired"');
    expect(status(Date.UTC(2026, 11, 1))).not.toContain('"Deprecated"');
    expect(status(Date.UTC(2026, 10, 15))).toContain('"Deprecated"');
  });

  it("words the title and the description for a model already retired when the work item opens", () => {
    const event = demoWatch();
    const model = { ...event.watch.models[0]!, retired_at: "2026-11-30" };
    const before = Date.UTC(2026, 10, 29, 23, 59);
    const onTheDay = Date.UTC(2026, 10, 30);
    const january = Date.UTC(2027, 0, 5);
    expect(watchSummary(event.source.repo_key, model, before)).toMatch(
      / before 30 Nov 2026$/,
    );
    expect(watchSummary(event.source.repo_key, model, onTheDay)).toMatch(
      /, retired 30 Nov 2026$/,
    );
    const later = JSON.stringify(
      watchDescription(event.source.repo_key, model, january),
    );
    expect(later).toContain("which was retired on 30 Nov 2026.");
    expect(later).toContain('"text":"Retired"');
    expect(later).not.toContain("retires on");
    const earlier = JSON.stringify(
      watchDescription(event.source.repo_key, model, before),
    );
    expect(earlier).toContain("which retires on 30 Nov 2026.");
    expect(
      watchSummary(
        event.source.repo_key,
        { ...model, retired_at: null },
        january,
      ),
    ).not.toMatch(/retired|before/);
  });

  it("watch description without a retirement date or source", () => {
    const event = demoWatch();
    const model = {
      ...event.watch.models[0]!,
      retired_at: null,
      source_url: null,
      replacement_id: null,
      check_command: null,
      sources: [],
    };
    const doc = watchDescription(
      event.source.repo_key,
      model as WatchEvent["watch"]["models"][number],
      NOW,
    );
    assertValidAdf(doc);
    expect(JSON.stringify(doc)).toContain("No retirement date is published");
  });

  it("check description", () => {
    const doc = checkDescription(demoCheck());
    assertValidAdf(doc);
    expect(doc).toMatchSnapshot();
  });

  it("verdict comment for a regression, with links, counts and what wasn't measured", () => {
    const doc = verdictComment(demoCheck());
    assertValidAdf(doc);
    expect(doc).toMatchSnapshot();
  });

  it.each([
    "clean",
    "edited-scenario",
    "no-baseline",
    "setup-failure",
    "match-override",
  ])("verdict comment for %s", (name) => {
    const event = golden<CheckEvent>(name);
    const doc = verdictComment(event);
    assertValidAdf(doc);
    const body = JSON.stringify(doc);
    if (event.check.outcome !== "regression")
      expect(body).not.toMatch(/\d+ regressions? on/);
    expect(body).not.toContain('"output"'); // example model output never goes into a work item
  });

  it("verdict comment names a GitHub run and match overrides", () => {
    const event = demoCheck({
      ci: "github",
      repo_key: "github:o/r",
      build_url: "https://github.com/o/r/actions/runs/9",
      build_number: "9",
      pr_id: null,
      pr_url: null,
    });
    event.check = {
      ...event.check,
      match_overrides: { refund_flow: "superset" },
    };
    const body = JSON.stringify(verdictComment(event));
    expect(body).toContain("GitHub run 9");
    expect(body).toContain('"href":"https://github.com/o/r/actions/runs/9"');
    expect(body).toContain(
      "refund_flow accepted with superset matching, set in its scenario file",
    );
  });

  it("leaves out the counts when nothing was compared", () => {
    const event = demoCheck();
    event.check = {
      ...event.check,
      outcome: "unmeasurable",
      exit_code: 3,
      record_found: false,
      results: [],
      not_compared: [],
      counts: {
        unchanged: 0,
        changed_minor: 0,
        regression: 0,
        insufficient_evidence: 0,
      },
    };
    const body = JSON.stringify(verdictComment(event));
    expect(body).not.toContain("0 regressions");
    expect(body).toContain(
      "Modelpin couldn't compare any scenario moving to gpt-6-luna",
    );
  });

  it("never links a URL outside the event's repository, but still names the run", () => {
    const event = demoCheck({
      pr_url: "https://attacker.example/login",
      build_url: "https://bitbucket.org/someone-else/repo/pipelines/results/52",
    });
    const body = JSON.stringify(verdictComment(event));
    expect(body).not.toContain("attacker.example");
    expect(body).not.toContain("someone-else");
    expect(body).toContain("Pull request #14");
    expect(body).toContain("Pipeline #52");
  });

  it("resolved comment", () => {
    const doc = resolvedComment(
      "gpt-5.4-nano-2026-03-17",
      "bitbucket:modelpin-demo/support-bot",
      "main",
      "3f2a9c1".padEnd(40, "0"),
    );
    assertValidAdf(doc);
    const body = JSON.stringify(doc);
    expect(body).toContain("in support-bot on main at 3f2a9c1");
    // The work item's status is the team's to change; the comment says so instead of calling it resolved.
    expect(body).toContain("status hasn't changed");
    expect(body).not.toContain("resolved");
    assertValidAdf(resolvedComment("m", "local:x", null, null));
  });

  it("never links anything but https, and never writes empty text", () => {
    expect(link("x", "javascript:alert(1)").marks).toBeUndefined();
    expect(link("x", "http://example.com").marks).toBeUndefined();
    expect(link("x", "https://example.com").marks).toEqual([
      { type: "link", attrs: { href: "https://example.com" } },
    ]);
    expect(text("").text).toBe(" ");
    expect(text("x".repeat(2000)).text.length).toBe(1000);
  });
});

describe("copy helpers", () => {
  it("dates, repository names and vendor pages", () => {
    expect(displayDate("2027-04-01")).toBe("1 Apr 2027");
    expect(displayDate("not a date")).toBe("not a date");
    expect(repoName("bitbucket:modelpin-demo/support-bot")).toBe("support-bot");
    expect(repoName("local:my repo")).toBe("my repo");
    expect(
      vendorPageName("https://developers.openai.com/api/docs/deprecations"),
    ).toBe("OpenAI deprecations page");
    expect(
      vendorPageName(
        "https://platform.claude.com/docs/en/about-claude/model-deprecations",
      ),
    ).toBe("Anthropic model deprecations page");
    expect(
      vendorPageName("https://ai.google.dev/gemini-api/docs/deprecations"),
    ).toBe("Gemini API deprecations page");
    expect(
      vendorPageName(
        "https://docs.cloud.google.com/vertex-ai/generative-ai/docs/learn/model-versions-lifecycle",
      ),
    ).toBe("Vertex AI model lifecycle page");
    expect(
      vendorPageName("https://developers.openai.com/api/docs/models"),
    ).toBe("Vendor page on developers.openai.com");
    expect(vendorPageName("not a url")).toBe("Vendor page");
  });

  it("outcome sentences never call a non-regression a regression", () => {
    expect(outcomeSentence(golden<CheckEvent>("clean").check)).toBe(
      "No regression on 4 scenarios moving to demo-model-v1.",
    );
    expect(
      outcomeSentence(golden<CheckEvent>("edited-scenario").check),
    ).toMatch(/^Modelpin couldn't measure 2 of 4 scenarios/);
    expect(outcomeSentence(golden<CheckEvent>("no-baseline").check)).toMatch(
      /^Modelpin couldn't compare any scenario/,
    );
    expect(outcomeSentence(golden<CheckEvent>("usage-error").check)).toMatch(
      /^The last check didn't produce a result/,
    );
    const minor = golden<CheckEvent>("clean").check;
    expect(
      outcomeSentence({
        ...minor,
        counts: { ...minor.counts, changed_minor: 1, unchanged: 3 },
      }),
    ).toContain("(1 minor change)");
  });
});

describe("the outcome line (audit 16 Nov 2026, M-2)", () => {
  const para = (value: string) => ({
    type: "paragraph",
    content: [{ type: "text", text: value }],
  });
  const plain = (node: unknown) => JSON.stringify(node);

  it("goes first, replaces the app's earlier line, and keeps a note that must stay first", () => {
    const start = doc(
      para("Modelpin found that support-bot still uses a model."),
    );
    const once = withOutcomeLine(start, `${OUTCOME_PREFIX}9 Nov 2026: one.`);
    expect(plain(once.content[0])).toContain("9 Nov 2026: one.");
    const twice = withOutcomeLine(once, `${OUTCOME_PREFIX}12 Nov 2026: two.`);
    expect(twice.content).toHaveLength(2);
    expect(plain(twice.content[0])).toContain("12 Nov 2026: two.");

    const live = doc(
      para("Live demo from Modelpin for Jira: a check."),
      para("More."),
    );
    const shown = withOutcomeLine(
      withOutcomeLine(
        live,
        `${OUTCOME_PREFIX}18 Nov 2026: one.`,
        "Live demo from Modelpin for Jira",
      ),
      `${OUTCOME_PREFIX}18 Nov 2026: two.`,
      "Live demo from Modelpin for Jira",
    );
    expect(shown.content.map(plain)).toEqual([
      plain(live.content[0]),
      expect.stringContaining("18 Nov 2026: two."),
      plain(live.content[1]),
    ]);
  });

  it("names the day, the outcome in the panel's words, and a live check's prompt", () => {
    const event = demoCheck();
    event.sent_at = "2026-11-18T14:12:50Z";
    expect(outcomeLine(event, "the prompt as first written")).toMatch(
      /^Latest check: \d+ of \d+ scenarios regressed moving to gpt-6-luna.* On the prompt as first written\. Each check is a comment below\.$/,
    );
  });
});
