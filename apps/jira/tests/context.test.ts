import { describe, expect, it } from "vitest";
import { boxPointer, contextRows, historyFolders } from "../src/domain/context";

const REPO = "bitbucket:modelpin-demo/support-bot";

describe("context block", () => {
  it("says what's missing when nothing is known, with a next step for the owner", () => {
    const rows = contextRows({
      repoKey: REPO,
      projectKey: "SUP",
      owner: null,
      stored: null,
      visible: new Map(),
    });
    expect(rows).toEqual([
      {
        label: "Owner",
        empty:
          "No owner found. A space admin can set a lead on the support-bot component in SUP, or a space lead.",
        source: null,
      },
      {
        label: "Switch work",
        empty: "No work item named in the branch or commit.",
        source: null,
      },
      {
        label: "Built on this model",
        empty: "No work item named in commits in the last 180 days.",
        source: null,
      },
    ]);
  });

  it("names the space lead when no component lead is set", () => {
    const [owner] = contextRows({
      repoKey: REPO,
      projectKey: "SUP",
      owner: { accountId: "abc", source: "project" },
      stored: null,
      visible: new Map(),
    });
    expect(owner).toEqual({
      label: "Owner",
      user: "abc",
      source: "Space lead of SUP",
    });
  });

  it("credits the commit when the branch doesn't name the switch work item", () => {
    const rows = contextRows({
      repoKey: REPO,
      projectKey: "SUP",
      owner: null,
      stored: {
        switchKeys: ["SUP-4"],
        historyKeys: ["SUP-4", "SUP-2"],
        branch: "main",
        commit: "3f2a9c1".padEnd(40, "0"),
        codeRefs: ["app/model.txt", "app/bot.py", "config/models.yaml"],
      },
      visible: new Map([
        ["SUP-4", "Switch support bot to gpt-6-luna"],
        ["SUP-2", "Connect the refund tool to the order store"],
      ]),
    });
    expect(rows[1]).toEqual({
      label: "Switch work",
      items: [{ key: "SUP-4", summary: "Switch support bot to gpt-6-luna" }],
      source: "From commit 3f2a9c1",
    });
    expect(rows[2]).toEqual({
      label: "Built on this model",
      items: [
        { key: "SUP-2", summary: "Connect the refund tool to the order store" },
      ],
      source: "From commit history of app/ and config/",
    });
  });

  it("leaves out work items the viewer can't browse, without a trace", () => {
    const rows = contextRows({
      repoKey: REPO,
      projectKey: "SUP",
      owner: null,
      stored: {
        switchKeys: ["SUP-9"],
        historyKeys: ["SUP-8"],
        branch: "SUP-9-switch",
      },
      visible: new Map(),
    });
    expect(JSON.stringify(rows)).not.toContain("SUP-9");
    expect(JSON.stringify(rows)).not.toContain("SUP-8");
  });

  it("names the folders the history comes from", () => {
    expect(historyFolders(["model.txt"])).toBe("the repository root");
    expect(historyFolders(["a/x", "b/y", "c/z"])).toBe("a/, b/ and more");
  });
});

describe("switch work sources (defect review, 9 Nov 2026)", () => {
  it("labels keys from the branch and from the commit separately", () => {
    const rows = contextRows({
      repoKey: "bitbucket:modelpin-demo/support-bot",
      projectKey: "SUP",
      owner: null,
      stored: {
        switchKeys: ["SUP-4", "SUP-9"],
        historyKeys: [],
        branch: "SUP-4-switch-model",
        commit: "abcdef1234567",
        codeRefs: [],
      },
      visible: new Map([
        ["SUP-4", "Switch"],
        ["SUP-9", "From the commit subject"],
      ]),
    });
    expect(rows[1]!.source).toBe(
      "From branch SUP-4-switch-model and commit abcdef1",
    );
  });
});

describe("the context box's pointer to the panel (Harsha's test, 11 Dec 2026)", () => {
  const owner = { label: "Owner", user: "abc", source: "Space lead of MT" };
  const switchWork = {
    label: "Switch work",
    items: [{ key: "SUP-4", summary: "Switch support-bot" }],
    source: "From branch SUP-4-switch",
  };
  const built = {
    label: "Built on this model",
    items: [{ key: "SUP-2", summary: "Refund flow" }],
    source: "From commit history of app/",
  };
  const none = (label: string) => ({
    label,
    empty: "No work item named.",
    source: null,
  });

  it("names what the panel adds, never the panel's own name", () => {
    const line = boxPointer([owner, switchWork, built]);
    expect(line).toBe(
      "Switch work and work built on this model are under the apps button below the title, for people who can edit this work item.",
    );
    expect(line).not.toContain("Model migration");
  });

  it("names only the rows that hold a work item", () => {
    expect(boxPointer([owner, none("Switch work"), built])).toBe(
      "Work built on this model is under the apps button below the title, for people who can edit this work item.",
    );
    expect(boxPointer([owner, switchWork, none("Built on this model")])).toBe(
      "Switch work is under the apps button below the title, for people who can edit this work item.",
    );
  });

  it("says nothing when the panel names nothing more: a model added by hand has only its owner", () => {
    expect(
      boxPointer(
        contextRows({
          repoKey: "added:MT",
          projectKey: "MT",
          owner: { accountId: "abc", source: "project" },
          stored: null,
          visible: new Map(),
        }),
      ),
    ).toBeNull();
    expect(
      boxPointer([owner, none("Switch work"), none("Built on this model")]),
    ).toBeNull();
    expect(boxPointer(null)).toBeNull();
  });
});
