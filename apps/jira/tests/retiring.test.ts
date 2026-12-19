import { describe, expect, it } from "vitest";
import type { MigrationRow } from "../src/domain/migration";
import { foldUnlisted } from "../src/domain/unlisted";
import {
  leftText,
  loadRetiring,
  retiringSummary,
  type RetiringPorts,
} from "../src/domain/retiring";

const TODAY = "2026-11-10";
const NOW = Date.parse(`${TODAY}T12:00:00Z`);

function row(overrides: Partial<MigrationRow>): MigrationRow {
  return {
    repoKey: "bitbucket:modelpin-demo/support-bot",
    currentModel: "gpt-5.1-2025-11-13",
    state: "regression",
    sample: false,
    updatedAt: 1,
    issueKey: "SUP-6",
    projectKey: "SUP",
    vendorStatus: "deprecated",
    registryKnown: true,
    retiredAt: "2027-04-01",
    successor: "gpt-6-sol",
    sourceUrl: "https://developers.openai.com/api/docs/deprecations",
    latestRegressions: 3,
    ...overrides,
  };
}

function ports(
  rows: MigrationRow[],
  options: {
    visible?: string[];
    admin?: boolean;
    moved?: Record<string, string>;
  } = {},
): RetiringPorts & { releaseReads: string[] } {
  const releaseReads: string[] = [];
  return {
    releaseReads,
    migrations: async () => rows,
    visibleIssues: async (keys) =>
      new Map(
        keys
          .filter((k) => (options.visible ?? keys).includes(k))
          .map((k) => [k, options.moved?.[k] ?? k]),
      ),
    isAdmin: async () => options.admin ?? false,
    releases: async (projectKey) => {
      releaseReads.push(projectKey);
      return [
        { name: "v2.3", releaseDate: "2027-03-15", released: false },
        { name: "v2.4", releaseDate: "2027-04-20", released: false },
      ];
    },
    owner: async () => ({ accountId: "712020:lead", source: "component" }),
    nowMs: () => NOW,
  };
}

