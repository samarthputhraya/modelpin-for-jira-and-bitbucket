// 3.22.0 (C3, F3; second review of 3.21.0, 27 Nov 2026): the empty tab's three ways in. Before, it said "Run a
// live check below ..., or add a model your team calls." with no button, and Add a model and the sample sat two
// screens down under the recorded checks.

import { describe, expect, it } from "vitest";
import { SUGGESTIONS } from "../src/domain/added-copy";
import {
  liveStartNote,
  START_INTRO,
  START_OTHER,
  startModel,
  startProgress,
  startSteps,
} from "../src/domain/start-copy";

describe("the empty tab's three ways in", () => {
  it("adds the first suggestion under Add a model", () => {
    expect(startModel("2026-11-27")).toEqual(SUGGESTIONS[0]);
    expect(startModel("2026-11-27")).toEqual({
      id: "gpt-4o",
      retires: "2027-01-14",
    });
    expect(START_INTRO).toBe(
      "Models appear here once a pipeline sends a check, a repository scan finds one or a Jira admin adds one. Start with one of these three:",
    );
  });

  it("names each step, with the model's date in the tense of the viewer's day", () => {
    const [live, track, sample] = startSteps("2026-11-27");
    expect(live).toEqual({
      title: "1. See what a replacement changes",
      body: "Replays a demo support bot's 8 scenarios on a replacement and compares them with runs recorded before the old model retired. Opens a [Live demo] work item. About 2 minutes.",
    });
    expect(track).toEqual({
      title: "2. Track a model your team calls",
      body: "gpt-4o retires on 14 Jan 2027, within 90 days, so Modelpin opens a work item due that day and plans the switch against your releases. No model is called.",
    });
    expect(sample).toEqual({
      title: "3. See a switch planned against releases",
      body: "Adds two [Sample] releases and two [Sample] work items: one with recorded checks to decide on, and a switch planned in [Sample] v2.4, 19 days after its model retires. No model is called.",
    });
    // How to track another model is one line under the three cards, not in the second card.
    expect(START_OTHER).toBe(
      "To track another model, type its ID under Add a model your team calls, below.",
    );
    // Each card is about 300 px wide at 1440 px, so its body stays near 30 words (design pass, 6 Dec 2026).
    for (const step of [live, track, sample])
      expect(step.body.split(/\s+/).length).toBeLessThanOrEqual(40);
    expect(startSteps("2027-01-13")[1].body).toContain("retires on 14 Jan");
    // Once every suggestion has retired, the line says so.
    expect(startSteps("2027-04-02")[1].body).toBe(
      "gpt-5.4-nano retired on 1 Apr 2027, so Modelpin opens its work item now and says to ship the switch without waiting for a release. No model is called.",
    );
  });

  // Review of 27 Nov 2026: from 14 Jan the button added a retired model, for 20 of the 29 judging days.
  it("adds the first suggestion that hasn't retired, so the step plans a switch against releases", () => {
    for (const day of ["2027-01-14", "2027-02-03"]) {
      expect(startModel(day).id).toBe("gpt-5.4-nano");
      expect(startSteps(day)[1].body).toBe(
        "gpt-5.4-nano retires on 1 Apr 2027, within 90 days, so Modelpin opens a work item due that day and plans the switch against your releases. No model is called.",
      );
    }
    // Further out than 90 days it's offered because it's deprecated, and the line says so.
    expect(startSteps("2026-10-01")[1].body).toContain(
      "gpt-4o retires on 14 Jan 2027, and it's deprecated, so Modelpin opens a work item due that day",
    );
    expect(startSteps("2026-12-20")[1].body).toContain(
      "gpt-4o retires on 14 Jan 2027, within 90 days,",
    );
    expect(startModel("2027-04-02").id).toBe("gpt-5.4-nano");
  });

  it("says why the live check's button can't start one, and nothing when it can", () => {
    expect(liveStartNote("ready")).toBeNull();
    expect(liveStartNote("loading")).toBeNull();
    expect(liveStartNote("used-up")).toBe(
      "This site has started all its live checks for today (UTC), so it can't start another before 00:00 UTC. The two recorded checks below show what one finds.",
    );
    expect(liveStartNote("busy")).toBe(
      "A live check or a repository scan is already running on this site, so a new live check can't start until it finishes. Its section on this page shows its progress.",
    );
    expect(liveStartNote("unavailable")).toBe(
      "A live check can't start from this site. The Live check section below says why and shows two recorded checks instead.",
    );
    expect(liveStartNote("failed")).toBe(
      "Modelpin couldn't tell whether a live check can start, so this button is off. Reload the page.",
    );
  });
});

// Review of 27 Nov 2026: the guided path ended after its first click. The steps stay, each marked done with its
// work item, until all three are done or the site's own pipeline sends a check.
describe("the three steps once something is tracked", () => {
  const live = { origin: "live" as const, sample: false, workItem: "KAN-2" };
  const added = { origin: "added" as const, sample: false, workItem: "KAN-3" };
  const scan = { origin: "scan" as const, sample: false, workItem: "KAN-4" };
  const own = { origin: null, sample: false, workItem: "KAN-5" };
  const sampleRow = { origin: null, sample: true, workItem: "KAN-6" };
  const notLoaded = { loaded: false, issueKey: null };

  it("marks each step done with the work item it made", () => {
    expect(startProgress([live], notLoaded)).toEqual({
      live: { done: true, key: "KAN-2" },
      track: { done: false, key: null },
      sample: { done: false, key: null },
    });
    expect(
      startProgress([added, sampleRow, scan], {
        loaded: true,
        issueKey: "KAN-6",
      }),
    ).toEqual({
      live: { done: false, key: null },
      track: { done: true, key: "KAN-3" },
      sample: { done: true, key: "KAN-6" },
    });
    // A model added beyond its 90 days has no work item yet: done, with no key.
    expect(
      startProgress([{ ...added, workItem: null }], notLoaded)?.track,
    ).toEqual({ done: true, key: null });
  });

  it("isn't shown with nothing done, with all three done, or once the site's own pipeline has sent a check", () => {
    expect(startProgress([], notLoaded)).toBeNull();
    // A scan alone isn't one of the three.
    expect(startProgress([scan], notLoaded)).toBeNull();
    expect(
      startProgress([live, added, sampleRow], {
        loaded: true,
        issueKey: "KAN-6",
      }),
    ).toBeNull();
    expect(startProgress([live, own], notLoaded)).toBeNull();
  });
});
