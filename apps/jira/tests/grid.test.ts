// Release B, the first screen as a grid of months (QUALITY_REVIEW_4, C-03 and C-05; layout A, SAM, 18 Nov 2026):
// models down the side, months across, each space's releases as a row above its models, one sentence and one primary
// action, and a next step for every model.

import { describe, expect, it } from "vitest";
import type { DecisionRecord } from "../src/domain/decision";
import {
  monthGrid,
  nextStepText,
  noReleaseHint,
  fromHeading,
  sharedNote,
  SHORT_STEP,
  type GridInput,
} from "../src/domain/grid";
import { keys } from "../src/domain/keys";
import { LIVE_DEMO_MODEL, LIVE_DEMO_REPO } from "../src/domain/live";
import type { MigrationRow } from "../src/domain/migration";
import { loadRetiring, type RetiringPorts } from "../src/domain/retiring";

const NOV = "2026-11-18";

function input(overrides: Partial<GridInput>): GridInput {
  return {
    model: "gpt-4o",
    repository: "Added by a Jira admin",
    workItem: "KAN-20",
    sample: false,
    origin: "added",
    retiredAt: "2027-01-14",
    space: "KAN",
    releases: [],
    releasesLabel: "Releases in KAN",
    late: null,
    lateUnread: false,
    ...overrides,
  };
}

const live = input({
  model: "claude-sonnet-4-5-20250929",
  repository: "support-bot",
  workItem: "KAN-18",
  origin: "live",
  retiredAt: "2026-11-30",
});
const added = input({});
const sample = input({
  model: "gpt-5.1-2025-11-13",
  repository: "support-bot",
  workItem: "KAN-16",
  sample: true,
  origin: null,
  retiredAt: "2027-04-01",
  releasesLabel: "The sample's releases in KAN",
  releases: [
    { name: "[Sample] v2.3", releaseDate: "2027-03-15", released: false },
    { name: "[Sample] v2.4", releaseDate: "2027-04-20", released: false },
  ],
});

