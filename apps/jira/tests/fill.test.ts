// QUALITY_REVIEW_4, C-01: a team's pipeline usually checks a pull request before any scan, so its work item opens
// with an undated title, no due date and a two-line description (KAN-9 on production, 18 Nov 2026), while the live
// demo's opens from a scan with all three. A later scan completes it, touching only what is still the app's own.

import { describe, expect, it } from "vitest";
import {
  checkDescription,
  isCheckDescription,
  outcomeLine,
  retiredFacts,
  watchDescription,
  withFacts,
  withOutcomeLine,
  type Doc,
} from "../src/domain/adf";
import {
  changedFields,
  fillUpdate,
  retiredUpdate,
  setAccepted,
  type Fill,
  type FillUpdate,
} from "../src/domain/fill";
import { JiraRefused } from "../src/domain/retry";
import {
  baseSummary,
  knownModel,
  newRow,
  watchSummary,
} from "../src/domain/migration";
import { demoCheck, demoWatch } from "./fakes";

const NOW = Date.UTC(2026, 10, 12);
const REPO = "bitbucket:modelpin-demo/support-bot";
const MODEL = demoWatch().watch.models[0]!;

const fill: Fill = {
  expectSummary: baseSummary(REPO, MODEL.id),
  summary: watchSummary(REPO, MODEL, NOW),
  duedate: "2027-04-01",
  facts: watchDescription(REPO, MODEL, NOW),
};

const plain = (doc: Doc): string => JSON.stringify(doc);
const firstText = (doc: Doc): string =>
  ((doc.content[0]?.content ?? []) as { text?: string }[])
    .map((t) => t.text ?? "")
    .join("");

describe("a check's own description", () => {
  it("is recognised as it opened, and below the latest check's line", () => {
    const opened = checkDescription(demoCheck());
    expect(isCheckDescription(opened)).toBe(true);
    const withLine = withOutcomeLine(opened, outcomeLine(demoCheck(), null));
    expect(isCheckDescription(withLine)).toBe(true);
  });

  it("isn't a scan's description, an empty one, or anything but a document", () => {
    expect(isCheckDescription(fill.facts)).toBe(false);
    expect(isCheckDescription({ type: "doc", version: 1, content: [] })).toBe(
      false,
    );
    expect(isCheckDescription(null)).toBe(false);
    expect(isCheckDescription("Modelpin checked a model change in x")).toBe(
      false,
    );
  });

  it("gives way to the retirement facts, the latest check's line kept first", () => {
    const line = outcomeLine(demoCheck(), null);
    const current = withOutcomeLine(checkDescription(demoCheck()), line);
    const next = withFacts(current, fill.facts);
    expect(firstText(next)).toBe(line);
    expect(next.content.slice(1)).toEqual(fill.facts.content);
    // Without a line, the facts alone.
    expect(withFacts(checkDescription(demoCheck()), fill.facts)).toEqual(
      fill.facts,
    );
  });
});

describe("what a later scan fills in", () => {
  const opened = {
    summary: fill.expectSummary,
    duedate: null,
    description: withOutcomeLine(
      checkDescription(demoCheck()),
      outcomeLine(demoCheck(), null),
    ),
  };

  it("the dated title, the due date and the facts on a work item still as a check opened it", () => {
    const update = fillUpdate(opened, fill);
    expect(update.summary).toBe(
      "Migrate support-bot off gpt-5.4-nano-2026-03-17 before 1 Apr 2027",
    );
    expect(update.duedate).toBe("2027-04-01");
    const text = plain(update.description!);
    expect(text).toContain("Latest check: ");
    expect(text).toContain("still uses ");
    expect(text).toContain("Successor named by OpenAI");
    expect(text).toContain("OpenAI deprecations page");
    expect(text).not.toContain("Modelpin checked a model change");
  });

  it("nothing on a work item a scan opened, or one already filled", () => {
    expect(
      fillUpdate(
        {
          summary: fill.summary,
          duedate: "2027-04-01",
          description: fill.facts,
        },
        fill,
      ),
    ).toEqual({});
  });

  it("never a title, due date or description a person set", () => {
    expect(
      fillUpdate(
        {
          summary: "Switch the support bot's model",
          duedate: "2027-03-01",
          description: {
            type: "doc",
            version: 1,
            content: [
              { type: "paragraph", content: [{ type: "text", text: "Ours" }] },
            ],
          },
        },
        fill,
      ),
    ).toEqual({});
  });

  it("never a field anyone but an app has changed, even back to what the app wrote, or cleared", () => {
    expect(
      fillUpdate(opened, fill, new Set(["summary", "duedate", "description"])),
    ).toEqual({});
    expect(Object.keys(fillUpdate(opened, fill, new Set(["duedate"])))).toEqual(
      ["summary", "description"],
    );
  });
});

