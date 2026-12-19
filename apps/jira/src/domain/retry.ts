// When to retry a Jira REST call (BUILD_BRIEF 7.2; https://developer.atlassian.com/cloud/jira/platform/rate-limiting/):
// a 429 only when the response carries Retry-After, at most 4 attempts, with jitter. A read may retry 429 and 503
// (a 503 with or without Retry-After); a call that creates something retries only 429, which Jira sends before it
// processes the request.

export const MAX_ATTEMPTS = 4;
/**
 * All the waiting one call may do, across its attempts. A resolver has 25 s (Forge's invocation limits), and Load
 * sample and Setup call Jira from one, so the budget leaves room for the requests themselves (audit 16 Nov 2026, D1-3).
 * A longer Retry-After fails at once: the queue retries a result later, and a page says to try again.
 */
export const MAX_WAIT_MS = 10_000;
/**
 * All the waiting one read from a page may do (adapters/jira.ts requestAs). A tab reads several times in a row, so
 * each read's retries stay short: on 19 Nov 2026 development's Jira took up to 3.8 s an answer, and a page whose reads
 * each waited up to MAX_WAIT_MS ran past the resolver's 25 seconds.
 */
export const PAGE_WAIT_MS = 2_000;

export type CallKind = "read" | "create";

/**
 * Milliseconds to wait before the next attempt, or null to stop. `random` is in [0, 1). `waitedMs` is what this call
 * has waited so far; a wait that would take it past `budgetMs` stops instead.
 */
export function retryDelay(
  kind: CallKind,
  status: number,
  retryAfter: string | null,
  attempt: number,
  random: number,
  waitedMs = 0,
  budgetMs = MAX_WAIT_MS,
): number | null {
  if (attempt >= MAX_ATTEMPTS) return null;
  const retryable = status === 429 || (kind === "read" && status === 503);
  if (!retryable) return null;
  if (retryAfter === null) {
    // A 429 needs Retry-After (the rate-limiting page's rule). A read's 503 without it is sent once more, half a
    // second to a second later: a read changes nothing, and on 19 Nov 2026 production saw Jira answer 503 to 6 of 44
    // permission reads in an hour on one site, each one failing the Retiring models tab.
    if (status === 429 || attempt > 1) return null;
    const wait = Math.round(500 + random * 500);
    return waitedMs + wait > budgetMs ? null : wait;
  }
  const seconds = Number(retryAfter);
  const base = Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : 1000;
  if (waitedMs + base > budgetMs) return null;
  return Math.min(budgetMs - waitedMs, Math.round(base + random * 1000));
}

/** Statuses Jira won't answer differently on a retry: every 4xx but 401, 408, 409 and 429. */
export function isRefusal(status: number): boolean {
  return (
    status >= 400 && status < 500 && ![401, 408, 409, 429].includes(status)
  );
}

/**
 * Jira refused a call for good (a deleted work item, a missing permission, a required field, a comment or link
 * limit). Thrown errors make the platform redeliver the event for up to 24 hours and then drop it, so callers note
 * a refusal in health and carry on instead (async events: "retried within the retention window").
 */
export class JiraRefused extends Error {
  constructor(
    readonly operation: string,
    readonly status: number,
  ) {
    super(`${operation} refused with ${status}`);
  }
}
