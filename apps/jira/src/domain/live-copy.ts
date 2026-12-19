// What the live check says about its limits (frontend/live.tsx; C3, U3 and U4). Pure and bundled with the page, so it
// imports nothing from domain/live.ts (which uses Node's crypto); the page passes the numbers from its LiveView.

import { plural } from "./copy";

/**
 * In the capped weeks (domain/live.ts, LIVE_JUDGING_FROM to LIVE_JUDGING_TO) the demo pipeline opens its live checks
 * for all sites 2 at a time, at these UTC hours (apps/live-start, runsOpen: JUDGING_RUNS_PER_WINDOW every
 * JUDGING_WINDOW_HOURS).
 */
export const LIVE_RUNS_PER_WINDOW = 2;
export const LIVE_WINDOW_HOURS = "00:00, 08:00 and 16:00 UTC";

/** The numbers the live check's count line needs, as LiveView carries them. */
export interface LiveCounts {
  expectedMinutes: number;
  /** This site's live checks for the UTC day. */
  limit: number;
  usedToday: number;
  /** Whether the demo pipeline's checks for all sites open in windows (the capped weeks). */
  pipelineWindowed: boolean;
}

/** The UTC hours in LIVE_WINDOW_HOURS, for the next opening. */
const LIVE_WINDOW_UTC_HOURS = [0, 8, 16];

/**
 * Beside Run a live check: how long one takes, and this site's count, which starts again at 00:00 UTC. "Today" alone
 * hid that the day is UTC and that the count is this site's only. In the capped weeks liveShareLine goes under it.
 */
export function liveCountLine(counts: LiveCounts): string {
  const left = Math.max(0, counts.limit - counts.usedToday);
  return `About ${plural(counts.expectedMinutes, "minute")}. ${left} of ${counts.limit} left on this site; the count starts again at 00:00 UTC.`;
}

/** When the demo pipeline next opens its shared live checks, after `nowMs` (one of LIVE_WINDOW_UTC_HOURS). */
export function nextLiveWindow(nowMs: number): number {
  const dayStart = nowMs - (nowMs % 86_400_000);
  for (const hour of [...LIVE_WINDOW_UTC_HOURS, 24]) {
    const at = dayStart + hour * 3_600_000;
    if (at > nowMs) return at;
  }
  return dayStart + 86_400_000;
}

/** "16:00 UTC (9:30 PM your time)": `local` is the same moment in the viewer's own time, formatted by the page. */
function windowTime(nextMs: number, local: string): string {
  const utc = `${String(new Date(nextMs).getUTCHours()).padStart(2, "0")}:00 UTC`;
  return `${utc} (${local} your time)`;
}

/**
 * Under the count line in the capped weeks: the checks are shared, and when the next ones open, in UTC and in the
 * viewer's own time (`local`, formatted by the page).
 */
export function liveShareLine(nextMs: number, local: string): string {
  // "More", and the ones left now: "the next 2 at 00:00 UTC" read as none until then (Testshot, forum 103885 post 76,
  // 16 Dec 2026). Unused ones carry over to the day's later windows (apps/live-start, runsOpen).
  return `Shared by every site trying Modelpin: ${LIVE_RUNS_PER_WINDOW} more open every 8 hours, the next ${LIVE_RUNS_PER_WINDOW} at ${windowTime(nextMs, local)}, and any not used yet today can start now.`;
}

/**
 * "No result yet": nothing has arrived 3 minutes after the click, so the start page most likely refused. In the capped
 * weeks the likely refusal is the pipeline's window, not its day; either way the way out is Cancel, which gives the
 * check back to the site's count (domain/live.ts, cancelLive).
 */
export function liveNoResultText(
  pipelineLimit: number,
  pipelineWindowed: boolean,
  nextMs: number,
  local: string,
): string {
  const why = pipelineWindowed
    ? `the live checks shared by every site trying Modelpin were used up: the next ${LIVE_RUNS_PER_WINDOW} open at ${windowTime(nextMs, local)}`
    : `the demo pipeline's ${pipelineLimit} live checks a day for all sites (UTC) were used up`;
  return `The first result usually arrives within a minute. The start page may have refused this live check, for example because ${why}. If the start page says nothing started, cancel this live check, and it won't count against this site's live checks for today (UTC).`;
}