describe("a check that opens the work item once the date is known", () => {
  it("describes the model as a scan would, from the facts the row already holds", () => {
    const row = {
      ...newRow(REPO, MODEL.id, false, NOW),
      vendorStatus: "deprecated" as const,
      retiredAt: "2027-04-01",
      successor: "gpt-6-luna",
      sourceUrl: "https://developers.openai.com/api/docs/deprecations",
      fetchedAt: "2026-11-05",
      registryKnown: true,
      affected: true,
    };
    const model = knownModel(row)!;
    expect(watchSummary(REPO, model, NOW)).toBe(fill.summary);
    const text = plain(watchDescription(REPO, model, NOW));
    expect(text).toContain("which retires on 1 Apr 2027");
    expect(text).toContain("gpt-6-luna");
    expect(text).toContain("OpenAI deprecations page");
    expect(text).toContain(
      "modelpin check --from gpt-5.4-nano-2026-03-17 --to gpt-6-luna",
    );
  });

  it("has nothing to add before a scan has given a date", () => {
    expect(knownModel(newRow(REPO, MODEL.id, false, NOW))).toBeNull();
  });
});

// Code review of release A, 18 Nov 2026 (M2): a 400 for a field the edit screen doesn't carry, the due date or the
// description, used to stop the whole fill, or every scan after it.
describe("setting what Jira accepts", () => {
  const update: FillUpdate = {
    summary: fill.summary,
    duedate: fill.duedate,
    description: fill.facts,
  };
  const jira = (refuses: string[], status = 400) => {
    const edits: string[][] = [];
    return {
      edits,
      put: async (fields: FillUpdate) => {
        edits.push(Object.keys(fields));
        if (Object.keys(fields).some((f) => refuses.includes(f)))
          throw new JiraRefused("fill work item", status);
      },
    };
  };

  it("sets every field in one edit when Jira takes them", async () => {
    const { edits, put } = jira([]);
    expect(await setAccepted(update, put)).toEqual([
      "summary",
      "duedate",
      "description",
    ]);
    expect(edits).toHaveLength(1);
  });

  it("after a 400, sets each field alone and keeps the ones Jira takes", async () => {
    const noDue = jira(["duedate"]);
    expect(await setAccepted(update, noDue.put)).toEqual([
      "summary",
      "description",
    ]);
    const noDescription = jira(["description"]);
    expect(await setAccepted(update, noDescription.put)).toEqual([
      "summary",
      "duedate",
    ]);
    const onlyDue = jira(["duedate"]);
    expect(await setAccepted({ duedate: fill.duedate }, onlyDue.put)).toEqual(
      [],
    );
  });

  it("passes on any other refusal, and does nothing with nothing to set", async () => {
    await expect(
      setAccepted(update, jira(["summary"], 403).put),
    ).rejects.toThrow(JiraRefused);
    const idle = jira([]);
    expect(await setAccepted({}, idle.put)).toEqual([]);
    expect(idle.edits).toHaveLength(0);
  });
});

