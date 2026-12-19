// What the panel says above a check opened from Run history or Candidates tested (docs/DESIGN_SPEC.md 3.5, 3.7):
// which check is on screen, and whether it is the latest. Pure, and imports nothing at run time, so the page can
// call it with the date in the viewer's time zone.

import type { RunView } from "./panel";

export interface RunNotice {
  title: string;
  body: string;
}

/** "from Pull request #1", "from Pipeline #3", "run locally", or nothing when the run named neither. */
function origin(run: Pick<RunView, "pullRequest" | "build" | "local">): string {
  if (run.pullRequest) return ` from ${run.pullRequest.text}`;
  if (run.build) return ` from ${run.build.text}`;
  return run.local ? ", run locally" : "";
}

/** `date`: the run's date as the page shows it, for example "9 Nov 2026". `prompt`: a live demo check's prompt
 *  ("Prompt as first written", CheckView.prompt), since its work item holds checks of every prompt. */
export function runNotice(
  run: Pick<
    RunView,
    "latest" | "stoppedTracking" | "pullRequest" | "build" | "local"
  >,
  date: string,
  prompt?: string,
): RunNotice {
  const on = prompt
    ? `, on the ${prompt.charAt(0).toLowerCase()}${prompt.slice(1)}`
    : "";
  if (!run.latest)
    return {
      title: "Earlier check",
      body: `This is the check of ${date}${origin(run)}${on}, not the latest one.`,
    };
  return {
    title: "Latest check",
    body: run.stoppedTracking
      ? `This is the latest check: ${date}${origin(run)}${on}. Modelpin has since stopped tracking this migration.`
      : `This is the latest check: ${date}${origin(run)}${on}.`,
  };
}
