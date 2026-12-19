// What "Add a model your team calls" says (frontend/added.tsx), kept pure so it's tested: after an add, and the line
// that offers three model IDs to an admin with none to hand.

import { describe, expect, it } from "vitest";
import {
  addedOutcome,
  stoppedOutcome,
  SUGGESTIONS,
  suggestionLine,
} from "../src/domain/added-copy";
import { registryModel } from "../src/domain/registry";

const at = (day: string) => Date.parse(`${day}T12:00:00Z`);

describe("the suggestions for an admin with no model ID to hand", () => {
  // Code review of release B, 19 Nov 2026 (finding 9): "Each of these retires in January 2027 and opens a work item"
  // was untrue once one was added, and reads wrong from 14 Jan, inside judging (5 Jan to 3 Feb 2027).
  // Audit 21 Nov 2026 (G1): from 14 Jan all three suggestions had retired, for 21 of the 30 judging days, so none
  // showed a plan against releases before its date. One now retires after judging.
  it("names each date in the right tense, before and after it, and one date is after judging", () => {
    expect(SUGGESTIONS.map((s) => s.id)).toEqual([
      "gpt-4o",
      "gpt-4.1",
      "gpt-5.4-nano",
    ]);
    expect(suggestionLine("2026-11-20")).toBe(
      "No model ID to hand? gpt-4o and gpt-4.1 retire on 14 Jan 2027, and gpt-5.4-nano retires on 1 Apr 2027, so each gets a work item:",
    );
    expect(suggestionLine("2027-01-14")).toBe(
      "No model ID to hand? gpt-4o and gpt-4.1 retired on 14 Jan 2027, and gpt-5.4-nano retires on 1 Apr 2027, so each gets a work item:",
    );
    expect(suggestionLine("2027-02-03")).toBe(
      "No model ID to hand? gpt-4o and gpt-4.1 retired on 14 Jan 2027, and gpt-5.4-nano retires on 1 Apr 2027, so each gets a work item:",
    );
  });

  // Google's deprecations page, read 20 Nov 2026, gives gemini-3.7-flash no shutdown date, while Modelpin 0.5.3's
  // registry (read 5 Nov) says 28 Jan 2027, and 0.5.7's still does (its note says Google gives no shutdown date):
  // the page mustn't steer anyone to a date its vendor no longer gives.
  it("doesn't offer gemini-3.7-flash", () => {
    expect(SUGGESTIONS.some((s) => s.id.startsWith("gemini-3.7"))).toBe(false);
  });

  it("matches Modelpin's registry: each date, and a work item on every day from today to the end of judging", () => {
    for (const s of SUGGESTIONS) {
      expect(registryModel(s.id, at("2026-11-19")).retired_at).toBe(s.retires);
      for (const day of [
        "2026-11-19",
        "2027-01-14",
        "2027-01-28",
        "2027-02-04",
      ])
        expect(registryModel(s.id, at(day)).affected).toBe(true);
    }
  });
});