describe("the grid of months", () => {
  it("runs from this month to the last date it needs, each space's releases above its models", () => {
    const grid = monthGrid([live, added, sample], NOV, 0)!;
    expect(grid.months.map((m) => m.label)).toEqual([
      "Nov 2026",
      "Dec",
      "Jan 2027",
      "Feb",
      "Mar",
      "Apr",
    ]);
    expect(grid.groups.map((g) => g.label)).toEqual([
      "Releases in KAN",
      "The sample's releases in KAN",
    ]);
    expect(grid.groups[0]!.releases).toEqual([]);
    expect(grid.groups[1]!.releases).toEqual([
      { month: "2027-03", name: "[Sample] v2.3", day: "15 Mar" },
      { month: "2027-04", name: "[Sample] v2.4", day: "20 Apr" },
    ]);
    const [gpt4o, claude] = grid.groups[0]!.models;
    expect(claude!.cells).toEqual({
      "2026-11": [{ kind: "retires", label: "Retires", day: "30 Nov" }],
    });
    expect(gpt4o!.cells).toEqual({
      "2027-01": [{ kind: "retires", label: "Retires", day: "14 Jan" }],
    });
    expect(grid.groups[1]!.models[0]!.cells).toEqual({
      "2027-03": [{ kind: "ship", label: "Ship", day: "[Sample] v2.3" }],
      "2027-04": [{ kind: "retires", label: "Retires", day: "1 Apr" }],
    });
  });

  it("gives every model a next step, and says which need a plan", () => {
    const grid = monthGrid([live, added, sample], NOV, 0)!;
    const steps = grid.groups.flatMap((g) =>
      g.models.map((m) => [m.model, m.step.text, m.step.urgent, m.step.link]),
    );
    expect(steps).toEqual([
      [
        "gpt-4o",
        "No release is planned in KAN. Add one before 14 Jan 2027, or ship the switch without a release.",
        true,
        { label: "Open KAN-20", href: "/browse/KAN-20" },
      ],
      [
        "claude-sonnet-4-5-20250929",
        "No release is planned in KAN. Add one before 30 Nov 2026, or ship the switch without a release.",
        true,
        { label: "Open KAN-18", href: "/browse/KAN-18" },
      ],
      [
        "gpt-5.1-2025-11-13",
        "Ship the switch in [Sample] v2.3 on 15 Mar 2027, 17 days before it retires.",
        false,
        { label: "Open KAN-16", href: "/browse/KAN-16" },
      ],
    ]);
  });

  it("leads with one sentence about the most urgent model, and one action that opens it", () => {
    const grid = monthGrid([live, added, sample], NOV, 2)!;
    expect(grid.sentence).toBe(
      "gpt-4o retires on 14 Jan 2027 with no release planned in KAN. 1 other model needs a plan too.",
    );
    expect(grid.primary).toEqual({
      label: "Plan the switch in KAN-20",
      href: "/browse/KAN-20",
    });
    expect(grid.undated).toBe(2);
  });

  it("in January, a retired model sits in the first month and still has a step", () => {
    const grid = monthGrid([live, added], "2027-01-08", 0)!;
    expect(grid.months[0]!.label).toBe("Jan 2027");
    const claude = grid.groups[0]!.models.find(
      (m) => m.model === "claude-sonnet-4-5-20250929",
    )!;
    expect(claude.cells).toEqual({
      "2027-01": [{ kind: "retired", label: "Retired", day: "30 Nov 2026" }],
    });
    expect(claude.step).toMatchObject({
      text: "It retired on 30 Nov 2026 and no release is planned in KAN. Ship the switch now.",
      urgent: true,
    });
    // The team's added model still leads; the retired demo model counts among those needing a plan.
    expect(grid.sentence).toBe(
      "gpt-4o retires on 14 Jan 2027 with no release planned in KAN. 1 other model needs a plan too.",
    );
    expect(monthGrid([live], "2027-01-08", 0)!.sentence).toBe(
      "claude-sonnet-4-5-20250929 retired on 30 Nov 2026 with no release planned in KAN.",
    );
    // A retired model never waits for the next release.
    const next = monthGrid(
      [
        {
          ...live,
          releases: [
            { name: "v2.3", releaseDate: "2027-03-15", released: false },
          ],
        },
      ],
      "2027-01-08",
      0,
    )!;
    expect(next.groups[0]!.models[0]!.step.text).toBe(
      "It retired on 30 Nov 2026. Ship the switch now rather than wait for v2.3 on 15 Mar 2027.",
    );
    expect(next.sentence).toBe(
      "claude-sonnet-4-5-20250929 retired on 30 Nov 2026, and the next KAN release is v2.3 on 15 Mar 2027.",
    );
  });

  it("says once, on the space's group, that its retired models ship now rather than wait for the next release", () => {
    const v14 = { name: "v1.4", releaseDate: "2027-01-20", released: false };
    const retired = (model: string, retiredAt: string, workItem: string) =>
      input({ model, retiredAt, workItem, origin: "scan", releases: [v14] });
    const grid = monthGrid(
      [
        retired("o1-mini", "2025-10-27", "KAN-35"),
        retired("gemini-2.0-flash-lite", "2026-06-01", "KAN-36"),
        retired("claude-opus-4-20250514", "2026-06-15", "KAN-37"),
        // A row whose check leads its step keeps its own words.
        {
          ...live,
          releases: [v14],
          regressions: 2,
          measured: true,
        },
      ],
      "2026-12-10",
      0,
    )!;
    const group = grid.groups[0]!;
    expect(group.note).toBeNull();
    expect(group.stepNote).toBe(sharedNote("retired", 3, "KAN", v14));
    expect(group.stepNote).toBe(
      "3 of these models have retired, and the next KAN release is v1.4 on 20 Jan 2027: ship each switch now rather than wait for it.",
    );
    const steps = new Map(group.models.map((m) => [m.model, m.step]));
    for (const model of [
      "o1-mini",
      "gemini-2.0-flash-lite",
      "claude-opus-4-20250514",
    ]) {
      expect(steps.get(model)!.text).toBe(SHORT_STEP.retired);
      expect(steps.get(model)!.urgent).toBe(true);
      expect(steps.get(model)!.link).not.toBeNull();
    }
    expect(steps.get(live.model)!.text).toMatch(/^2 regressions to review/);
    // The daily reminder and a lone row still say the whole step.
    expect(
      nextStepText(retired("o1-mini", "2025-10-27", "KAN-35"), "2026-12-10"),
    ).toBe(
      "It retired on 27 Oct 2025. Ship the switch now rather than wait for v1.4 on 20 Jan 2027.",
    );
    const lone = monthGrid(
      [retired("o1-mini", "2025-10-27", "KAN-35")],
      "2026-12-10",
      0,
    )!;
    expect(lone.groups[0]!.stepNote).toBeNull();
    expect(lone.groups[0]!.models[0]!.step.text).toMatch(
      /^It retired on 27 Oct 2025/,
    );
  });

  it("says once that several models retire before the space's next release, beside those that already retired", () => {
    const v23 = { name: "v2.3", releaseDate: "2027-03-15", released: false };
    const row = (model: string, retiredAt: string, workItem: string) =>
      input({ model, retiredAt, workItem, releases: [v23] });
    const grid = monthGrid(
      [
        row("gpt-4.1", "2027-01-14", "SUP-41"),
        row("claude-opus-4-5", "2027-01-22", "SUP-42"),
        row("gemini-3.7-flash", "2027-01-28", "SUP-40"),
        row("o1-mini", "2025-10-27", "SUP-35"),
        row("gpt-4", "2026-10-23", "SUP-36"),
        // Planned in time: its own step stays.
        row("gpt-5", "2027-04-30", "SUP-43"),
      ],
      "2026-12-10",
      0,
    )!;
    const group = grid.groups[0]!;
    // The release is said once for both kinds.
    expect(group.stepNote).toBe(
      "The next KAN release is v2.3 on 15 Mar 2027. 2 of these models have retired: ship each switch now rather than wait for it. " +
        "3 retire before then: add a release before each date, or ship each switch without one.",
    );
    const steps = new Map(group.models.map((m) => [m.model, m.step.text]));
    expect(steps.get("gpt-4.1")).toBe(SHORT_STEP.before);
    expect(steps.get("o1-mini")).toBe(SHORT_STEP.retired);
    expect(steps.get("gpt-5")).toMatch(/^Ship the switch in v2.3/);
  });

  it("names the commonest owner once on the group, with its source, and keeps another owner on its row", () => {
    const lead = { accountId: "712020:lead", source: "Space lead of KAN" };
    const rows = (owners: (typeof lead | null)[]) =>
      monthGrid(
        owners.map((owner, i) =>
          input({ model: `m-${i}`, workItem: `KAN-${i + 1}`, owner }),
        ),
        "2026-12-10",
        0,
      )!.groups[0]!;
    const shared = rows([lead, lead, lead]);
    expect(shared.owner).toEqual(lead);
    expect(shared.models.map((m) => m.owner)).toEqual([null, null, null]);
    const two = rows([lead, { ...lead, source: "Assignee of KAN-2" }]);
    expect(two.owner).toBeNull();
    expect(two.models.map((m) => m.owner?.source)).toEqual([
      "Space lead of KAN",
      "Assignee of KAN-2",
    ]);
    // The commonest is named once; the row with another owner keeps it.
    const other = { ...lead, source: "Component lead of support-bot" };
    const mixed = rows([lead, other, lead]);
    expect(mixed.owner).toEqual(lead);
    expect(mixed.models.map((m) => m.owner)).toEqual([null, other, null]);
    expect(rows([lead, null]).owner).toBeNull();
    expect(rows([lead]).owner).toBeNull();
  });

  it("says the commonest tag and result once on the group, with their repository when they share one, and keeps another on its row", () => {
    const SCAN_ONLY = { text: "Scan only", appearance: "default" } as const;
    const scan = (model: string, workItem: string | null) =>
      input({
        model,
        workItem,
        repository: "gptme",
        origin: "scan",
        outcome: SCAN_ONLY,
      });
    const group = monthGrid(
      [
        scan("o1-mini", "KAN-35"),
        input({
          model: "claude-sonnet-4-5-20250929",
          repository: "support-bot-actions",
          origin: null,
          outcome: { text: "2 regressions", appearance: "removed" },
        }),
        scan("gpt-4", "KAN-36"),
        scan("gpt-4-turbo", "KAN-37"),
      ],
      "2026-12-10",
      0,
    )!.groups[0]!;
    // A repository scan put "gptme, Repository scan, Scan only" on every row (design pass, 10 Dec 2026).
    expect(group.from).toEqual({
      repository: "gptme",
      sample: false,
      origin: "scan",
      outcome: SCAN_ONLY,
    });
    expect(fromHeading(group.from!)).toBe(
      "Each row's repository, tag and result, unless the row shows its own:",
    );
    expect(
      group.models
        .filter((m) => m.fromGroup === "all")
        .map((m) => m.model)
        .sort(),
    ).toEqual(["gpt-4", "gpt-4-turbo", "o1-mini"]);
    expect(
      group.models.find((m) => m.repository === "support-bot-actions")!
        .fromGroup,
    ).toBe("none");
    // Scans of three repositories: the tag and result are said once, and each row keeps its repository.
    const three = monthGrid(
      ["gptme", "GPTCache", "OmAgent"].map((repository, i) =>
        input({
          model: "gpt-4o",
          workItem: `KAN-${40 + i}`,
          repository,
          origin: "scan",
          outcome: SCAN_ONLY,
        }),
      ),
      "2026-12-10",
      0,
    )!.groups[0]!;
    expect(three.from).toEqual({
      repository: null,
      sample: false,
      origin: "scan",
      outcome: SCAN_ONLY,
    });
    expect(fromHeading(three.from!)).toBe(
      "Each row's tag and result, unless the row shows its own:",
    );
    expect(three.models.every((m) => m.fromGroup === "tags")).toBe(true);
    // One row from each: nothing is said once.
    const pair = monthGrid(
      [scan("o1-mini", "KAN-35"), input({ model: "gpt-4o" })],
      "2026-12-10",
      0,
    )!.groups[0]!;
    expect(pair.from).toBeNull();
    expect(pair.models.every((m) => m.fromGroup === "none")).toBe(true);
  });

  it("a release before the date: the ship marker and a calm sentence, with no primary action", () => {
    const planned = input({
      releases: [
        { name: "v2.3", releaseDate: "2027-01-10", released: false },
        { name: "v2.2", releaseDate: "2026-11-01", released: true },
      ],
    });
    const grid = monthGrid([planned], NOV, 0)!;
    expect(grid.groups[0]!.releases).toEqual([
      { month: "2027-01", name: "v2.3", day: "10 Jan" },
    ]);
    expect(grid.groups[0]!.models[0]!.cells["2027-01"]).toEqual([
      { kind: "ship", label: "Ship", day: "v2.3" },
      { kind: "retires", label: "Retires", day: "14 Jan" },
    ]);
    expect(grid.sentence).toBe(
      "Each model with a date has a release that ships before it retires. The first to retire is gpt-4o, on 14 Jan 2027; its switch can ship in v2.3.",
    );
    expect(grid.primary).toBeNull();
    // The grid needs at least 4 months, so a date next month doesn't squeeze it.
    expect(grid.months).toHaveLength(4);
  });

  it("only releases after the date, none read, switch work planned late, or no space: each says what to do", () => {
    const after = input({
      releases: [{ name: "v3", releaseDate: "2027-02-01", released: false }],
    });
    expect(
      monthGrid([after], NOV, 0)!.groups[0]!.models[0]!.step,
    ).toMatchObject({
      text: "No release in KAN ships before 14 Jan 2027. Add one, or ship the switch without a release.",
      urgent: true,
    });
    const unread = input({ releases: null });
    expect(
      monthGrid([unread], NOV, 0)!.groups[0]!.models[0]!.step,
    ).toMatchObject({
      text: "Modelpin couldn't read the releases in KAN, so it can't say if the switch ships in time. Reload the page to try again.",
      urgent: false,
    });
    const late = input({
      releases: [{ name: "v2.3", releaseDate: "2027-01-10", released: false }],
      late: {
        text: "KAN-17, which makes the switch, is planned for v2.4, 6 days after it retires.",
        source: "From the fix version of KAN-17",
      },
    });
    expect(monthGrid([late], NOV, 0)!.groups[0]!.models[0]!.step).toMatchObject(
      {
        text: "KAN-17, which makes the switch, is planned for v2.4, 6 days after it retires. Move it to v2.3 or earlier.",
        urgent: true,
        source: "From the fix version of KAN-17",
      },
    );
    // A failed read of the switch work's plan never reads as switch work planned late.
    const lateUnread = input({
      releases: [{ name: "v2.3", releaseDate: "2027-01-10", released: false }],
      lateUnread: true,
    });
    expect(
      monthGrid([lateUnread], NOV, 0)!.groups[0]!.models[0]!.step,
    ).toMatchObject({
      text: "Modelpin couldn't read when the switch work is planned, so it can't say if it ships in time. Reload the page to try again.",
      urgent: false,
    });
    // No space means no work item yet: inside its 90 days, one should exist; further out, a scan opens it later.
    const nowhere = input({
      space: null,
      releases: null,
      workItem: null,
      releasesLabel: "No space yet",
    });
    const grid = monthGrid([nowhere], NOV, 0)!;
    expect(grid.groups[0]!.label).toBe("No space yet");
    // Why, and what opens one, is said once on the group, so each row's step stays short (design pass, 10 Dec 2026).
    expect(grid.groups[0]!.note).toBe(
      "No work item yet, so no space to plan in: a scan of the model's repository opens its work item within 90 days of the date. Setup, step 7 Health, says if Jira refused one.",
    );
    // The row's "No work item yet." goes: the group's note, on its release row, says it with why.
    expect(grid.groups[0]!.models[0]!.step).toEqual({
      text: "",
      urgent: true,
      link: null,
      source: null,
    });
    expect(
      monthGrid([{ ...nowhere, retiredAt: "2027-05-07" }], NOV, 0)!.groups[0]!
        .models[0]!.step,
    ).toMatchObject({
      text: "Its work item opens within 90 days of the date.",
      urgent: false,
    });
  });

  it("a date beyond 6 months sits in the last month with its full date; no dated model, no grid", () => {
    const far = input({ retiredAt: "2027-09-30" });
    const grid = monthGrid([far], NOV, 0)!;
    expect(grid.months).toHaveLength(6);
    expect(grid.groups[0]!.models[0]!.cells).toEqual({
      "2027-04": [{ kind: "retires", label: "Retires", day: "30 Sep 2027" }],
    });
    expect(monthGrid([], NOV, 3)).toBeNull();
  });

  // Seen on one-atlas-qnon, 18 Nov: a stranger's repository scan led the sentence over the team's own models.
  it("leads with the team's own models, then added ones, the live demo, and a repository scan last", () => {
    const scan = input({
      model: "gpt-3.5-turbo",
      repository: "chatgpt_telegram_bot",
      workItem: "KAN-11",
      origin: "scan",
      retiredAt: "2026-10-23",
    });
    const own = input({
      model: "gpt-4o-mini",
      repository: "billing-bot",
      workItem: "KAN-30",
      origin: null,
      retiredAt: "2027-01-14",
    });
    const grid = monthGrid([scan, live, added, own], NOV, 0)!;
    expect(grid.groups[0]!.models.map((m) => m.model)).toEqual([
      "gpt-4o-mini",
      "gpt-4o",
      "claude-sonnet-4-5-20250929",
      "gpt-3.5-turbo",
    ]);
    expect(grid.sentence.startsWith("gpt-4o-mini retires on 14 Jan 2027")).toBe(
      true,
    );
    expect(grid.primary?.href).toBe("/browse/KAN-30");
    const judge = monthGrid([scan, live], NOV, 0)!;
    expect(judge.primary?.href).toBe("/browse/KAN-18");
  });

  // Review of releases B and C (19 Nov 2026): in January the first screen led with the live demo's model, retired
  // on 30 Nov, over a model the visitor had just scanned or added whose date is still ahead.
  it("in January, a retired live demo leads only when nothing else needs a plan", () => {
    const scan = input({
      model: "gpt-4o-mini",
      repository: "chatgpt_telegram_bot",
      workItem: "KAN-11",
      origin: "scan",
      retiredAt: "2027-01-14",
    });
    const grid = monthGrid([live, scan], "2027-01-08", 0)!;
    expect(grid.sentence.startsWith("gpt-4o-mini retires on 14 Jan 2027")).toBe(
      true,
    );
    expect(grid.primary?.href).toBe("/browse/KAN-11");
    // Alone, it still leads: it's the one that needs a plan.
    expect(monthGrid([live], "2027-01-08", 0)!.primary?.href).toBe(
      "/browse/KAN-18",
    );
    // A team's own retired model still comes first: for a team, that's the emergency.
    const own = input({
      model: "gpt-3.5-turbo",
      repository: "billing-bot",
      workItem: "KAN-30",
      origin: null,
      retiredAt: "2026-10-23",
    });
    expect(monthGrid([live, scan, own], "2027-01-08", 0)!.primary?.href).toBe(
      "/browse/KAN-30",
    );
  });

  it("the calm sentence names the model that retires first, whatever its kind", () => {
    const own = input({
      model: "gpt-4o-mini",
      origin: null,
      workItem: "KAN-30",
      retiredAt: "2027-03-01",
      releases: [{ name: "v2.3", releaseDate: "2027-01-10", released: false }],
    });
    const early = input({
      releases: [{ name: "v2.3", releaseDate: "2027-01-10", released: false }],
    });
    expect(monthGrid([own, early], NOV, 0)!.sentence).toBe(
      "Each model with a date has a release that ships before it retires. The first to retire is gpt-4o, on 14 Jan 2027; its switch can ship in v2.3.",
    );
  });

  it("never says every model has a release when a space's releases couldn't be read", () => {
    const grid = monthGrid([input({ releases: null })], NOV, 0)!;
    expect(grid.sentence).toBe(
      "Modelpin couldn't read the releases in KAN, so it can't say whether gpt-4o's switch ships before 14 Jan 2027. Reload the page to try again.",
    );
    expect(grid.groups[0]!.unread).toBe(true);
  });

  // Code review of release B, 19 Nov 2026 (finding 1): an added model has a space from the start, so the "no space"
  // rule never caught one without a work item, and the grid planned it as if all were well.
  it("inside its 90 days with a space but no work item: says so, and how to get one", () => {
    const v1 = [{ name: "v1", releaseDate: "2026-12-20", released: false }];
    const refused = input({ workItem: null, releases: v1 });
    const grid = monthGrid([refused], NOV, 0)!;
    expect(grid.groups[0]!.models[0]!.step).toEqual({
      text: "It has no work item yet. The daily date check opens it; to open it now, add it again in Add a model your team calls, below.",
      urgent: true,
      link: null,
      source: null,
    });
    expect(grid.sentence).toBe(
      "gpt-4o retires on 14 Jan 2027 with no work item to plan it in.",
    );
    expect(grid.primary).toBeNull();
    // Once retired too.
    expect(
      monthGrid([refused], "2027-01-20", 0)!.groups[0]!.models[0]!.step,
    ).toMatchObject({
      text: "It has no work item yet. The daily date check opens it; to open it now, add it again in Add a model your team calls, below.",
      urgent: true,
    });
    // Anything else that has a space but no work item: Modelpin tried, and Jira refused.
    const scan = input({
      origin: "scan",
      repository: "help-desk",
      workItem: null,
      releases: v1,
    });
    expect(monthGrid([scan], NOV, 0)!.groups[0]!.models[0]!.step).toMatchObject(
      {
        text: "It has no work item yet. Setup, step 7 Health, says if Jira refused one.",
        urgent: true,
      },
    );
    // More than 90 days out, no work item is due yet: the plan stands.
    const far = input({
      workItem: null,
      retiredAt: "2027-03-01",
      releases: [{ name: "v2", releaseDate: "2027-02-01", released: false }],
    });
    expect(monthGrid([far], NOV, 0)!.groups[0]!.models[0]!.step).toEqual({
      text: "Ship the switch in v2 on 1 Feb 2027, 28 days before it retires.",
      urgent: false,
      link: null,
      source: null,
    });
  });

  // Finding 2: a retired model must ship now, whether or not its space's releases could be read.
  it("retired, with the releases unread: still ship now, with its work item as the action", () => {
    const grid = monthGrid([input({ releases: null })], "2027-01-20", 0)!;
    expect(grid.groups[0]!.models[0]!.step).toMatchObject({
      text: "It retired on 14 Jan 2027. Ship the switch now. Modelpin couldn't read the releases in KAN, so it can't name the next one.",
      urgent: true,
    });
    expect(grid.sentence).toBe("gpt-4o retired on 14 Jan 2027.");
    expect(grid.primary).toEqual({
      label: "Plan the switch in KAN-20",
      href: "/browse/KAN-20",
    });
  });

  // Finding 5: the sentence counts models, as the Models table's summary does, not rows.
  it("counts models, not rows: one model in two repositories is one model", () => {
    const a = input({
      origin: null,
      repository: "billing-bot",
      workItem: "KAN-30",
    });
    const b = input({
      origin: null,
      repository: "help-desk",
      workItem: "KAN-31",
    });
    const mini = input({
      model: "gpt-4o-mini",
      origin: null,
      repository: "help-desk",
      workItem: "KAN-32",
    });
    expect(monthGrid([a, b], NOV, 0)!.sentence).toBe(
      "gpt-4o retires on 14 Jan 2027 with no release planned in KAN.",
    );
    expect(
      monthGrid([a, b, mini, { ...mini, repository: "x" }], NOV, 0)!.sentence,
    ).toBe(
      "gpt-4o retires on 14 Jan 2027 with no release planned in KAN. 1 other model needs a plan too.",
    );
  });

  // Finding 4: rows that look alike (one model, two repositories with the same name) still get keys of their own.
  // Audit 21 Nov 2026, E-01: the first screen says what the replacement changes, not only the dates.
  it("carries each model's latest outcome into its row, and none where the input has none", () => {
    const checked = input({
      outcome: { text: "2 regressions", appearance: "removed" },
    });
    const grid = monthGrid([checked, added], "2026-11-21", 0)!;
    const rows = grid.groups.flatMap((g) => g.models);
    expect(rows.map((r) => r.outcome)).toEqual([
      { text: "2 regressions", appearance: "removed" },
      null,
    ]);
  });

  it("gives every group and row a key of its own", () => {
    const first = input({
      origin: null,
      repository: "support-bot",
      workItem: "KAN-1",
    });
    const second = { ...first, workItem: "KAN-2" };
    const nowhere = input({
      space: null,
      releases: null,
      workItem: null,
      releasesLabel: "No space yet",
    });
    const grid = monthGrid(
      [first, second, nowhere, { ...nowhere, sample: true }],
      NOV,
      0,
    )!;
    const groupKeys = grid.groups.map((g) => g.key);
    const rowKeys = grid.groups.flatMap((g) => g.models.map((m) => m.key));
    expect(new Set(groupKeys).size).toBe(groupKeys.length);
    expect(new Set(rowKeys).size).toBe(rowKeys.length);
    expect(rowKeys).toHaveLength(4);
  });
});

