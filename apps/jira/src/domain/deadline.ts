// The release deadline (docs/DESIGN_SPEC.md 3.1 release sentence, 3.2 strip, 3.3 "Planned after retirement"):
// the last release the space plans before the model retires, and any switch work item planned after it. Pure;
// releases and fix versions are read as the viewing user, so nothing here can show what they can't see.

import { displayDate } from "./copy";
import type { LozengeAppearance } from "./panel";

/**
 * Whose plan the deadline reads: the space's own (false), the sample's bundled example plan ("example": no Jira ids,
 * so no Move), or the [Sample] releases the sample created in the space ("space": real versions, so Move works).
 */
export type SamplePlanMode = false | "example" | "space";

export interface Release {
  /** Jira's version id; the bundled sample releases have none, so nothing can be moved into them. */
  id?: string;
  name: string;
  /** ISO date, yyyy-mm-dd. */
  releaseDate: string;
  released: boolean;
  /** A [Sample] release the sample created (its description says so): real data never reads it as a release. */
  sample?: boolean;
}

/** The space's own releases, without the ones the sample created (seen live, 13 Nov 2026: they showed on SUP-27). */
export function ownReleases(releases: Release[]): Release[] {
  return releases.filter((r) => !r.sample);
}

export interface SwitchItem {
  key: string;
  fixVersions: { id?: string; name: string; releaseDate: string | null }[];
}

/** What "Move SUP-4 to v2.3" would do, offered only on real data with a release to move to. */
export interface MoveOffer {
  issueKey: string;
  /** The fix versions dated on or after the retirement that the move removes ("v2.4", or "v2.4 and v2.5"). */
  from: string;
  to: string;
}

export interface StripItem {
  label: string;
  date: string;
  /** "15 Mar 2027" */
  when?: string;
  /** Shown bold: the retirement date. */
  strong: boolean;
  lozenge: { text: string; appearance: LozengeAppearance } | null;
  /** "SUP-4, the switch": switch work planned in this release. */
  note?: string;
}

export interface Deadline {
  /** "The switch must ship by v2.3 (15 Mar 2027), the last SUP release before … retires on 1 Apr 2027." */
  sentence: string | null;
  /** "SUP-4, which makes the switch, is planned for v2.4, 19 days after it retires." Said once: in the panel by
   *  the warning below the strip, in the context box after the sentence. */
  lateSentence: string | null;
  /** One per switch work item planned after the retirement date. */
  late: {
    title: string;
    body: string;
    source: string;
    move: MoveOffer | null;
  }[];
  strip: StripItem[];
  /** "From SUP releases", "From the sample's releases in SUP", or "From the sample's example releases" */
  caption: string;
  /** Whose plan this is, so the agent can say why a sample has nothing to move only when it truly has none. */
  plan: SamplePlanMode;
}

/** Whole days from one ISO date to a later one. */
function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      86_400_000,
  );
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Accepts the documented yyyy-mm-dd and the epoch milliseconds one doc example shows. */
export function isoDate(value: unknown): string | null {
  if (typeof value === "string" && ISO.test(value)) return value;
  if (typeof value === "number" && Number.isFinite(value))
    return new Date(value).toISOString().slice(0, 10);
  return null;
}

/**
 * Releases are compared by date string (ISO dates sort as strings). A release on the retirement day counts as
 * after it: the model is gone that day.
 */
/** The last planned, unreleased release before the retirement date (from today on), or null. */
export function mustShipRelease(
  releases: Release[],
  retiredAt: string,
  today: string,
): Release | null {
  const before = releases
    .filter(
      (r) =>
        !r.released &&
        ISO.test(r.releaseDate) &&
        r.releaseDate >= today &&
        r.releaseDate < retiredAt,
    )
    .sort(
      (a, b) =>
        a.releaseDate.localeCompare(b.releaseDate) ||
        a.name.localeCompare(b.name),
    );
  return before[before.length - 1] ?? null;
}

/** The first planned, unreleased release from today on, or null: where a switch off a retired model can ship. */
export function nextRelease(
  releases: Release[],
  today: string,
): Release | null {
  return (
    releases
      .filter(
        (r) => !r.released && ISO.test(r.releaseDate) && r.releaseDate >= today,
      )
      .sort(
        (a, b) =>
          a.releaseDate.localeCompare(b.releaseDate) ||
          a.name.localeCompare(b.name),
      )[0] ?? null
  );
}

