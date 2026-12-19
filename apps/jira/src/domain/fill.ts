// What a later scan adds to a work item a check opened before the retirement date was known (audit 16 Nov 2026, A-3;
// QUALITY_REVIEW_4, C-01). A team's pipeline usually checks a pull request before any scan, so its work item opens
// with an undated title, no due date and a two-line description (KAN-9 on production), while a scan's opens with all
// three (the live demo's). Each field is filled only while it is still the app's own: the title while it's the
// undated one, the due date while it's empty, the description while it's the check's short one; and never a field
// anyone but an app has changed, which the adapter reads from Jira's changelog only when there is something to fill.

import { isCheckDescription, retiredFacts, withFacts, type Doc } from "./adf";
import { JiraRefused } from "./retry";

export interface Fill {
  /** The app's undated title (migration.ts baseSummary): only that title is replaced. */
  expectSummary: string;
  summary: string;
  /** yyyy-mm-dd */
  duedate: string;
  /** The retirement facts a scan's own work item opens with (adf.ts watchDescription). */
  facts: Doc;
}

/** The work item's fields as Jira returns them. */
export interface WorkItemFields {
  summary?: unknown;
  duedate?: unknown;
  description?: unknown;
}

export interface FillUpdate {
  summary?: string;
  duedate?: string;
  description?: Doc;
}

export type FillField = keyof FillUpdate;

/** The fields to set. `changedByPeople`: the fields Jira's changelog shows anyone but an app changing. */
export function fillUpdate(
  current: WorkItemFields,
  fill: Fill,
  changedByPeople: ReadonlySet<string> = new Set(),
): FillUpdate {
  const update: FillUpdate = {};
  if (
    current.summary === fill.expectSummary &&
    fill.summary !== fill.expectSummary &&
    !changedByPeople.has("summary")
  )
    update.summary = fill.summary;
  if (!current.duedate && !changedByPeople.has("duedate"))
    update.duedate = fill.duedate;
  if (
    isCheckDescription(current.description) &&
    !changedByPeople.has("description")
  )
    update.description = withFacts(current.description, fill.facts);
  return update;
}

/**
 * What changes on a work item once its model has retired (the date check, datecheck.ts): the title the app gave it,
 * "… before <date>", becomes "…, retired <date>", as a work item opened after the date is titled (migration.ts
 * watchSummary), and the description's facts say "Retired" (adf.ts retiredFacts). `base` is the app's undated title
 * (baseSummary), which the title must still carry after any prefix such as "[Live demo] ". Never a field anyone but an
 * app has changed.
 */
export function retiredUpdate(
  current: WorkItemFields,
  input: { base: string; date: string },
  changedByPeople: ReadonlySet<string> = new Set(),
): FillUpdate {
  const update: FillUpdate = {};
  const ahead = `${input.base} before ${input.date}`;
  if (
    typeof current.summary === "string" &&
    current.summary.endsWith(ahead) &&
    !changedByPeople.has("summary")
  )
    update.summary =
      `${current.summary.slice(0, -ahead.length)}${input.base}, retired ${input.date}`.slice(
        0,
        250,
      );
  const facts = retiredFacts(current.description, input.date);
  if (facts && !changedByPeople.has("description")) update.description = facts;
  return update;
}

const FILL_FIELDS: FillField[] = ["summary", "duedate", "description"];

/**
 * Sets the fields in one edit; when Jira refuses that with 400 (a field the edit screen doesn't carry, the due date
 * or the description), sets each field alone and keeps the ones Jira takes (code review of release A, 18 Nov 2026,
 * M2). Any other refusal is passed on. Returns the fields set.
 */
export async function setAccepted(
  update: FillUpdate,
  put: (fields: FillUpdate) => Promise<void>,
): Promise<FillField[]> {
  const fields = FILL_FIELDS.filter((f) => update[f] !== undefined);
  if (fields.length === 0) return [];
  try {
    await put(update);
    return fields;
  } catch (error) {
    if (!(error instanceof JiraRefused) || error.status !== 400) throw error;
  }
  const set: FillField[] = [];
  for (const field of fields) {
    try {
      await put({ [field]: update[field] });
      set.push(field);
    } catch (error) {
      if (!(error instanceof JiraRefused) || error.status !== 400) throw error;
    }
  }
  return set;
}

/** One entry of a work item's changelog, as Jira returns it. */
export interface ChangelogEntry {
  author?: { accountType?: unknown };
  items?: { field?: unknown; fieldId?: unknown }[];
}

/**
 * The fields anyone but an app has changed (field ids and names). `complete`: the history was read to its end; when
 * it wasn't (more than the pages read), every field the fill sets counts as a person's, so nothing is overwritten on
 * a guess (code review of release A, L3).
 */
export function changedFields(
  entries: ChangelogEntry[],
  complete: boolean,
): Set<string> {
  const changed = new Set<string>(complete ? [] : FILL_FIELDS);
  for (const entry of entries) {
    if (entry.author?.accountType === "app") continue;
    for (const item of entry.items ?? []) {
      if (typeof item.fieldId === "string") changed.add(item.fieldId);
      if (typeof item.field === "string") changed.add(item.field);
    }
  }
  return changed;
}