// C3, F1 and U8: the live demo's row said "2 regressions" beside "Ship the switch now", while Modelpin's own comment on
// the work item says to review first; and no row ever showed the decision.
describe("the grid's next step after a check", () => {
  const JAN = "2027-01-08";
  const checked = (overrides: Partial<GridInput>) =>
    input({
      ...live,
      workItem: "KAN-2",
      outcome: { text: "2 regressions", appearance: "removed" },
      regressions: 2,
      ...overrides,
    });
  const stepOf = (model: GridInput, today = JAN) =>
    monthGrid([model], today, 0)!.groups[0]!.models[0]!;
  const SHIP_NOW =
    "It retired on 30 Nov 2026 and no release is planned in KAN. Ship the switch now.";

  it("regressions and switch work planned late: the review first, and the late switch still said", () => {
    const row = stepOf(
      checked({
        retiredAt: "2027-03-01",
        releases: [
          { name: "v2.3", releaseDate: "2027-02-10", released: false },
        ],
        late: {
          text: "KAN-17, which makes the switch, is planned for v2.4, 6 days after it retires.",
          source: "From the fix version of KAN-17",
        },
      }),
    );
    expect(row.step).toMatchObject({
      text: "2 regressions to review. Open KAN-2: View evidence, then Record decision. KAN-17, which makes the switch, is planned for v2.4, 6 days after it retires. Move it to v2.3 or earlier.",
      urgent: true,
      source: "From the fix version of KAN-17",
    });
  });

  it("regressions and no decision: review them on the work item, with its real key", () => {
    const row = stepOf(checked({}));
    expect(row.step).toMatchObject({
      text: "2 regressions to review. Open KAN-2: View evidence, then Record decision.",
      urgent: true,
      link: { label: "Open KAN-2", href: "/browse/KAN-2" },
      source: null,
    });
    expect(row.outcome).toEqual({
      text: "2 regressions",
      appearance: "removed",
    });
    expect(row.decision).toBeNull();
    expect(stepOf(checked({ regressions: 1 })).step.text).toBe(
      "1 regression to review. Open KAN-2: View evidence, then Record decision.",
    );
  });

  it("no regression and no decision: the date's step, as before", () => {
    expect(stepOf(checked({ regressions: 0 })).step.text).toBe(SHIP_NOW);
  });

  it("a go leads the date's step, with the date it was recorded and its lozenge", () => {
    const row = stepOf(
      checked({ decision: { decision: "go", on: "2026-12-03" } }),
    );
    expect(row.step.text).toBe(`Go recorded on 3 Dec 2026. ${SHIP_NOW}`);
    expect(row.decision).toEqual({ text: "Go", appearance: "success" });
    // Before the date, the go leads the release step.
    const before = stepOf(
      checked({
        decision: { decision: "go", on: "2026-11-20" },
        releases: [
          { name: "v2.3", releaseDate: "2026-11-27", released: false },
        ],
      }),
      "2026-11-21",
    );
    expect(before.step.text).toBe(
      "Go recorded on 20 Nov 2026. Ship the switch in v2.3 on 27 Nov 2026, 3 days before it retires.",
    );
  });

  it("a no-go sends the team back to testing", () => {
    const row = stepOf(
      checked({ decision: { decision: "no-go", on: "2026-12-03" } }),
    );
    expect(row.step).toMatchObject({
      text: "No-go recorded on 3 Dec 2026. Try another replacement or prompt.",
      urgent: true,
      source: null,
    });
    expect(row.decision).toEqual({ text: "No-go", appearance: "removed" });
  });

  it("a pin says when, then the date's step", () => {
    const pinned = input({
      origin: null,
      repository: "support-bot",
      workItem: "SUP-6",
      space: "SUP",
      retiredAt: "2027-04-01",
      releases: [{ name: "v2.3", releaseDate: "2027-03-15", released: false }],
      releasesLabel: "Releases in SUP",
      regressions: 3,
      decision: { decision: "pin", on: "2026-11-21" },
    });
    const row = stepOf(pinned, "2026-11-26");
    expect(row.step.text).toBe(
      "Pinned on 21 Nov 2026. Ship the switch in v2.3 on 15 Mar 2027, 17 days before it retires.",
    );
    expect(row.decision).toEqual({ text: "Pin", appearance: "default" });
    // From the date on, the pin no longer holds, and the step says so.
    expect(stepOf(pinned, "2027-04-02").step.text).toMatch(
      /^Pinned on 21 Nov 2026, before it retired\. It retired on 1 Apr 2027/,
    );
  });

  it("leaves a repository scan's row, an added model's and one without a work item as they were", () => {
    for (const origin of ["scan", "added"] as const) {
      const row = input({ origin, regressions: 2 });
      expect(stepOf(row).step.text).toBe(stepOf(input({ origin })).step.text);
    }
    expect(stepOf(checked({ workItem: null })).step.text).toBe(
      "It has no work item yet. Setup, step 7 Health, says if Jira refused one.",
    );
  });

  it("the date check and the release watch, which pass no check, keep the date's step", () => {
    const { regressions: _r, outcome: _o, ...dateOnly } = checked({});
    expect(nextStepText(dateOnly, JAN)).toBe(SHIP_NOW);
  });

  // Review of 3.21.0: an Unmeasurable or Error check passed 0 regressions, so its row said "Ship the switch now" beside
  // "Couldn't measure". Nothing was measured, so the step never says ship (the project's rules: show what was not measured).
  it("a check that measured nothing sends the team to the work item, never to ship", () => {
    for (const outcome of [
      { text: "Couldn't measure", appearance: "moved" },
      { text: "No result", appearance: "default" },
    ] as const) {
      const row = stepOf(checked({ outcome, regressions: 0, measured: false }));
      expect(row.step).toMatchObject({
        text: "The latest check measured nothing. Open KAN-2 to see why.",
        urgent: true,
        link: { label: "Open KAN-2", href: "/browse/KAN-2" },
        source: null,
      });
      expect(row.step.text).not.toContain("Ship");
      expect(row.outcome).toEqual(outcome);
    }
    // A decision recorded on it still leads.
    expect(
      stepOf(
        checked({
          regressions: 0,
          measured: false,
          decision: { decision: "go", on: "2026-12-03" },
        }),
      ).step.text,
    ).toBe(`Go recorded on 3 Dec 2026. ${SHIP_NOW}`);
  });

  // C3, U8, second half (review of 3.21.0): the row said "2 regressions to review" while the tab's sentence and
  // button above it followed the date alone ("Plan the switch in KAN-2").
  it("the tab's sentence and button follow the lead model's check", () => {
    const grid = (model: GridInput, today = JAN) =>
      monthGrid([model], today, 0)!;
    const regressed = grid(checked({}));
    expect(regressed.sentence).toBe(
      "claude-sonnet-4-5-20250929 retired on 30 Nov 2026 with no release planned in KAN. Its latest check found 2 regressions to review.",
    );
    expect(regressed.primary).toEqual({
      label: "Review the regressions in KAN-2",
      href: "/browse/KAN-2",
    });
    const unmeasured = grid(checked({ regressions: 0, measured: false }));
    expect(unmeasured.sentence).toBe(
      "claude-sonnet-4-5-20250929 retired on 30 Nov 2026 with no release planned in KAN. Its latest check measured nothing.",
    );
    expect(unmeasured.primary).toEqual({
      label: "See why in KAN-2",
      href: "/browse/KAN-2",
    });
    // A clean check, or a decision on the regressions, leaves the date's sentence and button.
    for (const model of [
      checked({ regressions: 0, measured: true }),
      checked({ decision: { decision: "go", on: "2026-12-03" } }),
    ]) {
      const g = grid(model);
      expect(g.sentence).toBe(
        "claude-sonnet-4-5-20250929 retired on 30 Nov 2026 with no release planned in KAN.",
      );
      expect(g.primary?.label).toBe("Plan the switch in KAN-2");
    }
    // Regressions with no decision need a plan before the date is close: a release that ships in time doesn't hide them.
    const early = grid(
      checked({
        retiredAt: "2027-06-30",
        releases: [
          { name: "v3.0", releaseDate: "2027-06-01", released: false },
        ],
      }),
    );
    expect(early.sentence).toBe(
      "claude-sonnet-4-5-20250929 retires on 30 Jun 2027. Its latest check found 2 regressions to review.",
    );
    expect(early.primary?.label).toBe("Review the regressions in KAN-2");
    // One regression, one word (development check of 3.23.0, the sample's "1 regression").
    expect(grid(checked({ regressions: 1 })).primary?.label).toBe(
      "Review the regression in KAN-2",
    );
  });
});