describe("who changed what, from Jira's changelog", () => {
  const entry = (accountType: string, ...fields: string[]) => ({
    author: { accountType },
    items: fields.map((f) => ({ field: f, fieldId: f })),
  });

  it("names the fields anyone but an app changed", () => {
    expect(
      changedFields(
        [entry("app", "summary", "description"), entry("atlassian", "duedate")],
        true,
      ),
    ).toEqual(new Set(["duedate"]));
  });

  // Code review of release A (L3): only 1,000 entries are read, oldest first.
  it("counts every field as a person's when the history wasn't read to its end", () => {
    expect(changedFields([entry("app", "summary")], false)).toEqual(
      new Set(["summary", "duedate", "description"]),
    );
  });
});

// The 10 Dec 2026 review: KAN-9's description still said "Deprecated" and "retires on 30 Nov 2026" beside a box
// that said "Retired 30 Nov 2026". Once the date has passed, the date check tells the work item as one opened after it.
describe("a work item once its model has retired", () => {
  const AFTER = Date.UTC(2027, 3, 2);
  const DATE = "1 Apr 2027";
  const base = baseSummary(REPO, MODEL.id);

  it("has the facts a work item opened after the date has", () => {
    expect(MODEL.retired_at).toBe("2027-04-01");
    const before = watchDescription(REPO, MODEL, NOW);
    expect(plain(before)).toContain(`which retires on ${DATE}.`);
    expect(retiredFacts(before, DATE)).toEqual(
      watchDescription(REPO, MODEL, AFTER),
    );
    const added = watchDescription("added:KAN", MODEL, NOW);
    expect(plain(added)).toContain(` It retires on ${DATE}.`);
    expect(retiredFacts(added, DATE)).toEqual(
      watchDescription("added:KAN", MODEL, AFTER),
    );
  });

  it("keeps the latest check's line first", () => {
    const line = outcomeLine(demoCheck(), null);
    const before = withOutcomeLine(watchDescription(REPO, MODEL, NOW), line);
    expect(retiredFacts(before, DATE)).toEqual(
      withOutcomeLine(watchDescription(REPO, MODEL, AFTER), line),
    );
  });

  it("leaves a description that already says so, or isn't a document", () => {
    expect(retiredFacts(watchDescription(REPO, MODEL, AFTER), DATE)).toBeNull();
    expect(retiredFacts(checkDescription(demoCheck()), DATE)).toBeNull();
    expect(retiredFacts("text", DATE)).toBeNull();
    expect(retiredFacts(null, DATE)).toBeNull();
  });

  it("titles it as retired, after any prefix, while the title is still the app's", () => {
    const facts = watchDescription(REPO, MODEL, NOW);
    expect(
      retiredUpdate(
        { summary: `[Live demo] ${base} before ${DATE}`, description: facts },
        { base, date: DATE },
      ),
    ).toEqual({
      summary: `[Live demo] ${base}, retired ${DATE}`,
      description: watchDescription(REPO, MODEL, AFTER),
    });
    expect(
      retiredUpdate(
        { summary: watchSummary(REPO, MODEL, NOW) },
        { base, date: DATE },
      ).summary,
    ).toBe(watchSummary(REPO, MODEL, AFTER));
  });

  it("never changes what a person changed, or a title that isn't the app's", () => {
    const current = {
      summary: `${base} before ${DATE}`,
      description: watchDescription(REPO, MODEL, NOW),
    };
    expect(
      retiredUpdate(
        current,
        { base, date: DATE },
        new Set(["summary", "description"]),
      ),
    ).toEqual({});
    expect(
      retiredUpdate(
        { summary: "Switch the bot before April" },
        { base, date: DATE },
      ),
    ).toEqual({});
    expect(
      retiredUpdate(
        {
          summary: watchSummary(REPO, MODEL, AFTER),
          description: watchDescription(REPO, MODEL, AFTER),
        },
        { base, date: DATE },
      ),
    ).toEqual({});
  });
});
