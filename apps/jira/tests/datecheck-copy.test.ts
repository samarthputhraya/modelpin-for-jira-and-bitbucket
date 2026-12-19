// What the Retiring models tab says about the daily date check (release C, C-06): what it does, when it last ran and
// who ran it, and what a Jira admin's Check dates now did.

import { describe, expect, it } from "vitest";
import {
  DATE_CHECK_ABOUT,
  dateCheckDone,
  dateCheckSummary,
  lastDateCheck,
} from "../src/domain/datecheck-copy";
import type { DateCheckRun } from "../src/domain/datecheck";

const run = (extra: Partial<DateCheckRun>): DateCheckRun => ({
  at: 1,
  by: "schedule",
  checked: 4,
  reminded: [],
  opened: [],
  failed: 0,
  more: 0,
  ...extra,
});

describe("the daily date check on the tab", () => {
  it("says what it does", () => {
    expect(DATE_CHECK_ABOUT).toBe(
      "Every day Modelpin checks these dates. At 90, 30, 14 and 7 days before a model retires, and once it has, it posts a reminder on the model's work item that mentions its owner (the component lead, else the space lead). Repository scans and the sample get no reminders, and a pinned model gets none until its date.",
    );
  });

  // Security review of 57e9140: the tab's read is every user's, and work item keys there would tell someone who can't
  // browse a space that its work items exist (BUILD_BRIEF 7.6). The tab gets counts only.
  it("gives the tab counts only, never a work item key", () => {
    const summary = dateCheckSummary(
      run({ reminded: ["SECRET-1", "SECRET-2"], opened: ["SECRET-2"] }),
    );
    expect(summary).toEqual({ at: 1, by: "schedule", reminded: 2 });
    expect(JSON.stringify(summary)).not.toContain("SECRET");
    expect(dateCheckSummary(null)).toBeNull();
  });

  it("says when it last ran, who ran it, and what it posted", () => {
    expect(lastDateCheck(null, "")).toBe(
      "The first daily check runs within a day of the app being installed or updated.",
    );
    expect(
      lastDateCheck(
        dateCheckSummary(run({ reminded: ["KAN-18", "KAN-10"] })),
        "19 Nov 2026, 11:40",
      ),
    ).toBe(
      "Last checked automatically on 19 Nov 2026, 11:40: 2 reminders posted.",
    );
    expect(
      lastDateCheck(
        dateCheckSummary(run({ by: "hand" })),
        "19 Nov 2026, 11:40",
      ),
    ).toBe(
      "Last checked by a Jira admin on 19 Nov 2026, 11:40: no reminders posted.",
    );
  });

  it("after Check dates now, names what it did and what's left", () => {
    expect(
      dateCheckDone(
        run({
          by: "hand",
          reminded: ["KAN-18", "KAN-10", "KAN-41"],
          opened: ["KAN-41"],
          more: 2,
          failed: 1,
        }),
      ),
    ).toEqual({
      appearance: "success",
      title: "Dates checked",
      body: "Checked 4 models. Posted a reminder on KAN-18, KAN-10 and KAN-41. Opened KAN-41 for a model that is now within 90 days of its date. 2 more reminders are due; the next check posts them. Jira refused 1 reminder. Setup, step 7 Health, says why.",
    });
    expect(dateCheckDone(run({ by: "hand" }))).toEqual({
      appearance: "information",
      title: "Dates checked",
      body: "Checked 4 models. No reminder was due: each model within 90 days of its date already has the reminder for its step or is pinned, or no model is that close.",
    });
    expect(
      dateCheckDone(run({ by: "hand", refreshed: ["SUP-27", "SUP-30"] })),
    ).toEqual({
      appearance: "success",
      title: "Dates checked",
      body: "Checked 4 models. Updated SUP-27 and SUP-30: their titles and facts now say their models are retired. No reminder was due: each model within 90 days of its date already has the reminder for its step or is pinned, or no model is that close.",
    });
    expect(dateCheckDone(run({ by: "hand", refreshed: ["KAN-9"] })).body).toBe(
      "Checked 4 models. Updated KAN-9: its title and facts now say its model is retired. No reminder was due: each model within 90 days of its date already has the reminder for its step or is pinned, or no model is that close.",
    );
    expect(dateCheckDone(run({ by: "hand", busy: true }))).toEqual({
      appearance: "information",
      title: "Already checking",
      body: "Another date check is running, so this one didn't start. Reload the page in a minute to see how many reminders that check posted.",
    });
    expect(dateCheckDone(run({ by: "hand", checked: 0 }))).toEqual({
      appearance: "information",
      title: "Dates checked",
      body: "No model your team tracks has a date. The check leaves out repository scans, so it posted nothing.",
    });
  });
});