// C3, F4: on a new space the grid can't show a switch planned against a release, so it says where to see one.
describe("the grid with no upcoming release", () => {
  it("names the team's spaces with none, never the sample's", () => {
    const grid = monthGrid([live, added, sample], NOV, 0)!;
    expect(grid.releaseHint).toBe(
      "KAN has no upcoming release, so Modelpin can't name the one that must carry the switch. The sample shows a switch planned against two releases, with Move.",
    );
    // Past and released versions don't count as upcoming.
    expect(
      monthGrid(
        [
          input({
            releases: [
              { name: "v1", releaseDate: "2026-10-01", released: false },
              { name: "v2", releaseDate: "2026-12-01", released: true },
            ],
          }),
        ],
        NOV,
        0,
      )!.releaseHint,
    ).toMatch(/^KAN has no upcoming release/);
  });

  it("is null when every space has one, or its releases couldn't be read", () => {
    const planned = input({
      releases: [{ name: "v2.3", releaseDate: "2027-03-15", released: false }],
    });
    expect(monthGrid([planned, sample], NOV, 0)!.releaseHint).toBeNull();
    expect(
      monthGrid([input({ releases: null })], NOV, 0)!.releaseHint,
    ).toBeNull();
    expect(
      monthGrid(
        [input({ space: null, releases: null, workItem: null })],
        NOV,
        0,
      )!.releaseHint,
    ).toBeNull();
  });

  it("names several spaces in one line", () => {
    expect(noReleaseHint(["KAN", "SUP", "OPS"])).toBe(
      "KAN, SUP and OPS have no upcoming releases, so Modelpin can't name the ones that must carry the switches. The sample shows a switch planned against two releases, with Move.",
    );
    expect(noReleaseHint([])).toBeNull();
  });
});