describe("what an add says", () => {
  const base = {
    ok: true as const,
    model: "gpt-4o",
    retires: "2027-01-14",
    daysLeft: 56,
    affected: true,
    vendorStatus: "deprecated" as const,
    issueKey: "KAN-10",
    projectName: "My Kanban Space",
  };

  it("an added model with its work item", () => {
    expect(addedOutcome({ ...base, status: "added" }, "gpt-4o")).toEqual({
      appearance: "success",
      title: "Added gpt-4o",
      body: "It retires on 14 Jan 2027, in 56 days. Its work item KAN-10 is in My Kanban Space, and the grid above plans the switch against My Kanban Space's releases.",
      issueKey: "KAN-10",
      field: false,
    });
  });

  it("points to the request changes the work item lists when the successor has them", () => {
    const withNotes = addedOutcome(
      { ...base, status: "added", successor: "gpt-6-luna" },
      "gpt-4o",
    )!;
    expect(withNotes.body).toBe(
      "It retires on 14 Jan 2027, in 56 days. Its work item KAN-10 is in My Kanban Space, and the grid above plans the switch against My Kanban Space's releases. The work item also lists what else the switch to gpt-6-luna changes in a request.",
    );
    const without = addedOutcome(
      { ...base, status: "added", successor: "gemini-4-hydrogen" },
      "gpt-4o",
    )!;
    expect(without.body).not.toContain("also lists");
  });

  // Finding 6: added again once it's no longer inside its 90 days (a vendor moved the date), it still has its work item.
  it("added again, with a work item, never says it has none", () => {
    const again = addedOutcome(
      {
        ...base,
        status: "already",
        affected: false,
        retires: "2027-06-30",
        daysLeft: 223,
      },
      "gpt-4o",
    )!;
    expect(again).toMatchObject({
      appearance: "success",
      title: "gpt-4o is already in the list",
      issueKey: "KAN-10",
    });
    expect(again.body).not.toContain("no work item");
    expect(again.body).toContain("Its work item KAN-10 is in My Kanban Space");
  });

  it("added again after a Jira admin stopped tracking it", () => {
    expect(
      addedOutcome({ ...base, status: "resumed" }, "gpt-4o"),
    ).toMatchObject({
      appearance: "success",
      title: "Tracking gpt-4o again",
      issueKey: "KAN-10",
    });
  });

  // Release C: the daily date check opens the work item once the model is within 90 days of its date.
  it("added more than 90 days out: says the daily date check opens its work item later", () => {
    const far = addedOutcome(
      {
        ...base,
        status: "added",
        affected: false,
        retires: "2027-05-07",
        daysLeft: 169,
        issueKey: null,
      },
      "gemini-3.1-flash-lite",
    )!;
    expect(far.body).toBe(
      "It retires on 7 May 2027, in 169 days. That's more than 90 days away, so it has no work item yet; the grid above plans it against My Kanban Space's releases. Modelpin's daily date check opens its work item once it's within 90 days of the date.",
    );
  });

  it("a second add of the same model at the same moment", () => {
    expect(addedOutcome({ ok: false, error: "busy" }, "gpt-4o")).toEqual({
      appearance: "information",
      title: "Model being changed",
      body: "Another request is adding or stopping gpt-4o right now, so nothing was done. Reload the page in a minute to see where it stands.",
      issueKey: null,
      field: false,
    });
  });
});

describe("what stopping tracking says", () => {
  it("names what's left in Jira, and how to track it again", () => {
    expect(
      stoppedOutcome({ ok: true, model: "gpt-4o", issueKey: "KAN-10" }),
    ).toEqual({
      appearance: "success",
      title: "Stopped tracking gpt-4o",
      body: "It's out of the grid and the list; Show models no longer used or tracked still shows it. Its work item KAN-10 stays in Jira, so delete it there if you don't need it. To track it again, add it again.",
    });
    expect(
      stoppedOutcome({ ok: true, model: "gpt-5.6-sol", issueKey: null }).body,
    ).toBe(
      "It's out of the list; Show models no longer used or tracked still shows it. To track it again, add it again.",
    );
  });

  it("says what went wrong and what to do", () => {
    expect(stoppedOutcome({ ok: false, error: "busy" })).toEqual({
      appearance: "information",
      title: "Model being changed",
      body: "Another request is adding or stopping this model right now, so nothing was done. Try again in a minute.",
    });
    expect(stoppedOutcome({ ok: false, error: "not-found" })).toEqual({
      appearance: "warning",
      title: "Model not found",
      body: "Modelpin has no record of this model added in that space, so nothing was done. Reload the page to see the current list.",
    });
    expect(stoppedOutcome({ ok: false, error: "failed" })).toEqual({
      appearance: "error",
      title: "Couldn't stop tracking it",
      body: "Modelpin couldn't finish, so it may still be tracked. Reload the page to check, then try again.",
    });
  });
});
