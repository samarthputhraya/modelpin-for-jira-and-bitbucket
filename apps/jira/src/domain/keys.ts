// Storage keys. KVS and Custom Entity keys must match KEY_PATTERN and be at most 500 characters,
// so no key ever holds a raw repo_key or model id: those are hashed (the project's hard rules).

import { createHash } from "crypto";

/** The documented key rule, exactly as written, without the `u` flag (with it, JavaScript rejects the class). */
export const KEY_PATTERN = /^(?!\s+$)[a-zA-Z0-9:._\s-#]+$/;
export const MAX_KEY_LENGTH = 500;

/** The first 32 hex characters of SHA-256 of the text (brief 7.5: `h(x)`). */
export function shortHash(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex").slice(0, 32);
}

export function isValidKey(key: string): boolean {
  return (
    key.length > 0 && key.length <= MAX_KEY_LENGTH && KEY_PATTERN.test(key)
  );
}

function checked(key: string): string {
  if (!isValidKey(key)) throw new Error("invalid storage key");
  return key;
}

export const keys = {
  /** The migration id: entity key of `migration`, also `checkrun.migrationKey`. Sample data has its own ids, so
   *  loading or removing it never touches a real migration of the same repository and model.
   *  So do repository scans: a scan of a repository the site's own pipeline also reports never writes, links or
   *  removes the pipeline's rows. */
  migrationId: (
    repoKey: string,
    currentModel: string,
    sample = false,
    scan = false,
  ): string =>
    checked(
      `m:${shortHash(`${sample ? "sample|" : ""}${scan ? "scan|" : ""}${repoKey}|${currentModel}`)}`,
    ),
  /** Entity key of `checkrun`; a run key is already SHA-256 hex. */
  checkrun: (runKey: string): string => checked(`r:${runKey}`),
  repoMap: (repoKey: string): string =>
    checked(`repo-map:${shortHash(repoKey)}`),
  event: (eventId: string): string => checked(`event:${eventId}`),
  nonce: (eventId: string): string => checked(`nonce:${eventId}`),
  processed: (eventId: string): string => checked(`processed:${eventId}`),
  comment: (runKey: string): string => checked(`comment:${runKey}`),
  /** That the date check told a work item's title and facts as retired for one date (domain/datecheck.ts); the
   *  argument is already a hash of the migration id, the work item and the date. */
  retiredFacts: (hash: string): string => checked(`retired-facts:${hash}`),
  run: (runKey: string): string => checked(`run:${runKey}`),
  jiraKeys: (migrationId: string): string =>
    checked(`jira-keys:${migrationId}`),
  creating: (migrationId: string): string => checked(`creating:${migrationId}`),
  /** That a scan has looked at the migration's work item and filled in what it could (domain/fill.ts), and which
   *  work item that was, so each one is read once. */
  filled: (migrationId: string): string => checked(`filled:${migrationId}`),
  /** The decision recorded on a migration (domain/decision.ts); who decided is read from the comment, not stored. */
  decision: (migrationId: string): string => checked(`decision:${migrationId}`),
  /** Held for a minute while a Jira admin adds a model (domain/added.ts), so two adds can't both open a work item. */
  addClaim: (migrationId: string): string =>
    checked(`add-claim:${migrationId}`),
  /** Held for a minute while one decision is posted, so two requests can't both post. */
  decisionClaim: (migrationId: string): string =>
    checked(`decision-claim:${migrationId}`),
  /** The `sent_at` of the newest watch event applied for a repository, so an older one arriving late is skipped. */
  watchSeen: (repoKey: string, sample = false, scan = false): string =>
    checked(
      `watch-seen:${shortHash(`${sample ? "sample|" : ""}${scan ? "scan|" : ""}${repoKey}`)}`,
    ),
  /** The plan Modelpin last saw for a migration (domain/planwatch.ts): a hash of its step and the work item. */
  plan: (migrationId: string): string => checked(`plan:${migrationId}`),
  /** Held for a minute while one release change comments on a migration's plan, so two at once can't both post. */
  planClaim: (migrationId: string): string =>
    checked(`plan-claim:${migrationId}`),
  /** The daily date check's last run (domain/datecheck.ts): when, by the schedule or a Jira admin, and counts. */
  dateCheckLast: "date-check:last",
  /** Held while one date check runs (five minutes at most), so a scheduled run and an admin's can't both post. */
  dateCheckClaim: "date-check:busy",
  config: "config",
  health: "health",
  ingestSecret: "ingest-secret",
  /** When the secret was created or last rotated; the secret itself is only ever in `ingest-secret`. */
  ingestSecretMeta: "ingest-secret-meta",
  repoMapPrefix: "repo-map:",
  sampleLoaded: "sample:loaded",
  /** Held while one sample load or removal step runs. */
  sampleClaim: "sample:busy",
  /** The site's latest live demo request (domain/live.ts); one at a time. */
  liveRequest: "live:request",
  /** The site's last live check, kept while a scan holds live:request so its result stays on the tab. */
  liveLastCheck: "live:last-check",
  /** How many live checks the site started on one UTC day (yyyy-mm-dd). */
  liveDay: (day: string): string => checked(`live:day:${day}`),
  /** How many repository scans the site started on one UTC day. */
  liveScanDay: (day: string): string => checked(`live:scan-day:${day}`),
  /** Where a scan's work items go, written when the web trigger lets that scan in (an event id is a UUID). */
  scanEvent: (eventId: string): string => checked(`live:scan-event:${eventId}`),
  /** The repositories this site's scans named, for Setup's removal: the value holds them, never a key. */
  liveScans: "live:scans",
} as const;