export function deadline(
  projectKey: string,
  model: string,
  retiredAt: string,
  releases: Release[],
  switches: SwitchItem[],
  today: string,
  sample: SamplePlanMode = false,
): Deadline {
  const planned = releases
    .filter(
      (r) => !r.released && ISO.test(r.releaseDate) && r.releaseDate >= today,
    )
    .sort(
      (a, b) =>
        a.releaseDate.localeCompare(b.releaseDate) ||
        a.name.localeCompare(b.name),
    );
  const mustShip = mustShipRelease(releases, retiredAt, today);
  const retireDate = displayDate(retiredAt);

  // Each switch work item's first fix version on or after the retirement date, and all of them: a move removes
  // every one, so its confirmation names every one.
  const lateSwitches = switches
    .map((item) => {
      const late = item.fixVersions
        .filter((v) => v.releaseDate !== null && v.releaseDate >= retiredAt)
        .sort((a, b) =>
          (a.releaseDate ?? "").localeCompare(b.releaseDate ?? ""),
        );
      const version = late[0];
      return version?.releaseDate
        ? {
            key: item.key,
            name: version.name,
            date: version.releaseDate,
            names: late.map((v) => v.name),
          }
        : null;
    })
    .filter(
      (x): x is { key: string; name: string; date: string; names: string[] } =>
        x !== null,
    );

  let sentence: string | null = null;
  const lateSentences: string[] = [];
  // On the retirement day the model is gone (copy.ts, hasPassed): no "must ship by" and no "Add one so the switch can
  // ship in time" that day (audit 16 Nov 2026, D3-5).
  if (retiredAt > today) {
    if (mustShip)
      sentence = `The switch must ship by ${mustShip.name} (${displayDate(mustShip.releaseDate)}), the last ${sample ? "sample" : projectKey} release before ${model} retires on ${retireDate}.`;
    else if (planned.length > 0)
      sentence = sample
        ? `No sample release is planned before ${model} retires on ${retireDate}.`
        : `No release is planned in ${projectKey} before ${model} retires on ${retireDate}. Add one so the switch can ship in time.`;
    // A space that plans no releases at all (a new Kanban space): the due date is the deadline (audit 16 Nov, M-8).
    else if (!sample)
      sentence = `No release is planned in ${projectKey}, so the switch is due by ${retireDate}, when ${model} retires.`;
    for (const late of lateSwitches) {
      const days = daysBetween(retiredAt, late.date);
      const after =
        days === 0
          ? "the day it retires"
          : `${days === 1 ? "1 day" : `${days} days`} after it retires`;
      lateSentences.push(
        `But ${late.key}, which makes the switch, is planned for ${late.name}, ${after}.`,
      );
    }
  }

  const moveTo = mustShip
    ? `Move it to ${mustShip.name} or earlier so it ships before then.`
    : "Move it to a release before then.";
  const late = lateSwitches.map((item) => {
    const days = daysBetween(retiredAt, item.date);
    const gap =
      days === 0 ? "the day" : `${days === 1 ? "1 day" : `${days} days`} after`;
    return {
      title: "Planned after retirement",
      body: `${item.key} is planned for ${item.name} on ${displayDate(item.date)}, ${gap} ${model} retires on ${retireDate}. ${moveTo}`,
      // With the example plan the sample's switch work item has no fix version in the site; with the sample's own
      // releases it has a real one, and Move works on it like on real data.
      source:
        sample === "example"
          ? `Sample: the example plan for ${item.key}`
          : sample === "space"
            ? `From the fix version of ${item.key} (a sample release)`
            : `From the fix version of ${item.key}`,
      // A release Modelpin can't name by id can't be set, so the example plan (no ids) never offers it.
      move:
        mustShip?.id && retiredAt > today
          ? {
              issueKey: item.key,
              from: item.names.join(" and "),
              to: mustShip.name,
            }
          : null,
    };
  });

  // Today · each planned release up to the first one after retirement · the retirement date. Switch work planned
  // in one of those releases is noted under it; only a later release gets its own item.
  const firstAfter = planned.find((r) => r.releaseDate >= retiredAt);
  const shown = planned.filter(
    (r) => r.releaseDate < retiredAt || r === firstAfter,
  );
  // Every switch work item is noted under each shown release it's planned in, on time or late: after Move the note
  // moves with it rather than going away (Golden Set's author, 7 Dec 2026).
  const switchIn = (name: string) =>
    switches
      .filter((s) => s.fixVersions.some((v) => v.name === name))
      .map((s) => s.key);
  const strip: StripItem[] = [
    { label: "Today", date: today, strong: false, lozenge: null },
    ...shown.map((r) => {
      const keys = switchIn(r.name);
      return {
        label: r.name,
        date: r.releaseDate,
        strong: false,
        lozenge:
          r.releaseDate < retiredAt
            ? {
                text: "Ships before retirement",
                appearance: "success" as const,
              }
            : {
                text: "Ships after retirement",
                appearance: "removed" as const,
              },
        ...(keys.length > 0 ? { note: `${keys.join(", ")}, the switch` } : {}),
      };
    }),
    // From the retirement day on it reads "retired", as the sentence and the status do (C3, U7).
    {
      label: `${model} ${retiredAt <= today ? "retired" : "retires"}`,
      date: retiredAt,
      strong: true,
      lozenge: null,
    },
    ...lateSwitches
      .filter((item) => !shown.some((r) => r.name === item.name))
      .map((item) => ({
        label: `${item.key} in ${item.name}`,
        date: item.date,
        strong: false,
        lozenge: {
          text: "Planned after retirement",
          appearance: "removed" as const,
        },
      })),
  ]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((item) => ({ ...item, when: displayDate(item.date) }));

  return {
    sentence,
    lateSentence: lateSentences.length > 0 ? lateSentences.join(" ") : null,
    late,
    strip,
    caption:
      sample === "example"
        ? "From the sample's example releases"
        : sample === "space"
          ? `From the sample's releases in ${projectKey}`
          : `From ${projectKey} releases`,
    plan: sample,
  };
}
