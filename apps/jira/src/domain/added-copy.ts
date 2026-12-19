// What "Add a model your team calls" says (frontend/added.tsx; domain/added.ts): the message after an add, and the
// line offering three model IDs to an admin with none to hand. Pure and bundled with the page, so it imports nothing
// that reaches Node (only types from added.ts, whose apply.ts uses crypto).

import type { AddResult, StopResult } from "./added";
import { displayDate, plural } from "./copy";
import type { Refusal } from "../shared/setup";
import { switchNotes } from "./switch-notes";

/** Two models that retire during judging (5 Jan to 3 Feb 2027) and one after it, with their dates in Modelpin
 *  0.5.8's registry data (checked against it in tests/added-copy.test.ts) and on the vendor's page (OpenAI's deprecations
 *  page, read 20 Nov 2026: gpt-4o and gpt-4.1 "Jan 14, 2027", replacement gpt-6-luna; read 21 Nov 2026: gpt-5.4-nano
 *  "Apr 1, 2027", replacement gpt-6-luna). From 14 Jan the first two have retired, so the third still shows a visitor a
 *  plan against releases before its date (audit 21 Nov 2026, G1; it replaced gpt-4o-mini). In the order the page
 *  shows them; same-day ones next to each other. gemini-3.7-flash was a suggestion until 20 Nov 2026: Google's
 *  deprecations page no longer gives it a shutdown date, while the registry, read 5 Nov, still says 28 Jan 2027. */
