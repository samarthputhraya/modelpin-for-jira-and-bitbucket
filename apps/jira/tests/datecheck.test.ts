// Release C (QUALITY_REVIEW_4, C-06; red team: the reminder must reach a person): once a day, and when a Jira admin
// selects Check dates now, Modelpin reads each tracked model's date and, at 90, 30, 14 and 7 days before it and on the
// day, posts one comment on its work item that mentions the owner (with where that owner comes from), says the date,
// the next step (the grid's own), the latest check and the decision. Never twice for one step on one work item.

import { describe, expect, it } from "vitest";
import type { Doc } from "../src/domain/adf";
import type { Owner } from "../src/domain/context";
import {
  dueStep,
  runDateCheck,
  type DateCheckPorts,
  type DateCheckRun,
} from "../src/domain/datecheck";
import type { DecisionRecord } from "../src/domain/decision";
import type { Release } from "../src/domain/deadline";
import type { MigrationRow } from "../src/domain/migration";

const NOV = "2026-11-19";

function row(overrides: Partial<MigrationRow>): MigrationRow {
  return {
    repoKey: "added:KAN",
    currentModel: "gpt-4o",
    state: "watching",
    sample: false,
    updatedAt: 1,
    issueKey: "KAN-10",
    projectKey: "KAN",
    vendorStatus: "deprecated",
    registryKnown: true,
    retiredAt: "2027-01-14",
    ...overrides,
  };
}

const LIVE = row({
  repoKey: "github:samarthputhraya/support-bot",
  currentModel: "claude-sonnet-4-5-20250929",
  issueKey: "KAN-18",
  retiredAt: "2026-11-30",
  state: "regression",
  latestRegressions: 2,
});

function world(
  rows: { id: string; row: MigrationRow }[],
  extra: Partial<DateCheckPorts> = {},
) {
  const comments: { issueKey: string; body: Doc; commentKey: string }[] = [];
  const markers = new Map<string, Record<string, unknown>>();
  const runs: DateCheckRun[] = [];
  const opened: string[] = [];
  const ports: DateCheckPorts = {
    migrations: async () => rows,
    releases: async (): Promise<Release[] | null> => [],
    owner: async (): Promise<Owner | null> => ({
      accountId: "712020:lead",
      source: "project",
    }),
    decision: async (): Promise<DecisionRecord | null> => null,
    getMarker: async (key) => markers.get(key),
    setMarker: async (key, value) => {
      markers.set(key, value);
    },
    deleteMarker: async (key) => {
      markers.delete(key);
    },
    findComment: async () => null,
    addComment: async (issueKey, body, commentKey) => {
      comments.push({ issueKey, body, commentKey });
      return String(comments.length);
    },
    note: async () => undefined,
    nowMs: () => Date.parse(`${NOV}T06:00:00Z`),
    writeLast: async (run) => {
      runs.push(run);
    },
    openAdded: async (_id, r) => {
      opened.push(r.currentModel);
      return { ...r, issueKey: "KAN-41" };
    },
    ...extra,
  };
  return { ports, comments, runs, opened, markers };
}

const plain = (d: Doc) => JSON.stringify(d);
const sentences = (d: Doc) =>
  d.content.map((p) =>
    (p.content ?? [])
      .map((n) =>
        n.type === "mention"
          ? `@${String((n.attrs as { id: string }).id)}`
          : (n as { text?: string }).text,
      )
      .join(""),
  );

