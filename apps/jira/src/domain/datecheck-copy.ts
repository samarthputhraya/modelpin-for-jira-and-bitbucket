// What the Retiring models tab says about the daily date check (datecheck.ts; release C, C-06). Pure and bundled with
// the page, so it imports only types from datecheck.ts (which uses Node's crypto).

import type { DateCheckRun } from "./datecheck";
import { plural } from "./copy";

export const DATE_CHECK_ABOUT =
  "Every day Modelpin checks these dates. At 90, 30, 14 and 7 days before a model retires, and once it has, it posts a reminder on the model's work item that mentions its owner (the component lead, else the space lead). Repository scans and the sample get no reminders, and a pinned model gets none until its date.";

/** The tab's one-line version (8 Dec 2026: the tab read as paragraphs); DATE_CHECK_MORE follows it behind Show more. */
export const DATE_CHECK_LEAD =
  "Every day Modelpin checks these dates and reminds each tracked model's owner (the component lead, else the space lead) on its work item.";
export const DATE_CHECK_MORE =
  "Reminders come 90, 30, 14 and 7 days before a model retires and once after it retires. Repository scans and the sample get no reminders, and a pinned model gets none until its date.";

function andList(items: string[]): string {
  return items.length <= 1
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** What every user's tab gets of the last run: when, who, and how many reminders; never a work item key, which would
 *  tell someone who can't browse a space that its work items exist (BUILD_BRIEF 7.6; security review of 57e9140). */
export interface DateCheckSummary {
  at: number;
  by: DateCheckRun["by"];
  reminded: number;
}

export function dateCheckSummary(
  run: DateCheckRun | null,
): DateCheckSummary | null {
  return run ? { at: run.at, by: run.by, reminded: run.reminded.length } : null;
}

/** `when`: the run's time as the viewer reads it ("19 Nov 2026, 11:40"). */
export function lastDateCheck(
  run: DateCheckSummary | null,
  when: string,
): string {
  if (!run)
    return "The first daily check runs within a day of the app being installed or updated.";
  const who = run.by === "schedule" ? "automatically" : "by a Jira admin";
  const what =
    run.reminded > 0
      ? `${plural(run.reminded, "reminder")} posted`
      : "no reminders posted";
  return `Last checked ${who} on ${when}: ${what}.`;
}

/** The message after Check dates now. */
export function dateCheckDone(run: DateCheckRun): {
  appearance: "success" | "information";
  title: string;
  body: string;
} {
  if (run.busy)
    return {
      appearance: "information",
      title: "Already checking",
      body: "Another date check is running, so this one didn't start. Reload the page in a minute to see how many reminders that check posted.",
    };
  if (run.checked === 0)
    return {
      appearance: "information",
      title: "Dates checked",
      body: "No model your team tracks has a date. The check leaves out repository scans, so it posted nothing.",
    };
  const parts = [`Checked ${plural(run.checked, "model")}.`];
  if (run.reminded.length > 0)
    parts.push(`Posted a reminder on ${andList(run.reminded)}.`);
  if (run.opened.length > 0)
    parts.push(
      `Opened ${andList(run.opened)} for ${run.opened.length === 1 ? "a model that is" : "models that are"} now within 90 days of ${run.opened.length === 1 ? "its" : "their"} date.`,
    );
  const refreshed = run.refreshed ?? [];
  if (refreshed.length > 0)
    parts.push(
      refreshed.length === 1
        ? `Updated ${refreshed[0]}: its title and facts now say its model is retired.`
        : `Updated ${andList(refreshed)}: their titles and facts now say their models are retired.`,
    );
  if (run.more > 0)
    parts.push(
      `${run.more} more ${run.more === 1 ? "reminder is" : "reminders are"} due; the next check posts ${run.more === 1 ? "it" : "them"}.`,
    );
  if (run.failed > 0)
    parts.push(
      `Jira refused ${plural(run.failed, "reminder")}. Setup, step 7 Health, says why.`,
    );
  if (run.reminded.length === 0 && run.opened.length === 0 && run.more === 0)
    parts.push(
      "No reminder was due: each model within 90 days of its date already has the reminder for its step or is pinned, or no model is that close.",
    );
  return {
    appearance:
      run.reminded.length > 0 || refreshed.length > 0
        ? "success"
        : "information",
    title: "Dates checked",
    body: parts.join(" "),
  };
}