describe("Retiring models", () => {
  it("lists a model with its retirement, the release that must carry the switch, its owner and work item", async () => {
    const view = await loadRetiring(ports([row({})]), false, TODAY);
    expect(view.rows).toEqual([
      {
        model: "gpt-5.1-2025-11-13",
        status: { text: "Deprecated", appearance: "moved" },
        successor: "gpt-6-sol",
        repository: "support-bot",
        sample: false,
        origin: null,
        retires: "1 Apr 2027",
        left: "142 days left",
        retiresNote: null,
        daysLeft: 142,
        vendorPage: {
          href: "https://developers.openai.com/api/docs/deprecations",
          text: "OpenAI deprecations page",
        },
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
      },
    ]);
    expect(view.summary).toBe(
      "The next model to retire is gpt-5.1-2025-11-13, on 1 Apr 2027: 142 days left. None retires in the next 90 days.",
    );
  });

  it("shows only migrations whose work item the viewer can browse; one without a work item to admins only", async () => {
    const rows = [
      row({}),
      row({ currentModel: "o3-2025-04-16", issueKey: "OPS-1" }),
      row({ currentModel: "gpt-4o", issueKey: undefined }),
    ];
    const viewer = await loadRetiring(
      ports(rows, { visible: ["SUP-6"] }),
      false,
      TODAY,
    );
    expect(viewer.rows.map((r) => r.model)).toEqual(["gpt-5.1-2025-11-13"]);
    const admin = await loadRetiring(
      ports(rows, { visible: ["SUP-6"], admin: true }),
      false,
      TODAY,
    );
    // Same retirement date, so by model name.
    expect(admin.rows.map((r) => r.model)).toEqual([
      "gpt-4o",
      "gpt-5.1-2025-11-13",
    ]);
  });

  it("says when the owner couldn't be read instead of claiming there is none", async () => {
    const p = ports([row({})]);
    p.owner = async () => {
      throw new Error("429");
    };
    const view = await loadRetiring(p, false, TODAY);
    expect([view.rows[0]?.owner, view.rows[0]?.ownerNote]).toEqual([
      null,
      "Couldn't read the owner",
    ]);
    expect(view.capped).toBe(false);
  });

  it("hides resolved migrations until asked, and counts them", async () => {
    const rows = [
      row({}),
      row({ currentModel: "gpt-4o", issueKey: "SUP-5", state: "resolved" }),
    ];
    const hidden = await loadRetiring(ports(rows), false, TODAY);
    expect(hidden.rows).toHaveLength(1);
    expect(hidden.hiddenResolved).toBe(1);
    const shown = await loadRetiring(ports(rows), true, TODAY);
    expect(shown.rows.map((r) => r.outcome.text)).toContain("No longer used");
  });

  it("labels a live check's rows and a repository scan's, apart from the site's own and the sample's", async () => {
    const view = await loadRetiring(
      ports([
        row({ currentModel: "own" }),
        row({ currentModel: "sampled", sample: true, issueKey: "SUP-12" }),
        row({
          currentModel: "live",
          repoKey: "github:samarthputhraya/support-bot",
        }),
        row({ currentModel: "scanned", repoKey: "github:acme/x", scan: true }),
      ]),
      false,
      TODAY,
    );
    expect(
      Object.fromEntries(view.rows.map((r) => [r.model, r.origin])),
    ).toEqual({ own: null, sampled: null, live: "live", scanned: "scan" });
  });

  it("says Retired, not Deprecated, once the retirement date has passed (Gate 2 follow-up, 15 Nov 2026)", async () => {
    const view = await loadRetiring(
      ports([
        row({
          currentModel: "gone",
          retiredAt: "2026-10-23",
          vendorStatus: "deprecated",
        }),
        row({
          currentModel: "soon",
          retiredAt: "2027-04-01",
          vendorStatus: "deprecated",
        }),
        row({
          currentModel: "today",
          retiredAt: TODAY,
          vendorStatus: "deprecated",
        }),
      ]),
      false,
      TODAY,
    );
    expect(
      Object.fromEntries(view.rows.map((r) => [r.model, r.status.text])),
    ).toEqual({ gone: "Retired", soon: "Deprecated", today: "Retired" });
  });

  it("says a repository scan's row is a scan only, since no check ever reaches it", async () => {
    const view = await loadRetiring(
      ports([
        row({ currentModel: "own", state: "watching" }),
        row({
          currentModel: "scanned",
          repoKey: "github:acme/x",
          scan: true,
          state: "watching",
        }),
      ]),
      false,
      TODAY,
    );
    expect(
      Object.fromEntries(view.rows.map((r) => [r.model, r.outcome])),
    ).toEqual({
      own: { text: "Not checked yet", appearance: "new" },
      scanned: { text: "Scan only", appearance: "default" },
    });
  });

  it("uses the example releases for sample rows, and reads each space's releases once", async () => {
    const p = ports([
      row({ sample: true, issueKey: "SUP-12" }),
      row({ currentModel: "a" }),
      row({ currentModel: "b" }),
    ]);
    const view = await loadRetiring(p, false, TODAY);
    const sample = view.rows.find((r) => r.sample);
    expect([sample?.mustShip, sample?.mustShipSource]).toEqual([
      "v2.3 on 15 Mar 2027",
      "From the sample's example releases",
    ]);
    expect(p.releaseReads).toEqual(["SUP"]);
  });

  it("uses only the releases the sample created in the space, by id, once its load made them", async () => {
    const p = ports([row({ sample: true, issueKey: "SUP-12" })]);
    p.releases = async () => [
      { id: "10100", name: "v2.9", releaseDate: "2027-03-30", released: false },
      {
        id: "20100",
        name: "[Sample] v2.3",
        releaseDate: "2027-03-15",
        released: false,
      },
      {
        id: "20101",
        name: "[Sample] v2.4",
        releaseDate: "2027-04-20",
        released: false,
      },
    ];
    p.storedKeys = async () => ({
      sample: true,
      releaseIds: ["20100", "20101"],
    });
    const view = await loadRetiring(p, false, TODAY);
    expect([view.rows[0]?.mustShip, view.rows[0]?.mustShipSource]).toEqual([
      "[Sample] v2.3 on 15 Mar 2027",
      "From the sample's releases in SUP",
    ]);
  });

  it("never reads the sample's releases as a real row's", async () => {
    const p = ports([row({})]);
    p.releases = async () => [
      { id: "10100", name: "v2.3", releaseDate: "2027-03-15", released: false },
      {
        id: "20100",
        name: "[Sample] v2.3",
        releaseDate: "2027-03-20",
        released: false,
        sample: true,
      },
    ];
    const view = await loadRetiring(p, false, TODAY);
    expect(view.rows[0]?.mustShip).toBe("v2.3 on 15 Mar 2027");
  });

  it("keeps a migration whose work item moved to another space, under its new key", async () => {
    const view = await loadRetiring(
      ports([row({})], { moved: { "SUP-6": "OPS-12" } }),
      false,
      TODAY,
    );
    expect(view.rows.map((r) => r.workItem)).toEqual(["OPS-12"]);
  });

  it("names switch work planned after the retirement, with its source, only for rows with a date ahead", async () => {
    const p = ports([row({}), row({ retiredAt: "2026-10-01" })]);
    const asked: string[] = [];
    p.lateSwitch = async (r) => {
      asked.push(r.retiredAt ?? "");
      return {
        text: "SUP-4, which makes the switch, is planned for v2.4, 19 days after it retires.",
        source: "From the fix version of SUP-4",
      };
    };
    const view = await loadRetiring(p, false, TODAY);
    expect(view.rows.find((r) => r.retires === "1 Apr 2027")?.late).toEqual({
      text: "SUP-4, which makes the switch, is planned for v2.4, 19 days after it retires.",
      source: "From the fix version of SUP-4",
    });
    // An already-retired model isn't asked about: there's no release left to move the switch into.
    expect(asked).toEqual(["2027-04-01"]);
    // A failed read says so instead of reading as "no risk" (audit 16 Nov 2026, D5-5); the row stays.
    p.lateSwitch = async () => {
      throw new Error("boom");
    };
    const failed = await loadRetiring(p, false, TODAY);
    expect(failed.rows.find((r) => r.retires === "1 Apr 2027")?.late).toEqual({
      text: "Modelpin couldn't read when the switch work is planned.",
      source: "Jira didn't answer. Reload the page to try again.",
    });
    expect(
      failed.rows.find((r) => r.retires !== "1 Apr 2027")?.late,
    ).toBeNull();
  });

  // Audit 16 Nov 2026 (QUALITY_REVIEW_4, M-6): from 30 Nov the live demo's row read "No release before it retires"
  // for a model that had already retired, for every judge in January.
  it("names the next release for a model that has already retired, never 'before it retires'", async () => {
    const p = ports([row({ retiredAt: "2026-10-01" })]);
    p.releases = async () => [
      { id: "1", name: "v2.2", releaseDate: "2026-09-01", released: true },
      { id: "2", name: "v2.3", releaseDate: "2027-03-15", released: false },
      { id: "3", name: "v2.4", releaseDate: "2027-04-20", released: false },
    ];
    const view = await loadRetiring(p, false, TODAY);
    expect([view.rows[0]?.mustShip, view.rows[0]?.mustShipSource]).toEqual([
      "Already retired: next release v2.3 on 15 Mar 2027",
      "From SUP releases",
    ]);
    const empty = ports([row({ retiredAt: "2026-10-01" })]);
    empty.releases = async () => [];
    const none = await loadRetiring(empty, false, TODAY);
    expect([none.rows[0]?.mustShip, none.rows[0]?.mustShipSource]).toEqual([
      "Already retired: no release planned",
      "From SUP releases",
    ]);
  });

  it("tells a space that plans no releases apart from one whose releases all come too late", async () => {
    const p = ports([row({ retiredAt: "2027-01-10" })]);
    p.releases = async () => [];
    const view = await loadRetiring(p, false, TODAY);
    expect([view.rows[0]?.mustShip, view.rows[0]?.mustShipSource]).toEqual([
      "No release planned",
      "From SUP releases",
    ]);
  });

  it("treats the retirement day itself as retired, as the status does", async () => {
    const p = ports([row({ retiredAt: TODAY })]);
    p.releases = async () => [
      { id: "2", name: "v2.3", releaseDate: "2027-03-15", released: false },
    ];
    const view = await loadRetiring(p, false, TODAY);
    expect(view.rows[0]?.mustShip).toBe(
      "Already retired: next release v2.3 on 15 Mar 2027",
    );
  });

  it("says why there's no release: none before retirement, no space, or releases that couldn't be read", async () => {
    const early = ports([row({ retiredAt: "2027-01-10" })]);
    const none = await loadRetiring(early, false, TODAY);
    expect([none.rows[0]?.mustShip, none.rows[0]?.mustShipSource]).toEqual([
      "No release before it retires",
      "From SUP releases",
    ]);
    const unmapped = await loadRetiring(
      ports([row({ projectKey: undefined })], { admin: true }),
      false,
      TODAY,
    );
    expect([
      unmapped.rows[0]?.mustShip,
      unmapped.rows[0]?.mustShipSource,
      unmapped.rows[0]?.owner,
      unmapped.rows[0]?.ownerNote,
    ]).toEqual(["No space mapped", null, null, "No space yet"]);
    const unreadable = ports([row({})]);
    unreadable.releases = async () => null;
    const failed = await loadRetiring(unreadable, false, TODAY);
    expect([failed.rows[0]?.mustShip, failed.rows[0]?.mustShipSource]).toEqual([
      "Releases couldn't be read",
      null,
    ]);
  });

  // Fresh-site test, 15 Nov 2026: one scan's 4 IDs that aren't in the registry filled the table with "Not known", "No
  // space yet" and "No work item yet". They fold behind a toggle; one with a work item (a check's, say) stays.
  it("folds models the registry doesn't list and nobody opened a work item for, and counts them", async () => {
    const view = await loadRetiring(
      ports(
        [
          row({}),
          row({
            currentModel: "anthropic/claude-opus-4.8",
            registryKnown: false,
            vendorStatus: undefined,
            retiredAt: undefined,
            issueKey: undefined,
            projectKey: undefined,
            scan: true,
          }),
          row({
            currentModel: "my-finetune",
            registryKnown: false,
            vendorStatus: undefined,
            retiredAt: undefined,
            issueKey: "SUP-7",
          }),
        ],
        { admin: true },
      ),
      false,
      TODAY,
    );
    const folded = foldUnlisted(view.rows, false);
    expect(folded.rows.map((r) => r.model)).toEqual([
      "gpt-5.1-2025-11-13",
      "my-finetune",
    ]);
    expect(folded.hidden).toBe(1);
    expect(foldUnlisted(view.rows, true)).toEqual({
      rows: view.rows,
      hidden: 0,
    });
  });

  it("says when a model isn't in the registry or has no date, and sorts dated ones first", async () => {
    const view = await loadRetiring(
      ports([
        row({
          currentModel: "my-finetune",
          registryKnown: false,
          vendorStatus: undefined,
          retiredAt: undefined,
          issueKey: "SUP-7",
        }),
        row({}),
      ]),
      false,
      TODAY,
    );
    expect(
      view.rows.map((r) => [r.model, r.status.text, r.left, r.retiresNote]),
    ).toEqual([
      ["gpt-5.1-2025-11-13", "Deprecated", "142 days left", null],
      [
        "my-finetune",
        "Not in registry",
        "Not known",
        "Modelpin's registry doesn't list this model, so it can't tell when it retires.",
      ],
    ]);
    // The summary places the dated model and says the other has no known date (14 Nov 2026).
    expect(view.summary).toBe(
      "The next model to retire is gpt-5.1-2025-11-13, on 1 Apr 2027: 142 days left. None retires in the next 90 days. Another model has no known retirement date.",
    );
    // A model the registry knows but without a published date says just that.
    const undated = await loadRetiring(
      ports([row({ retiredAt: undefined, vendorStatus: "active" })]),
      false,
      TODAY,
    );
    expect([
      undated.rows[0]?.left,
      undated.rows[0]?.retiresNote,
      undated.rows[0]?.mustShip,
    ]).toEqual(["No date published", null, "—"]);
    expect(undated.summary).toBe(
      "The only model Modelpin tracks has no known retirement date.",
    );
    // Retired in the registry without a date: counted as retired, from the row's status.
    const retired = await loadRetiring(
      ports([row({ retiredAt: undefined, vendorStatus: "retired" })]),
      false,
      TODAY,
    );
    expect(retired.summary).toBe("1 model has already retired.");
  });

  // Audit 16 Nov 2026 (D3-5): on the retirement day the status said Retired and the days column "Retires today".
  it("counts the retirement day as retired, in the summary and the days column", () => {
    expect(retiringSummary([{ model: "m", retiredAt: TODAY }], NOW)).toBe(
      "1 model has already retired.",
    );
    expect(leftText(TODAY, NOW, true)).toBe("Retired today");
    expect(leftText("2026-11-11", NOW, true)).toBe("1 day left");
  });

  it("summarises retired models first, then the next 30 and 90 days", () => {
    const at = (retiredAt: string) => ({ model: "m", retiredAt });
    expect(retiringSummary([at("2026-11-01")], NOW)).toBe(
      "1 model has already retired.",
    );
    expect(
      retiringSummary(
        [
          { model: "a", retiredAt: "2026-11-20" },
          { model: "b", retiredAt: "2026-11-30" },
          { model: "c", retiredAt: "2027-01-20" },
        ],
        NOW,
      ),
    ).toBe("2 models retire in the next 30 days, and 1 more within 90 days.");
    expect(retiringSummary([at("2027-01-20")], NOW)).toBe(
      "No model retires in the next 30 days. 1 retires within 90 days.",
    );
    expect(retiringSummary([], NOW)).toBe(
      "No model Modelpin tracks retires in the next 90 days.",
    );
  });

  it("says how many models have no known date, never that they don't retire soon", () => {
    // "Not known" (the registry doesn't list it) and "No date published" both reach the summary without a date.
    const none = (model: string) => ({ model, retiredAt: undefined });
    expect(retiringSummary([none("m")], NOW)).toBe(
      "The only model Modelpin tracks has no known retirement date.",
    );
    expect(retiringSummary([none("m"), none("n"), none("m")], NOW)).toBe(
      "The 2 models Modelpin tracks have no known retirement date.",
    );
    expect(
      retiringSummary(
        [{ model: "a", retiredAt: "2026-11-30" }, none("gpt-6-sol")],
        NOW,
      ),
    ).toBe(
      "1 model retires in the next 30 days. Another model has no known retirement date.",
    );
    expect(
      retiringSummary(
        [
          { model: "gpt-5.1-2025-11-13", retiredAt: "2027-04-01" },
          none("x"),
          none("y"),
        ],
        NOW,
      ),
    ).toBe(
      "The next model to retire is gpt-5.1-2025-11-13, on 1 Apr 2027: 142 days left. None retires in the next 90 days. 2 other models have no known retirement date.",
    );
    // A date Modelpin can't read counts as no date.
    expect(
      retiringSummary(
        [
          { model: "a", retiredAt: "2026-11-01" },
          { model: "b", retiredAt: "soon" },
        ],
        NOW,
      ),
    ).toBe(
      "1 model has already retired. Another model has no known retirement date.",
    );
    // The registry says Retired but gives no date: already retired, not "no known date".
    expect(
      retiringSummary(
        [
          { model: "old", retiredAt: undefined, retired: true },
          { model: "a", retiredAt: "2026-11-30" },
        ],
        NOW,
      ),
    ).toBe("1 model has already retired. 1 model retires in the next 30 days.");
  });

  it("counts one model in two repositories once", () => {
    // Seen live on 14 Nov 2026: support-bot and its Bitbucket copy both use claude-sonnet-4-5-20250929.
    const both = [
      { model: "claude-sonnet-4-5-20250929", retiredAt: "2026-11-30" },
      { model: "claude-sonnet-4-5-20250929", retiredAt: "2026-11-30" },
    ];
    expect(retiringSummary(both, NOW)).toBe(
      "1 model retires in the next 30 days.",
    );
    expect(
      retiringSummary(
        [...both, { model: "gpt-6-sol", retiredAt: "2026-11-25" }],
        NOW,
      ),
    ).toBe("2 models retire in the next 30 days.");
    // A row without a date doesn't hide another row's date for the same model.
    expect(
      retiringSummary(
        [
          { model: "m", retiredAt: undefined },
          { model: "m", retiredAt: "2026-11-01" },
        ],
        NOW,
      ),
    ).toBe("1 model has already retired.");
  });
});