// The grid comes with the Models table's own read: the same rows, releases and owners, no extra Jira call.
describe("the grid on the Retiring models tab", () => {
  const row = (overrides: Partial<MigrationRow>): MigrationRow => ({
    repoKey: "added:KAN",
    currentModel: "gpt-4o",
    state: "watching",
    sample: false,
    updatedAt: 1,
    issueKey: "KAN-20",
    projectKey: "KAN",
    vendorStatus: "deprecated",
    registryKnown: true,
    retiredAt: "2027-01-14",
    ...overrides,
  });

  it("holds the dated models, planned against the releases the table read; undated ones are counted", async () => {
    const reads: string[] = [];
    const view = await loadRetiring(
      {
        migrations: async () => [
          row({}),
          row({
            currentModel: "gpt-5.6-sol",
            retiredAt: undefined,
            issueKey: undefined,
          }),
          row({
            currentModel: "old-model",
            state: "resolved",
            issueKey: "KAN-2",
          }),
        ],
        visibleIssues: async (k) => new Map(k.map((x) => [x, x])),
        isAdmin: async () => true,
        releases: async (key) => {
          reads.push(key);
          return [{ name: "v2.3", releaseDate: "2027-01-10", released: false }];
        },
        owner: async () => null,
        nowMs: () => Date.parse(`${NOV}T12:00:00Z`),
      },
      false,
      NOV,
    );
    expect(reads).toEqual(["KAN"]);
    expect(view.grid).toMatchObject({
      undated: 1,
      sentence:
        "Each model with a date has a release that ships before it retires. The first to retire is gpt-4o, on 14 Jan 2027; its switch can ship in v2.3.",
      groups: [
        {
          label: "Releases in KAN",
          releases: [{ month: "2027-01", name: "v2.3", day: "10 Jan" }],
          models: [{ model: "gpt-4o", repository: "Added by a Jira admin" }],
        },
      ],
    });
  });

  // Design pass, 6 Dec 2026 (C1): who acts is on the first screen, with the source the Models table's Owner cell shows.
  it("carries each model's owner and its source into the grid, as the table's row has them", async () => {
    const view = await loadRetiring(
      {
        migrations: async () => [
          row({}),
          row({ repoKey: "bitbucket:acme/support-bot", currentModel: "o3" }),
          row({
            currentModel: "gpt-4.1",
            issueKey: undefined,
            projectKey: undefined,
          }),
        ],
        visibleIssues: async (k) => new Map(k.map((x) => [x, x])),
        isAdmin: async () => true,
        releases: async () => [],
        owner: async (_project, component) =>
          component
            ? { accountId: "lead-c", source: "component" }
            : { accountId: "lead-p", source: "project" },
        nowMs: () => Date.parse(`${NOV}T12:00:00Z`),
      },
      false,
      NOV,
    );
    const models = view.grid!.groups.flatMap((g) => g.models);
    const byModel = new Map(models.map((m) => [m.model, m.owner]));
    expect(byModel.get("gpt-4o")).toEqual({
      accountId: "lead-p",
      source: "Space lead of KAN",
    });
    expect(byModel.get("o3")).toEqual({
      accountId: "lead-c",
      source: "Component lead of support-bot",
    });
    // No space yet, so no lead was looked for.
    expect(byModel.get("gpt-4.1")).toBeNull();
    for (const r of view.rows)
      if (byModel.has(r.model)) expect(byModel.get(r.model)).toEqual(r.owner);
  });

  // Code review of release B, 19 Nov 2026 (finding 5): "21 other models have no retirement date" counted rows.
  it("counts undated models, not rows", async () => {
    const view = await loadRetiring(
      {
        migrations: async () => [
          row({}),
          row({
            repoKey: "github:acme/help-desk",
            currentModel: "gpt-5.6-sol",
            retiredAt: undefined,
            issueKey: undefined,
          }),
          row({
            repoKey: "github:acme/billing-bot",
            currentModel: "gpt-5.6-sol",
            retiredAt: undefined,
            issueKey: undefined,
          }),
        ],
        visibleIssues: async (k) => new Map(k.map((x) => [x, x])),
        isAdmin: async () => true,
        releases: async () => [],
        owner: async () => null,
        nowMs: () => Date.parse(`${NOV}T12:00:00Z`),
      },
      false,
      NOV,
    );
    expect(view.grid?.undated).toBe(1);
  });

  it("a failed read of the switch work's plan is said as such, never as switch work planned late", async () => {
    const view = await loadRetiring(
      {
        migrations: async () => [row({})],
        visibleIssues: async (k) => new Map(k.map((x) => [x, x])),
        isAdmin: async () => true,
        releases: async () => [
          { name: "v2.3", releaseDate: "2027-01-10", released: false },
        ],
        owner: async () => null,
        lateSwitch: async () => {
          throw new Error("Jira didn't answer");
        },
        nowMs: () => Date.parse(`${NOV}T12:00:00Z`),
      },
      false,
      NOV,
    );
    expect(view.grid!.groups[0]!.models[0]!.step).toMatchObject({
      text: "Modelpin couldn't read when the switch work is planned, so it can't say if it ships in time. Reload the page to try again.",
      urgent: false,
    });
    expect(view.grid!.sentence).toBe(
      "Modelpin couldn't read when gpt-4o's switch work is planned, so it can't say whether it ships before 14 Jan 2027. Reload the page to try again.",
    );
    // The table keeps its own wording for the same failure.
    expect(view.rows[0]!.late?.text).toBe(
      "Modelpin couldn't read when the switch work is planned.",
    );
  });

  it("is null with no dated model", async () => {
    const view = await loadRetiring(
      {
        migrations: async () => [],
        visibleIssues: async () => new Map(),
        isAdmin: async () => true,
        releases: async () => [],
        owner: async () => null,
        nowMs: () => Date.parse(`${NOV}T12:00:00Z`),
      },
      false,
      NOV,
    );
    expect(view.grid).toBeNull();
  });
});

