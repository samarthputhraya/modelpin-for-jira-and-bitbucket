// What the Retiring models tab says on its first open, while it tracks nothing (3.22.0; C3, F3, and the second judge
// read of 3.21.0 on 27 Nov 2026): three ways in, each with its own button, above the live check. Before this the
// empty tab said "Run a live check below ..., or add a model your team calls." with no button, and Add a model and the
// sample sat two screens down, under the recorded checks. Copy reviewed by ux-copy-reviewer the same night. Pure and
// bundled with the page.

import { displayDate } from "./copy";
import { SUGGESTIONS } from "./added-copy";

export interface StartStep {
  title: string;
  body: string;
}

/**
 * The model the second step adds on `today` (yyyy-mm-dd, the viewer's): the first suggestion under Add a model that
 * hasn't retired yet, so the step shows a switch planned against releases rather than "ship now" (review of 27
 * Nov 2026: from 14 Jan, 20 of the 29 judging days, gpt-4o has retired). gpt-4o until 14 Jan 2027, then gpt-5.4-nano
 * (1 Apr 2027); the last one when all have retired.
 */
export function startModel(today: string): (typeof SUGGESTIONS)[number] {
  return (
    SUGGESTIONS.find((s) => s.retires > today) ??
    SUGGESTIONS[SUGGESTIONS.length - 1]!
  );
}

const DAY_MS = 86_400_000;

export const START_INTRO =
  "Models appear here once a pipeline sends a check, a repository scan finds one or a Jira admin adds one. Start with one of these three:";

/** Under the three cards: how to track a model other than the one the second card adds. */
export const START_OTHER =
  "To track another model, type its ID under Add a model your team calls, below.";

/**
 * The three steps, in the tense `today` (yyyy-mm-dd, the viewer's) needs for the model's date. Each is a card about
 * 300 px wide at 1440 px, so each body stays near 30 words (design pass, 6 Dec 2026); how a live check runs, and that
 * its replacement can be chosen, are said again in the Live check section and its dialog on the same screen.
 */
export function startSteps(today: string): [StartStep, StartStep, StartStep] {
  const { id, retires } = startModel(today);
  const date = displayDate(retires);
  const days = Math.round((Date.parse(retires) - Date.parse(today)) / DAY_MS);
  return [
    {
      // What no tester that calls both models can do after the date: the old model's runs were recorded before it
      // (review of 27 Nov 2026, Innovation: the idea sat under "Challenges").
      title: "1. See what a replacement changes",
      body: "Replays a demo support bot's 8 scenarios on a replacement and compares them with runs recorded before the old model retired. Opens a [Live demo] work item. About 2 minutes.",
    },
    {
      title: "2. Track a model your team calls",
      body:
        retires <= today
          ? `${id} retired on ${date}, so Modelpin opens its work item now and says to ship the switch without waiting for a release. No model is called.`
          : `${id} retires on ${date}${days <= 90 ? ", within 90 days," : ", and it's deprecated,"} so Modelpin opens a work item due that day and plans the switch against your releases. No model is called.`,
    },
    {
      title: "3. See a switch planned against releases",
      body: "Adds two [Sample] releases and two [Sample] work items: one with recorded checks to decide on, and a switch planned in [Sample] v2.4, 19 days after its model retires. No model is called.",
    },
  ];
}

/** Whether the live check below can start one now, as it tells the empty tab (frontend/live.tsx, onStartable). */
export type LiveStartState =
  "loading" | "ready" | "busy" | "used-up" | "unavailable" | "failed";

/** Under the first step's button when it can't start a check: why, and where the answer is. Null when it can. */
export function liveStartNote(state: LiveStartState): string | null {
  switch (state) {
    case "busy":
      return "A live check or a repository scan is already running on this site, so a new live check can't start until it finishes. Its section on this page shows its progress.";
    case "used-up":
      return "This site has started all its live checks for today (UTC), so it can't start another before 00:00 UTC. The two recorded checks below show what one finds.";
    case "unavailable":
      return "A live check can't start from this site. The Live check section below says why and shows two recorded checks instead.";
    case "failed":
      return "Modelpin couldn't tell whether a live check can start, so this button is off. Reload the page.";
    default:
      return null;
  }
}

/** A step of the three, once the tab tracks something: done, and the work item it made (null when it made none). */
export interface StepDone {
  done: boolean;
  key: string | null;
}

export interface StartProgress {
  live: StepDone;
  track: StepDone;
  sample: StepDone;
}

/** The rows' fields the progress reads (domain/retiring.ts, RetiringRow). */
interface ProgressRow {
  origin: "live" | "scan" | "added" | null;
  sample: boolean;
  workItem: string | null;
}

/**
 * The three steps once the tab tracks something (3.23.0; review of 27 Nov 2026: the guided path ended after its
 * first click, when the grid took the tab and Add a model and the sample dropped below the live check). Each step is
 * marked done with the work item it made. Null when the steps shouldn't show: nothing done yet (the empty tab shows
 * them in full), all three done, or a pipeline of the site's own has sent a check, so the team is past trying
 * Modelpin out.
 */
export function startProgress(
  rows: ProgressRow[],
  sample: { loaded: boolean; issueKey: string | null },
): StartProgress | null {
  if (rows.some((r) => r.origin === null && !r.sample)) return null;
  const first = (pick: (r: ProgressRow) => boolean): StepDone => {
    const row = rows.find(pick);
    return { done: !!row, key: row?.workItem ?? null };
  };
  const progress: StartProgress = {
    live: first((r) => r.origin === "live" && !r.sample),
    track: first((r) => r.origin === "added"),
    sample: {
      done: sample.loaded,
      key: sample.loaded ? sample.issueKey : null,
    },
  };
  const done = [progress.live, progress.track, progress.sample].filter(
    (s) => s.done,
  ).length;
  return done === 0 || done === 3 ? null : progress;
}
