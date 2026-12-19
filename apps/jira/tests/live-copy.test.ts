// C3, U3 and U4: what the live check says about its limits. "3 of 3 left today" counted this site only and never said
// the day is UTC; in the judging weeks the demo pipeline opens its checks for all sites 2 at a time, and the waiting
// text named only its daily total.

import { describe, expect, it } from "vitest";
import {
  LIVE_PIPELINE_PER_DAY,
  livePipelinePerDay,
  liveRunsPerDay,
} from "../src/domain/live";
import {
  LIVE_RUNS_PER_WINDOW,
  LIVE_WINDOW_HOURS,
  liveCountLine,
  liveNoResultText,
  liveShareLine,
  nextLiveWindow,
} from "../src/domain/live-copy";
import {
  JUDGING_RUNS_PER_WINDOW,
  JUDGING_WINDOW_HOURS,
  runsOpen,
} from "../../live-start/src/start";

describe("live check: the count line", () => {
  it("says this site's count is for the UTC day, outside the capped weeks with nothing about windows", () => {
    expect(
      liveCountLine({
        expectedMinutes: 2,
        limit: liveRunsPerDay("2026-11-26"),
        usedToday: 1,
        pipelineWindowed:
          livePipelinePerDay("2026-11-26") < LIVE_PIPELINE_PER_DAY,
      }),
    ).toBe(
      "About 2 minutes. 4 of 5 left on this site; the count starts again at 00:00 UTC.",
    );
  });

  it("in the capped weeks says the same; the shared checks go on their own line", () => {
    expect(
      liveCountLine({
        expectedMinutes: 2,
        limit: liveRunsPerDay("2027-01-12"),
        usedToday: 0,
        pipelineWindowed:
          livePipelinePerDay("2027-01-12") < LIVE_PIPELINE_PER_DAY,
      }),
    ).toBe(
      "About 2 minutes. 3 of 3 left on this site; the count starts again at 00:00 UTC.",
    );
  });

  it("never counts below none left", () => {
    expect(
      liveCountLine({
        expectedMinutes: 1,
        limit: 3,
        usedToday: 4,
        pipelineWindowed: false,
      }),
    ).toBe(
      "About 1 minute. 0 of 3 left on this site; the count starts again at 00:00 UTC.",
    );
  });
});

describe("live check: when the shared checks open next", () => {
  it("names the next opening in UTC and in the viewer's own time, then every 8 hours", () => {
    expect(liveShareLine(Date.UTC(2027, 0, 12, 16), "9:30 PM")).toBe(
      "Shared by every site trying Modelpin: 2 more open every 8 hours, the next 2 at 16:00 UTC (9:30 PM your time), and any not used yet today can start now.",
    );
    expect(
      liveShareLine(Date.UTC(2027, 0, 13, 0), "13 Jan 2027, 5:30 AM"),
    ).toContain(
      "the next 2 at 00:00 UTC (13 Jan 2027, 5:30 AM your time), and",
    );
  });

  it("finds the next of 00:00, 08:00 and 16:00 UTC after now", () => {
    expect(nextLiveWindow(Date.parse("2027-01-12T13:05:00Z"))).toBe(
      Date.parse("2027-01-12T16:00:00Z"),
    );
    // Exactly at an opening, that one has opened: the next is 8 hours on.
    expect(nextLiveWindow(Date.parse("2027-01-12T16:00:00Z"))).toBe(
      Date.parse("2027-01-13T00:00:00Z"),
    );
    expect(nextLiveWindow(Date.parse("2027-01-12T23:59:00Z"))).toBe(
      Date.parse("2027-01-13T00:00:00Z"),
    );
    expect(nextLiveWindow(Date.parse("2027-01-12T00:00:00Z"))).toBe(
      Date.parse("2027-01-12T08:00:00Z"),
    );
  });

  it("matches the hour the start page opens more checks at, on a judging day", () => {
    const day = Date.parse("2027-01-12T00:00:00Z");
    for (let m = 0; m < 16 * 60; m += 37) {
      const now = day + m * 60_000;
      const { nextHour } = runsOpen(now);
      expect(nextHour).not.toBeNull();
      expect(nextLiveWindow(now)).toBe(day + (nextHour as number) * 3_600_000);
    }
  });
});

describe("live check: no result yet", () => {
  it("names the day's total outside the capped weeks, and points to Cancel, which gives the check back", () => {
    expect(liveNoResultText(15, false, 0, "")).toBe(
      "The first result usually arrives within a minute. The start page may have refused this live check, for example because the demo pipeline's 15 live checks a day for all sites (UTC) were used up. If the start page says nothing started, cancel this live check, and it won't count against this site's live checks for today (UTC).",
    );
  });

  it("names the next opening in the capped weeks, never a daily total that isn't what refused it", () => {
    const text = liveNoResultText(
      6,
      true,
      Date.UTC(2027, 0, 12, 16),
      "9:30 PM",
    );
    expect(text).toBe(
      "The first result usually arrives within a minute. The start page may have refused this live check, for example because the live checks shared by every site trying Modelpin were used up: the next 2 open at 16:00 UTC (9:30 PM your time). If the start page says nothing started, cancel this live check, and it won't count against this site's live checks for today (UTC).",
    );
    expect(text).not.toContain("6 live checks");
  });
});

// Review of 3.21.0: the page's numbers are copies of the start page's, so they're checked against it here.
describe("live check: the windows match the start page", () => {
  it("names the start page's checks per window and its UTC hours", () => {
    expect(LIVE_RUNS_PER_WINDOW).toBe(JUDGING_RUNS_PER_WINDOW);
    const hours = Array.from(
      { length: 24 / JUDGING_WINDOW_HOURS },
      (_, i) => `${String(i * JUDGING_WINDOW_HOURS).padStart(2, "0")}:00`,
    );
    expect(LIVE_WINDOW_HOURS).toBe(
      `${hours.slice(0, -1).join(", ")} and ${hours[hours.length - 1]} UTC`,
    );
    // On a judging day the start page opens more at exactly those hours (the first at the day's start).
    const day = "2027-01-12";
    expect(runsOpen(Date.parse(`${day}T00:00:00Z`)).open).toBe(
      JUDGING_RUNS_PER_WINDOW,
    );
    for (const h of hours.slice(1)) {
      const at = Date.parse(`${day}T${h}:00Z`);
      expect(runsOpen(at).open).toBeGreaterThan(runsOpen(at - 1).open);
    }
  });
});