export const SUGGESTIONS: readonly { id: string; retires: string }[] = [
  { id: "gpt-4o", retires: "2027-01-14" },
  { id: "gpt-4.1", retires: "2027-01-14" },
  { id: "gpt-5.4-nano", retires: "2027-04-01" },
];

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function andList(items: string[]): string {
  return items.length <= 1
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * The line before the suggestions, in the right tense on `today` (the viewer's yyyy-mm-dd): a model is retired from
 * its date on (copy.ts, hasPassed). Each one gets a work item whichever side of its date it is, since Modelpin opens
 * one for a retired model too; one already added has it already (code review of release B, 19 Nov 2026).
 */
export function suggestionLine(today: string): string {
  const retired = SUGGESTIONS.filter((s) => s.retires <= today);
  const month = SUGGESTIONS[0]!.retires.slice(0, 7);
  const sameMonth = SUGGESTIONS.every((s) => s.retires.startsWith(month));
  const monthName = `${MONTH_NAMES[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
  const day = SUGGESTIONS[0]!.retires;
  if (SUGGESTIONS.every((s) => s.retires === day))
    return `No model ID to hand? These ${day <= today ? "retired" : "retire"} on ${displayDate(day)}, so each gets a work item:`;
  if (sameMonth && retired.length === 0)
    return `No model ID to hand? These retire in ${monthName}, so each gets a work item:`;
  if (sameMonth && retired.length === SUGGESTIONS.length)
    return `No model ID to hand? These retired in ${monthName}, so each gets a work item:`;
  // By date, in the tense each date needs: "gpt-4o and gpt-4o-mini retired on 14 Jan 2027 and … retires on …".
  const byDate = new Map<string, string[]>();
  for (const s of SUGGESTIONS)
    byDate.set(s.retires, [...(byDate.get(s.retires) ?? []), s.id]);
  const parts = [...byDate].map(([date, ids]) => {
    const verb =
      date <= today ? "retired" : ids.length === 1 ? "retires" : "retire";
    return `${andList(ids)} ${verb} on ${displayDate(date)}`;
  });
  // ", and " between the dates, so the two lists of models don't read as one (copy review, 19 Nov 2026).
  const dates =
    parts.length <= 1
      ? (parts[0] ?? "")
      : `${parts.slice(0, -1).join(", ")}, and ${parts[parts.length - 1]}`;
  return `No model ID to hand? ${dates}, so each gets a work item:`;
}

export interface AddedMessage {
  appearance: "success" | "information" | "warning" | "error";
  title: string;
  body: string;
  /** The work item to open from the message, if any. */
  issueKey: string | null;
  /** Shown under the field (a typing mistake), not as a message below it. */
  field: boolean;
}

/** Points to the work item's list of request changes (switch-notes.ts) when the successor has one. */
function switchChangesLine(successor: string | null | undefined): string {
  const notes = switchNotes(successor);
  return notes
    ? ` The work item also lists what else the switch to ${notes.model} changes in a request.`
    : "";
}

/** What the tab says after an add. */
export function addedOutcome(
  result: AddResult | Refusal,
  typed: string,
): AddedMessage {
  if (!result.ok) {
    const error = result.error;
    if (error === "not-in-registry")
      return {
        appearance: "error",
        title: "Not in Modelpin's registry",
        body: `Modelpin's registry doesn't list ${typed}, so nothing was added. Check it against your code: the registry covers OpenAI, Anthropic and Google models.`,
        issueKey: null,
        field: true,
      };
    if (error === "invalid")
      return {
        appearance: "error",
        title: "Not a model ID",
        body: "That isn't a model ID, so nothing was added. Type it as your code writes it, for example gpt-4o.",
        issueKey: null,
        field: true,
      };
    if (error === "no-space")
      return {
        appearance: "warning",
        title: "No space found",
        body: "Modelpin found no space you can create work items in, so nothing was added. Choose one in Setup, step 4 Default space and work type.",
        issueKey: null,
        field: false,
      };
    if (error === "busy")
      return {
        appearance: "information",
        title: "Model being changed",
        body: `Another request is adding or stopping ${typed} right now, so nothing was done. Reload the page in a minute to see where it stands.`,
        issueKey: null,
        field: false,
      };
    if (error === "not-admin")
      return {
        appearance: "warning",
        title: "Jira admin access needed",
        body: "Only a Jira admin can add a model, so nothing was added. Ask one to add it.",
        issueKey: null,
        field: false,
      };
    return {
      appearance: "error",
      title: "Couldn't add the model",
      body: "Modelpin couldn't finish adding it. Reload the page to see whether it's listed, then add it again in a few minutes.",
      issueKey: null,
      field: false,
    };
  }
  const { model, retires, daysLeft, affected, issueKey, projectName } = result;
  // Without a date, the status says why a work item opened (or didn't).
  const when = retires
    ? daysLeft !== null && daysLeft <= 0
      ? `It retired on ${displayDate(retires)}.`
      : `It retires on ${displayDate(retires)}, in ${plural(daysLeft ?? 0, "day")}.`
    : result.vendorStatus && result.vendorStatus !== "active"
      ? `It's ${result.vendorStatus}, and no retirement date is published.`
      : "No retirement date is published for it.";
  const title =
    result.status === "already"
      ? `${model} is already in the list`
      : result.status === "resumed"
        ? `Tracking ${model} again`
        : `Added ${model}`;
  // A work item it already has is named, even if the model is no longer inside its 90 days (a vendor moved the date).
  if (issueKey)
    return {
      appearance: "success",
      title,
      body: `${when} Its work item ${issueKey} is in ${projectName}, and the grid above plans the switch against ${projectName}'s releases.${switchChangesLine(result.successor)}`,
      issueKey,
      field: false,
    };
  if (affected)
    return {
      appearance: "warning",
      title,
      body: `${when} Jira didn't let Modelpin open its work item in ${projectName}, so it's listed without one; Setup, step 7 Health, says why. Fix that, then add it again.`,
      issueKey: null,
      field: false,
    };
  return {
    appearance: "information",
    title,
    body: retires
      ? `${when} That's more than 90 days away, so it has no work item yet; the grid above plans it against ${projectName}'s releases. Modelpin's daily date check opens its work item once it's within 90 days of the date.`
      : `${when} It has no work item; the list below shows it.`,
    issueKey: null,
    field: false,
  };
}

/** What the tab says after Stop tracking on an added model's row (added.ts, stopTracking). */
export function stoppedOutcome(
  result: StopResult | Refusal,
): Omit<AddedMessage, "issueKey" | "field"> {
  if (result.ok) {
    const left = result.issueKey
      ? `It's out of the grid and the list; Show models no longer used or tracked still shows it. Its work item ${result.issueKey} stays in Jira, so delete it there if you don't need it. To track it again, add it again.`
      : "It's out of the list; Show models no longer used or tracked still shows it. To track it again, add it again.";
    return {
      appearance: "success",
      title: `Stopped tracking ${result.model}`,
      body: left,
    };
  }
  if (result.error === "busy")
    return {
      appearance: "information",
      title: "Model being changed",
      body: "Another request is adding or stopping this model right now, so nothing was done. Try again in a minute.",
    };
  if (result.error === "not-found")
    return {
      appearance: "warning",
      title: "Model not found",
      body: "Modelpin has no record of this model added in that space, so nothing was done. Reload the page to see the current list.",
    };
  if (result.error === "not-admin")
    return {
      appearance: "warning",
      title: "Jira admin access needed",
      body: "Only a Jira admin can stop tracking a model, so nothing was done. Ask one to stop tracking it.",
    };
  return {
    appearance: "error",
    title: "Couldn't stop tracking it",
    body: "Modelpin couldn't finish, so it may still be tracked. Reload the page to check, then try again.",
  };
}
