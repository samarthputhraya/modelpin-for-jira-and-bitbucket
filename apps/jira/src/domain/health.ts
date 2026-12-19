// The Setup tab's health record (BUILD_BRIEF 7.6 step 7): last event, last error, rejected events by reason,
// unmapped repository keys. Times, reasons, counts and repository keys only; never secrets or event content.

export type RejectReason =
  | "no-body"
  | "too-large"
  | "no-secret"
  | "malformed-signature"
  | "stale-signature"
  | "bad-signature"
  | "not-json"
  | "schema"
  | "sample"
  | "unmapped"
  | "live-demo"
  | "store-failed";

/** Reasons decided before the signature is verified: anyone with the URL can cause them. */
export const BEFORE_AUTH: ReadonlySet<RejectReason> = new Set([
  "no-body",
  "too-large",
  "no-secret",
  "malformed-signature",
  "stale-signature",
  "bad-signature",
]);

/** At most one health write a minute for rejections anyone can cause, so a flood can't turn into KVS writes. */
export const BEFORE_AUTH_WRITE_INTERVAL_MS = 60_000;
export const MAX_UNMAPPED = 20;

export interface Rejection {
  lastAt: number;
  /** Exact for reasons after the signature check; a lower bound for BEFORE_AUTH reasons (writes are throttled). */
  count: number;
}

export interface Health {
  lastEventAt: number | null;
  lastEventKind: "check" | "watch" | null;
  lastErrorAt: number | null;
  lastErrorReason: RejectReason | null;
  rejected: Partial<Record<RejectReason, Rejection>>;
  unmapped: { repoKey: string; at: number }[];
  /** What the consumer couldn't do, newest first, at most 10 (for example no default space, fields left out). */
  notes: HealthNote[];
}

export interface HealthNote {
  reason: string;
  detail?: string;
  at: number;
}

export const MAX_NOTES = 10;

export function emptyHealth(): Health {
  return {
    lastEventAt: null,
    lastEventKind: null,
    lastErrorAt: null,
    lastErrorReason: null,
    rejected: {},
    unmapped: [],
    notes: [],
  };
}

/** Reads a stored value defensively: anything malformed becomes an empty record. */
export function asHealth(value: unknown): Health {
  if (!value || typeof value !== "object") return emptyHealth();
  const v = value as Partial<Health>;
  return {
    lastEventAt: typeof v.lastEventAt === "number" ? v.lastEventAt : null,
    lastEventKind:
      v.lastEventKind === "check" || v.lastEventKind === "watch"
        ? v.lastEventKind
        : null,
    lastErrorAt: typeof v.lastErrorAt === "number" ? v.lastErrorAt : null,
    lastErrorReason:
      typeof v.lastErrorReason === "string"
        ? (v.lastErrorReason as RejectReason)
        : null,
    rejected:
      v.rejected && typeof v.rejected === "object" ? { ...v.rejected } : {},
    unmapped: Array.isArray(v.unmapped)
      ? v.unmapped.slice(0, MAX_UNMAPPED)
      : [],
    notes: Array.isArray(v.notes) ? v.notes.slice(0, MAX_NOTES) : [],
  };
}

export function withAccepted(
  health: Health,
  kind: "check" | "watch",
  now: number,
): Health {
  return { ...health, lastEventAt: now, lastEventKind: kind };
}

/** Whether a rejection should be written now (throttles BEFORE_AUTH reasons). */
export function shouldRecord(
  health: Health,
  reason: RejectReason,
  now: number,
): boolean {
  if (!BEFORE_AUTH.has(reason)) return true;
  const last = health.rejected[reason]?.lastAt ?? 0;
  return now - last >= BEFORE_AUTH_WRITE_INTERVAL_MS;
}

export function withRejection(
  health: Health,
  reason: RejectReason,
  now: number,
  repoKey?: string,
): Health {
  const previous = health.rejected[reason];
  const rejected = {
    ...health.rejected,
    [reason]: { lastAt: now, count: (previous?.count ?? 0) + 1 },
  };
  let unmapped = health.unmapped;
  if (reason === "unmapped" && repoKey) {
    unmapped = [
      { repoKey, at: now },
      ...health.unmapped.filter((u) => u.repoKey !== repoKey),
    ].slice(0, MAX_UNMAPPED);
  }
  return {
    ...health,
    lastErrorAt: now,
    lastErrorReason: reason,
    rejected,
    unmapped,
  };
}

/** Records a consumer note once per reason and detail: the newest replaces an older identical one. */
export function withNote(
  health: Health,
  reason: string,
  now: number,
  detail?: string,
): Health {
  const kept = health.notes.filter(
    (n) => !(n.reason === reason && n.detail === detail),
  );
  const note: HealthNote =
    detail === undefined ? { reason, at: now } : { reason, detail, at: now };
  return { ...health, notes: [note, ...kept].slice(0, MAX_NOTES) };
}