// C3, F1: one decision read per row whose latest check can carry one; the grid and the table follow it.
describe("the Retiring models tab and recorded decisions", () => {
  const RUN = "a".repeat(64);
  const liveRow: MigrationRow = {
    repoKey: LIVE_DEMO_REPO,
    currentModel: LIVE_DEMO_MODEL,
    state: "regression",
    sample: false,
    updatedAt: 1,
    issueKey: "KAN-2",
    projectKey: "KAN",
    vendorStatus: "deprecated",
    registryKnown: true,
    retiredAt: "2026-11-30",
    latestRunKey: RUN,
    latestRegressions: 2,
  };
  const record = (overrides: Partial<DecisionRecord>): DecisionRecord => ({
    decision: "go",
    at: Date.parse("2026-12-03T10:00:00Z"),
    runKey: RUN,
    fromModel: LIVE_DEMO_MODEL,
    toModel: "claude-sonnet-5-5",
    commentId: "10001",
    ...overrides,
  });
  const ports = (
    rows: MigrationRow[],
    decision: RetiringPorts["decision"],
  ): RetiringPorts => ({
    migrations: async () => rows,
    visibleIssues: async (k) => new Map(k.map((x) => [x, x])),
    isAdmin: async () => true,
    releases: async () => [],
    owner: async () => null,
    decision,
    nowMs: () => Date.parse("2027-01-08T12:00:00Z"),
  });

  it("reads each checked row's decision once, by its migration id, and shows it", async () => {
    const reads: string[] = [];
    const view = await loadRetiring(
      ports(
        [
          liveRow,
          // No check yet, a repository scan and an added model: nothing to read.
          {
            ...liveRow,
            currentModel: "gpt-4o",
            state: "watching",
            latestRunKey: undefined,
          },
          {
            ...liveRow,
            repoKey: "github:acme/bot",
            scan: true,
            issueKey: "KAN-5",
          },
          { ...liveRow, repoKey: "added:KAN", issueKey: "KAN-6" },
        ],
        async (id) => {
          reads.push(id);
          return record({});
        },
      ),
      false,
      "2027-01-08",
    );
    expect(reads).toEqual([keys.migrationId(LIVE_DEMO_REPO, LIVE_DEMO_MODEL)]);
    const row = view.rows.find((r) => r.workItem === "KAN-2")!;
    expect(row.decision).toEqual({ text: "Go", appearance: "success" });
    const model = view
      .grid!.groups.flatMap((g) => g.models)
      .find((m) => m.origin === "live")!;
    expect(model.decision).toEqual({ text: "Go", appearance: "success" });
    expect(model.step.text).toBe(
      "Go recorded on 3 Dec 2026. It retired on 30 Nov 2026 and no release is planned in KAN. Ship the switch now.",
    );
  });

  it("with no decision, one on an older check, or a read that failed: review the regressions", async () => {
    const reads: RetiringPorts["decision"][] = [
      async () => null,
      async () => record({ runKey: "b".repeat(64) }),
      async () => {
        throw new Error("KVS busy");
      },
    ];
    for (const decision of reads) {
      const view = await loadRetiring(
        ports([liveRow], decision),
        false,
        "2027-01-08",
      );
      expect(view.rows[0]!.decision).toBeNull();
      expect(view.grid!.groups[0]!.models[0]!.step.text).toBe(
        "2 regressions to review. Open KAN-2: View evidence, then Record decision.",
      );
    }
  });

  // Development check of 3.21.0, 27 Nov 2026 00:15 IST: a No-go recorded then read "recorded on 27 Nov 2026" in the
  // work item's box (the viewer's day) and "No-go recorded on 26 Nov 2026" in the grid (UTC's).
  it("dates a decision on the viewer's calendar, as the work item's box does", async () => {
    const lateUtc = async () =>
      record({ decision: "no-go", at: Date.parse("2026-11-26T18:45:00Z") });
    const step = async (offset?: number) =>
      (
        await loadRetiring(
          ports([liveRow], lateUtc),
          false,
          "2026-11-27",
          offset,
        )
      ).grid!.groups[0]!.models[0]!.step.text;
    expect(await step(-330)).toBe(
      "No-go recorded on 27 Nov 2026. Try another replacement or prompt.",
    );
    expect(await step()).toBe(
      "No-go recorded on 26 Nov 2026. Try another replacement or prompt.",
    );
    expect(await step(300)).toBe(
      "No-go recorded on 26 Nov 2026. Try another replacement or prompt.",
    );
  });

  it("reads a sample row's decision under the sample's own id", async () => {
    const reads: string[] = [];
    const repoKey = "bitbucket:modelpin-demo/support-bot";
    await loadRetiring(
      ports([{ ...liveRow, sample: true, repoKey }], async (id) => {
        reads.push(id);
        return null;
      }),
      false,
      "2027-01-08",
    );
    expect(reads).toEqual([keys.migrationId(repoKey, LIVE_DEMO_MODEL, true)]);
  });
});