describe("the daily date check", () => {
  it("reminds at 90, 30, 14 and 7 days before the date, and on the day", () => {
    expect(dueStep(91)).toBeNull();
    expect(dueStep(90)).toBe(90);
    expect(dueStep(31)).toBe(90);
    expect(dueStep(30)).toBe(30);
    expect(dueStep(15)).toBe(30);
    expect(dueStep(14)).toBe(14);
    expect(dueStep(8)).toBe(14);
    expect(dueStep(7)).toBe(7);
    expect(dueStep(1)).toBe(7);
    expect(dueStep(0)).toBe(0);
    expect(dueStep(-40)).toBe(0);
  });

  it("posts one reminder that mentions the owner, says the date, the next step, the check and the decision", async () => {
    const { ports, comments, runs } = world([
      { id: "m:live", row: LIVE },
      { id: "m:added", row: row({}) },
    ]);
    const run = await runDateCheck(ports, { by: "schedule", today: NOV });
    expect(run).toMatchObject({
      by: "schedule",
      checked: 2,
      reminded: ["KAN-18", "KAN-10"],
      opened: [],
      failed: 0,
      more: 0,
    });
    expect(runs).toEqual([run]);
    const [live, added] = comments;
    expect(live!.issueKey).toBe("KAN-18");
    expect(sentences(live!.body)).toEqual([
      "Live demo: @712020:lead (space lead of KAN): claude-sonnet-4-5-20250929 retires in 11 days, on 30 Nov 2026.",
      "No release is planned in KAN. Add one before 30 Nov 2026, or ship the switch without a release.",
      "Latest check: 2 regressions. No decision recorded yet.",
      "From Modelpin's daily date check, which posts one reminder here as the date comes within 90, 30, 14 and 7 days, and one once it has passed.",
    ]);
    expect(plain(live!.body)).toContain('"type":"mention"');
    expect(sentences(added!.body)[2]).toBe(
      "Modelpin has only the registry's facts for it: no check reaches a model a Jira admin added.",
    );
  });

  it("never twice for one step on one work item; the next step reminds again", async () => {
    const rows = [{ id: "m:added", row: row({}) }];
    const { ports, comments, markers } = world(rows);
    await runDateCheck(ports, { by: "schedule", today: NOV });
    const again = await runDateCheck(ports, { by: "hand", today: NOV });
    expect(again.reminded).toEqual([]);
    expect(again.checked).toBe(1);
    expect(comments).toHaveLength(1);
    // 25 days before: the 30-day step.
    const later = world(rows, {
      getMarker: async (key) => markers.get(key),
      setMarker: async (key, value) => {
        markers.set(key, value);
      },
    });
    const run = await runDateCheck(later.ports, {
      by: "schedule",
      today: "2026-12-20",
    });
    expect(run.reminded).toEqual(["KAN-10"]);
    expect(sentences(later.comments[0]!.body)[0]).toContain(
      "gpt-4o retires in 25 days, on 14 Jan 2027.",
    );
    // A new work item for the same model (the old one removed) is reminded on its own.
    const moved = world([{ id: "m:added", row: row({ issueKey: "KAN-99" }) }], {
      getMarker: async (key) => markers.get(key),
    });
    expect(
      (await runDateCheck(moved.ports, { by: "schedule", today: NOV }))
        .reminded,
    ).toEqual(["KAN-99"]);
  });

  it("on the day and after: retired, ship now; a decision recorded is named", async () => {
    const { ports, comments } = world([{ id: "m:live", row: LIVE }], {
      releases: async () => [
        { name: "v2.3", releaseDate: "2027-03-15", released: false },
      ],
      owner: async () => ({ accountId: "712020:lead", source: "component" }),
      decision: async () => ({
        decision: "go",
        at: Date.parse("2026-12-03T10:00:00Z"),
        runKey: "r",
        fromModel: "claude-sonnet-4-5-20250929",
        toModel: "claude-sonnet-5-5",
        commentId: "1",
      }),
    });
    await runDateCheck(ports, { by: "schedule", today: "2027-01-12" });
    expect(sentences(comments[0]!.body).slice(0, 3)).toEqual([
      "Live demo: @712020:lead (component lead of support-bot): claude-sonnet-4-5-20250929 retired on 30 Nov 2026.",
      "It retired on 30 Nov 2026. Ship the switch now rather than wait for v2.3 on 15 Mar 2027.",
      "Latest check: 2 regressions. Decision recorded on 3 Dec 2026: Go on claude-sonnet-5-5.",
    ]);
  });

  it("once the date is here, names whose date it is and when Modelpin read it", async () => {
    const dated = row({ provider: "openai", fetchedAt: "2026-12-03" });
    for (const [today, line] of [
      ["2027-01-14", "gpt-4o retired today, 14 Jan 2027 (OpenAI's published date, checked 3 Dec 2026)."],
      ["2027-01-22", "gpt-4o retired on 14 Jan 2027 (OpenAI's published date, checked 3 Dec 2026)."],
      ["2027-01-07", "gpt-4o retires in 7 days, on 14 Jan 2027."],
    ] as const) {
      const { ports, comments } = world([{ id: "m:added", row: dated }]);
      await runDateCheck(ports, { by: "schedule", today });
      expect(sentences(comments[0]!.body)[0]).toContain(line);
    }
  });

  it("with no owner found, says so rather than mention anyone", async () => {
    const { ports, comments } = world([{ id: "m:added", row: row({}) }], {
      owner: async () => null,
    });
    await runDateCheck(ports, { by: "schedule", today: NOV });
    expect(sentences(comments[0]!.body)[0]).toBe(
      "gpt-4o retires in 56 days, on 14 Jan 2027. No component lead or space lead was found in KAN, so nobody is mentioned. A space admin can set one, and the next reminder mentions them.",
    );
    expect(plain(comments[0]!.body)).not.toContain('"type":"mention"');
  });

  // Code review of release C (M2): a read that failed once (Jira busy) used up the step for good, posting a reminder
  // that reached nobody. Now it waits for the next run.
  it("when the owner or the releases can't be read just now, leaves the reminder for the next run", async () => {
    const rows = [{ id: "m:added", row: row({}) }];
    for (const broken of [
      {
        owner: async () => {
          throw new Error("Jira didn't answer");
        },
      },
      {
        releases: async () => {
          throw new Error("Jira didn't answer");
        },
      },
      {
        decision: async () => {
          throw new Error("storage didn't answer");
        },
      },
    ]) {
      const { ports, comments, markers } = world(rows, broken);
      const run = await runDateCheck(ports, { by: "schedule", today: NOV });
      expect(comments).toEqual([]);
      expect(run.more).toBe(1);
      // The next run, with Jira answering, posts it.
      const next = world(rows, {
        getMarker: async (key) => markers.get(key),
        setMarker: async (key, value) => {
          markers.set(key, value);
        },
      });
      expect(
        (await runDateCheck(next.ports, { by: "schedule", today: NOV }))
          .reminded,
      ).toEqual(["KAN-10"]);
    }
  });

  // M1: the step's marker didn't name the date, so a date the vendor moved later never got its steps again.
  it("a date the vendor moved later gets each step again for the new date", async () => {
    const markers = new Map<string, Record<string, unknown>>();
    const shared = {
      getMarker: async (key: string) => markers.get(key),
      setMarker: async (key: string, value: Record<string, unknown>) => {
        markers.set(key, value);
      },
    };
    const early = world(
      [{ id: "m:added", row: row({ retiredAt: "2026-12-15" }) }],
      shared,
    );
    await runDateCheck(early.ports, { by: "schedule", today: "2026-12-10" });
    expect(early.comments).toHaveLength(1);
    const moved = { id: "m:added", row: row({ retiredAt: "2027-02-23" }) };
    const later = world([moved], shared);
    expect(
      (await runDateCheck(later.ports, { by: "schedule", today: "2027-02-18" }))
        .reminded,
    ).toEqual(["KAN-10"]);
    expect(sentences(later.comments[0]!.body)[0]).toContain(
      "retires in 5 days, on 23 Feb 2027.",
    );
  });

  // M3: one work item's error stopped the whole run, every day, and no record was written.
  it("one work item's error is counted, and the rest of the run goes on and is recorded", async () => {
    let calls = 0;
    const { ports, runs } = world(
      [
        { id: "m:live", row: LIVE },
        { id: "m:added", row: row({}) },
      ],
      {
        addComment: async () => {
          calls += 1;
          if (calls === 1) throw new Error("Jira 500 after retries");
          return "2";
        },
      },
    );
    const run = await runDateCheck(ports, { by: "schedule", today: NOV });
    expect(run.failed).toBe(1);
    expect(run.reminded).toEqual(["KAN-10"]);
    expect(runs).toHaveLength(1);
  });

  it("a work item deleted in Jira is counted as not reached, never as nothing due", async () => {
    const { JiraRefused } = await import("../src/domain/retry");
    const { ports } = world([{ id: "m:added", row: row({}) }], {
      addComment: async () => {
        throw new JiraRefused("add comment", 404);
      },
    });
    const run = await runDateCheck(ports, { by: "schedule", today: NOV });
    expect(run.failed).toBe(1);
    expect(run.reminded).toEqual([]);
  });

  // Low: a second scheduled run on the same day (the platform may repeat one) wrote "nothing posted" over the first.
  it("a repeat of the day's scheduled run that posts nothing keeps the day's record", async () => {
    const first = {
      at: Date.parse(`${NOV}T05:00:00Z`),
      by: "schedule" as const,
      checked: 2,
      reminded: ["KAN-18"],
      opened: [],
      failed: 0,
      more: 0,
    };
    const { ports, runs } = world(
      [{ id: "m:added", row: row({ retiredAt: "2027-06-30" }) }],
      {
        readLast: async () => first,
      },
    );
    await runDateCheck(ports, { by: "schedule", today: NOV });
    expect(runs).toEqual([]);
    // A Jira admin's run is always recorded.
    await runDateCheck(ports, { by: "hand", today: NOV });
    expect(runs).toHaveLength(1);
  });

  // Low: "most urgent first" put models retired months ago ahead of one 7 days out.
  it("reminds about the nearest date first, then the most recently retired", async () => {
    const { ports } = world([
      { id: "m:old", row: row({ issueKey: "KAN-1", retiredAt: "2026-06-01" }) },
      {
        id: "m:soon",
        row: row({ issueKey: "KAN-2", retiredAt: "2026-11-25" }),
      },
    ]);
    const run = await runDateCheck(ports, { by: "hand", today: NOV, limit: 1 });
    expect(run.reminded).toEqual(["KAN-2"]);
    expect(run.more).toBe(1);
  });

  it("one run at a time: a second at the same moment posts nothing and says so", async () => {
    let held = false;
    const claim = {
      claimRun: async () => {
        if (held) return false;
        held = true;
        return true;
      },
      releaseRun: async () => {
        held = false;
      },
    };
    const { ports, comments, runs } = world(
      [{ id: "m:added", row: row({}) }],
      claim,
    );
    held = true;
    const busy = await runDateCheck(ports, { by: "hand", today: NOV });
    expect(busy.busy).toBe(true);
    expect(comments).toEqual([]);
    expect(runs).toEqual([]);
    held = false;
    const done = await runDateCheck(ports, { by: "hand", today: NOV });
    expect(done.reminded).toEqual(["KAN-10"]);
    expect(held).toBe(false);
  });

  it("leaves out what a team can't act on: no longer used or tracked, a stranger's repository scan, a pin, no date, beyond 90 days", async () => {
    const pinned = { id: "m:pinned", row: row({ issueKey: "KAN-12" }) };
    const { ports, comments } = world(
      [
        { id: "m:resolved", row: row({ state: "resolved" }) },
        {
          id: "m:scan",
          row: row({
            repoKey: "github:acme/bot",
            scan: true,
            issueKey: "KAN-11",
          }),
        },
        pinned,
        { id: "m:undated", row: row({ retiredAt: undefined }) },
        { id: "m:far", row: row({ retiredAt: "2027-06-30" }) },
        { id: "m:unlisted", row: row({ registryKnown: false }) },
      ],
      {
        decision: async (id) =>
          id === "m:pinned"
            ? {
                decision: "pin",
                at: 1,
                runKey: "r",
                fromModel: "a",
                toModel: "b",
                commentId: "1",
              }
            : null,
      },
    );
    const run = await runDateCheck(ports, { by: "schedule", today: NOV });
    expect(comments).toEqual([]);
    // The pinned and the far-off one are read; the rest aren't tracked dates a team acts on.
    expect(run.checked).toBe(2);
    expect(run.reminded).toEqual([]);
  });

  // A pin holds until the date; from the date on there's no staying on the model, so the retired reminder posts.
  it("reminds a pinned model once it has retired", async () => {
    const pinned = {
      id: "m:pinned",
      row: row({ issueKey: "KAN-12", retiredAt: NOV }),
    };
    const { ports, comments } = world([pinned], {
      decision: async () => ({
        decision: "pin",
        at: 1,
        runKey: "r",
        fromModel: "a",
        toModel: "b",
        commentId: "1",
      }),
    });
    const run = await runDateCheck(ports, { by: "schedule", today: NOV });
    expect(run.reminded).toEqual(["KAN-12"]);
    expect(comments).toHaveLength(1);
  });

  it("the sample only when a Jira admin runs it, and it says so", async () => {
    const sample = {
      id: "m:sample",
      row: row({
        repoKey: "bitbucket:modelpin-demo/support-bot",
        currentModel: "gpt-5.1-2025-11-13",
        sample: true,
        issueKey: "KAN-16",
        retiredAt: "2027-01-10",
        state: "regression",
        latestRegressions: 1,
      }),
    };
    const scheduled = world([sample]);
    expect(
      (await runDateCheck(scheduled.ports, { by: "schedule", today: NOV }))
        .reminded,
    ).toEqual([]);
    const byHand = world([sample]);
    await runDateCheck(byHand.ports, { by: "hand", today: NOV });
    expect(sentences(byHand.comments[0]!.body)[0]).toMatch(/^Sample data: @/);
    expect(sentences(byHand.comments[0]!.body).at(-1)).toBe(
      "From Modelpin's date check, which a Jira admin ran. The daily check leaves the sample out.",
    );
  });

  it("opens the work item of an added model that came into its 90 days, then reminds on it", async () => {
    const { ports, comments, opened } = world([
      { id: "m:added", row: row({ issueKey: undefined }) },
      {
        id: "m:far",
        row: row({
          currentModel: "gpt-4o-mini",
          issueKey: undefined,
          retiredAt: "2027-06-30",
        }),
      },
    ]);
    const run = await runDateCheck(ports, { by: "schedule", today: NOV });
    expect(opened).toEqual(["gpt-4o"]);
    expect(run.opened).toEqual(["KAN-41"]);
    expect(run.reminded).toEqual(["KAN-41"]);
    expect(comments[0]!.issueKey).toBe("KAN-41");
  });

  it("stops at its limit, most urgent first, and says how many are left for the next run", async () => {
    const { ports, comments } = world([
      { id: "m:added", row: row({}) },
      { id: "m:live", row: LIVE },
    ]);
    const run = await runDateCheck(ports, {
      by: "hand",
      today: NOV,
      limit: 1,
    });
    expect(run.reminded).toEqual(["KAN-18"]);
    expect(run.more).toBe(1);
    expect(comments).toHaveLength(1);
  });

  it("a comment Jira refuses is counted, and the rest go on", async () => {
    let calls = 0;
    const { JiraRefused } = await import("../src/domain/retry");
    const { ports } = world(
      [
        { id: "m:live", row: LIVE },
        { id: "m:added", row: row({}) },
      ],
      {
        addComment: async () => {
          calls += 1;
          if (calls === 1) throw new JiraRefused("add comment", 403);
          return "2";
        },
      },
    );
    const run = await runDateCheck(ports, { by: "schedule", today: NOV });
    expect(run.failed).toBe(1);
    expect(run.reminded).toEqual(["KAN-10"]);
  });

  // The 10 Dec 2026 review: KAN-9 still said "Deprecated" and "retires on 30 Nov 2026" beside a box that said
  // "Retired 30 Nov 2026". From the date on, the check tells each work item's title and facts as retired, once.
  it("from the date on, tells the work item's title and facts as retired, once a work item and date", async () => {
    const asked: { issueKey: string; input: { base: string; date: string } }[] =
      [];
    const refreshRetired = async (
      issueKey: string,
      input: { base: string; date: string },
    ) => {
      asked.push({ issueKey, input });
      return ["summary" as const, "description" as const];
    };
    const rows = [
      { id: "m:live", row: LIVE },
      { id: "m:added", row: row({}) },
    ];
    const first = world(rows, { refreshRetired });
    const run = await runDateCheck(first.ports, {
      by: "schedule",
      today: "2026-12-10",
    });
    // Only the model whose date has passed; gpt-4o's is 14 Jan 2027.
    expect(asked).toEqual([
      {
        issueKey: "KAN-18",
        input: {
          base: "Migrate support-bot off claude-sonnet-4-5-20250929",
          date: "30 Nov 2026",
        },
      },
    ]);
    expect(run.refreshed).toEqual(["KAN-18"]);
    // The next day's run reads it no more.
    const next = world(rows, {
      refreshRetired,
      getMarker: async (key) => first.markers.get(key),
      setMarker: async (key, value) => {
        first.markers.set(key, value);
      },
    });
    const again = await runDateCheck(next.ports, {
      by: "schedule",
      today: "2026-12-11",
    });
    expect(asked).toHaveLength(1);
    expect(again.refreshed).toBeUndefined();
  });

  it("tells a work item that retired before this release, its day's reminder already posted", async () => {
    const asked: string[] = [];
    const posted = world([{ id: "m:live", row: LIVE }]);
    await runDateCheck(posted.ports, { by: "schedule", today: "2026-11-30" });
    expect(posted.comments).toHaveLength(1);
    const later = world([{ id: "m:live", row: LIVE }], {
      getMarker: async (key) => posted.markers.get(key),
      setMarker: async (key, value) => {
        posted.markers.set(key, value);
      },
      refreshRetired: async (issueKey) => {
        asked.push(issueKey);
        return [];
      },
    });
    const run = await runDateCheck(later.ports, {
      by: "schedule",
      today: "2026-12-11",
    });
    expect(later.comments).toHaveLength(0);
    expect(asked).toEqual(["KAN-18"]);
    // Nothing left to change (a person's edit, or already retired): not counted, and not read again.
    expect(run.refreshed).toBeUndefined();
    await runDateCheck(later.ports, { by: "schedule", today: "2026-12-12" });
    expect(asked).toEqual(["KAN-18"]);
  });

  it("tries again the next run when Jira refuses, and never stops the reminders", async () => {
    let calls = 0;
    const { ports, comments, markers } = world([{ id: "m:live", row: LIVE }], {
      refreshRetired: async () => {
        calls += 1;
        throw new Error("Jira didn't answer");
      },
    });
    const run = await runDateCheck(ports, {
      by: "schedule",
      today: "2026-12-10",
    });
    expect(comments).toHaveLength(1);
    expect(run.reminded).toEqual(["KAN-18"]);
    expect(run.failed).toBe(0);
    await runDateCheck(ports, { by: "schedule", today: "2026-12-11" });
    expect(calls).toBe(2);
    expect(
      [...markers.keys()].some((k) => k.startsWith("retired-facts:")),
    ).toBe(false);
  });
});
