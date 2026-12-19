// The ingest web trigger's logic (BUILD_BRIEF 5.1, 7.2), with storage and the queue behind ports so it stays pure
// and testable. Order: size, signature, JSON, schema, sample, mapping, nonce, store, push, health, accepted.
// A live result (domain/live.ts: a live check's two, or a repository scan's one) is signed with its request's key
// instead of the site's secret: it is tried only when the site's secret can't verify the request and the body names
// the repository the open request is for, and it skips the mapping rule, since it never comes from the site's own
// pipelines.
// A failure after the nonce is written releases the nonce, so the relay's retry with the same event_id is not
// taken for a duplicate. Logs carry the output, a reason and, once authenticated, the event id and kind only.

import {
  MAX_BODY_BYTES,
  SIGNATURE_HEADER,
  findHeader,
  isDecisionQuery,
  validateDecisionQuery,
  validateEvent,
  verifySignature,
  type DecisionQuery,
  type ModelpinEvent,
} from "@modelpin/contract";
import type { GateAnswer } from "./gate";
import {
  admits,
  isLiveRepo,
  isOpen,
  isScanRequest,
  LIVE_DEMO_MODEL,
  LIVE_DEMO_REPO,
  LIVE_MAX_MODELS,
  liveSigningKey,
  scanRepoKey,
  withAdmitted,
  type LiveRequest,
} from "./live";
import type { Target } from "./apply";
import {
  asHealth,
  shouldRecord,
  withAccepted,
  withRejection,
  type Health,
  type RejectReason,
} from "./health";

export type IngestOutput =
  | "accepted"
  | "duplicate"
  | "bad-request"
  | "unmapped"
  | "unauthorized"
  | "too-large"
  | "error"
  | "decision-go"
  | "decision-no-go"
  | "decision-none";

export interface WebTriggerRequest {
  body?: unknown;
  headers?: Record<string, string[] | string | undefined>;
}

export interface IngestPorts {
  /** The signing secret, or null before an admin creates one. */
  secret(): Promise<string | null>;
  /** Whether any repository is mapped; the unmapped rule applies only then. Read from the mappings themselves,
   * never from a stored count, so no stale write can switch the rule off. */
  anyMapping(): Promise<boolean>;
  isMapped(repoKey: string): Promise<boolean>;
  /** Writes the nonce with a 15-minute time to live; "exists" only for the store's key-conflict error. */
  claimNonce(eventId: string): Promise<"claimed" | "exists">;
  releaseNonce(eventId: string): Promise<void>;
  storeEvent(event: ModelpinEvent): Promise<void>;
  enqueue(eventId: string): Promise<void>;
  readHealth(): Promise<unknown>;
  writeHealth(health: Health): Promise<void>;
  log(entry: Record<string, unknown>): void;
  nowMs(): number;
  /** The answer to a decision query (domain/gate.ts), read from storage; nothing is written. */
  decisionFor(query: DecisionQuery): Promise<GateAnswer>;
  /** The live demo, when this installation is set up for it. */
  live?: LiveIngestPorts;
}

export interface LiveIngestPorts {
  /** Records where a scan's work items go, under its event id, before the scan is queued. */
  markScanEvent(eventId: string, target: Target): Promise<void>;
  /** The demo secret (an encrypted Forge variable), or null when it isn't set. */
  demoSecret(): string | null;
  readRequest(): Promise<LiveRequest | null>;
  writeRequest(request: LiveRequest): Promise<void>;
}

export interface IngestResult {
  outputKey: IngestOutput;
}

const OUTPUT_FOR: Record<RejectReason, IngestOutput> = {
  "no-body": "bad-request",
  "too-large": "too-large",
  "no-secret": "unauthorized",
  "malformed-signature": "unauthorized",
  "stale-signature": "unauthorized",
  "bad-signature": "unauthorized",
  "not-json": "bad-request",
  schema: "bad-request",
  sample: "bad-request",
  unmapped: "unmapped",
  "live-demo": "unauthorized",
  "store-failed": "error",
};

/** How far ahead of this server an event's sent_at may be: the same 300 s as the signature timestamp. */
export const SENT_AT_SKEW_SECONDS = 300;

export type Verified =
  { ok: true; event: ModelpinEvent } | { ok: false; reason: RejectReason };

type Signed = { ok: true; parsed: unknown } | { ok: false; reason: RejectReason };

/** Size, signature and JSON: the same for an event and a decision query. */
function verifySigned(
  request: WebTriggerRequest,
  secret: string | null,
  nowSeconds: number,
): Signed {
  const body = request.body;
  if (typeof body !== "string") return { ok: false, reason: "no-body" };
  if (Buffer.byteLength(body, "utf8") > MAX_BODY_BYTES)
    return { ok: false, reason: "too-large" };
  if (!secret) return { ok: false, reason: "no-secret" };
  const header = findHeader(request.headers, SIGNATURE_HEADER);
  const signature = verifySignature(secret, header, body, nowSeconds);
  if (signature === "malformed")
    return { ok: false, reason: "malformed-signature" };
  if (signature === "stale") return { ok: false, reason: "stale-signature" };
  if (signature === "mismatch") return { ok: false, reason: "bad-signature" };
  try {
    return { ok: true, parsed: JSON.parse(body) as unknown };
  } catch {
    return { ok: false, reason: "not-json" };
  }
}

/** Not in the future by more than the signature window. */
function sentAtFits(sentAt: string, nowSeconds: number): boolean {
  const ms = Date.parse(sentAt);
  return (
    Number.isFinite(ms) && ms <= (nowSeconds + SENT_AT_SKEW_SECONDS) * 1000
  );
}

/** A decision query signed with the site's secret, or why not; null when the body isn't a query at all. */
export function verifyQuery(
  request: WebTriggerRequest,
  secret: string | null,
  nowSeconds: number,
): { ok: true; query: DecisionQuery } | { ok: false; reason: RejectReason } | null {
  const signed = verifySigned(request, secret, nowSeconds);
  if (!signed.ok || !isDecisionQuery(signed.parsed)) return null;
  const query = validateDecisionQuery(signed.parsed);
  if (!query || !sentAtFits(query.sent_at, nowSeconds))
    return { ok: false, reason: "schema" };
  return { ok: true, query };
}

/** Everything that needs no storage: size, signature, JSON, schema and the sample flag (5.1). */
export function verifyRequest(
  request: WebTriggerRequest,
  secret: string | null,
  nowSeconds: number,
): Verified {
  const signed = verifySigned(request, secret, nowSeconds);
  if (!signed.ok) return signed;
  const valid = validateEvent(signed.parsed);
  if (!valid.ok) return { ok: false, reason: "schema" };
  // A future sent_at would pin the watch-recency marker and freeze later watches (security review F2), so it
  // may be ahead of this server by no more than the signature window.
  if (!sentAtFits(valid.event.sent_at, nowSeconds))
    return { ok: false, reason: "schema" };
  if (valid.event.sample) return { ok: false, reason: "sample" };
  return { ok: true, event: valid.event };
}

/** Reasons a request signed with a live request's key gets from the site's own secret. */
const LIVE_RETRY: ReadonlySet<RejectReason> = new Set([
  "no-secret",
  "bad-signature",
]);

type LiveVerified =
  | { ok: true; event: ModelpinEvent; request: LiveRequest }
  | { ok: false; reason: RejectReason | null };

/**
 * A live result: signed with the open request's key, and the first scan or check of that request (or a resend of
 * it). A live check's results are for the demo repository; a repository scan's one result is a scan of exactly the
 * repository its request named. `reason: null` means it isn't a live result at all, so the site's own reason stands.
 */
async function verifyLive(
  ports: LiveIngestPorts,
  request: WebTriggerRequest,
  nowMs: number,
): Promise<LiveVerified> {
  // Cheap first: a live result names a GitHub repository, so other requests never cost a storage read.
  if (typeof request.body !== "string" || !request.body.includes('"github:'))
    return { ok: false, reason: null };
  const secret = ports.demoSecret();
  if (!secret) return { ok: false, reason: null };
  const open = await ports.readRequest();
  if (!open) return { ok: false, reason: null };
  const repoKey = isScanRequest(open) ? scanRepoKey(open.repo) : LIVE_DEMO_REPO;
  if (!request.body.includes(repoKey)) return { ok: false, reason: null };
  const verified = verifyRequest(
    request,
    liveSigningKey(secret, open.id),
    Math.floor(nowMs / 1000),
  );
  if (!verified.ok)
    return {
      ok: false,
      reason: verified.reason === "bad-signature" ? null : verified.reason,
    };
  // Signed for this site's last request, which has closed (30 minutes passed, or the admin cancelled it): a late
  // live result, so Health says "live demo" instead of blaming the site's own secret (defect review, 12 Nov 2026).
  if (!isOpen(open, nowMs)) return { ok: false, reason: "live-demo" };
  const event = verified.event;
  // Signed for this request but not what it sends: refused, and said so in Health. A scan's one result is a scan
  // (admits refuses a check) of the repository it named, and its rows are capped by the event schema.
  const unexpected = isScanRequest(open)
    ? event.source.repo_key !== repoKey || event.kind !== "watch"
    : !isLiveRepo(event.source.repo_key) ||
      (event.kind === "watch" &&
        event.watch.models.length > LIVE_MAX_MODELS) ||
      (event.kind === "check" && event.check.from_model !== LIVE_DEMO_MODEL);
  if (unexpected || !admits(open, event.kind, event.event_id))
    return { ok: false, reason: "live-demo" };
  return { ok: true, event, request: open };
}

async function recordRejection(
  ports: IngestPorts,
  reason: RejectReason,
  repoKey?: string,
): Promise<void> {
  try {
    const now = ports.nowMs();
    const health = asHealth(await ports.readHealth());
    if (shouldRecord(health, reason, now))
      await ports.writeHealth(withRejection(health, reason, now, repoKey));
  } catch {
    // Health is best effort: it never changes the answer.
  }
}

export function makeIngest(
  ports: IngestPorts,
): (request: WebTriggerRequest) => Promise<IngestResult> {
  const reject = async (
    reason: RejectReason,
    repoKey?: string,
  ): Promise<IngestResult> => {
    ports.log({ op: "ingest", output: OUTPUT_FOR[reason], reason });
    await recordRejection(ports, reason, repoKey);
    return { outputKey: OUTPUT_FOR[reason] };
  };

  return async (request) => {
    const bytes =
      typeof request.body === "string"
        ? Buffer.byteLength(request.body, "utf8")
        : 0;
    let secret: string | null;
    try {
      secret = await ports.secret();
    } catch {
      ports.log({
        op: "ingest",
        output: "error",
        reason: "secret-read-failed",
      });
      return { outputKey: "error" };
    }
    const nowSeconds = Math.floor(ports.nowMs() / 1000);
    // A decision query is signed with the site's own secret only: never a live request's key.
    const query = verifyQuery(request, secret, nowSeconds);
    if (query) return query.ok ? answer(query.query, bytes) : reject(query.reason);
    const verified = verifyRequest(request, secret, nowSeconds);
    if (!verified.ok) {
      if (!ports.live || !LIVE_RETRY.has(verified.reason))
        return reject(verified.reason);
      let live: LiveVerified;
      try {
        live = await verifyLive(ports.live, request, ports.nowMs());
      } catch {
        ports.log({ op: "ingest", output: "error", reason: "live-read-failed" });
        return { outputKey: "error" };
      }
      if (!live.ok) return reject(live.reason ?? verified.reason);
      const liveId = {
        eventId: live.event.event_id,
        kind: live.event.kind,
        bytes,
        live: true,
      };
      // A scan's work items go where the admin chose: recorded under its event id before it is queued, so the
      // consumer finds it whenever it runs, even after a newer request replaced this one.
      if (isScanRequest(live.request)) {
        try {
          await ports.live.markScanEvent(
            live.event.event_id,
            live.request.target,
          );
        } catch {
          ports.log({
            op: "ingest",
            output: "error",
            reason: "live-write-failed",
            ...liveId,
          });
          return { outputKey: "error" };
        }
      }
      const admitted = await admit(live.event, liveId);
      // The page finds a live result through the event ids on the request. A resend of an accepted event comes back
      // "duplicate", so it records them too; a failed write answers "error", so the relay sends again (defect
      // review, 12 Nov 2026: the result used to be in while the page waited 30 minutes for it).
      if (
        admitted.outputKey === "accepted" ||
        admitted.outputKey === "duplicate"
      ) {
        try {
          const event = live.event;
          // Read again just before writing, so a cancel or a newer request from the last moments isn't undone by
          // the copy read when the result came in (security review S5, 15 Nov 2026). A cancel is kept; the result
          // is recorded on it, since it was already admitted.
          const current = await ports.live.readRequest();
          if (!current || current.id !== live.request.id) return admitted;
          await ports.live.writeRequest(
            withAdmitted(
              current,
              event.kind,
              event.event_id,
              ports.nowMs(),
              event.kind === "watch"
                ? {
                    commit: event.source.commit,
                    branch: event.source.branch,
                    registryAt: event.watch.registry_newest_fetched_at,
                  }
                : undefined,
            ),
          );
        } catch {
          ports.log({
            op: "ingest",
            output: "error",
            reason: "live-write-failed",
            ...liveId,
          });
          return { outputKey: "error" };
        }
      }
      return admitted;
    }
    const event = verified.event;
    const id = { eventId: event.event_id, kind: event.kind, bytes };
    // The demo repository's results come only through a live request, so the live demo's label never lands on
    // anything a site's own pipeline sends.
    if (isLiveRepo(event.source.repo_key)) return reject("live-demo");

    const refused = await unmapped(event.source.repo_key, id);
    return refused ?? admit(event, id);
  };

  /** Once any repository is mapped, an unmapped one is refused (5.1); null when this one may go on. */
  async function unmapped(
    repoKey: string,
    id: Record<string, unknown>,
  ): Promise<IngestResult | null> {
    try {
      if ((await ports.anyMapping()) && !(await ports.isMapped(repoKey))) {
        ports.log({
          op: "ingest",
          output: "unmapped",
          reason: "unmapped",
          ...id,
        });
        await recordRejection(ports, "unmapped", repoKey);
        return { outputKey: "unmapped" };
      }
    } catch {
      ports.log({
        op: "ingest",
        output: "error",
        reason: "mapping-read-failed",
        ...id,
      });
      return { outputKey: "error" };
    }
    return null;
  }

  /**
   * The merge gate's question (domain/gate.ts). Read-only: no nonce, no stored event, no Health entry, so the
   * relay's retry of the same body gets the same answer. The demo repository's checks come only through a live
   * request, so a query about it is refused like its events.
   */
  async function answer(
    query: DecisionQuery,
    bytes: number,
  ): Promise<IngestResult> {
    const id = { eventId: query.event_id, kind: "decision-query", bytes };
    if (isLiveRepo(query.repo_key)) return reject("live-demo");
    const refused = await unmapped(query.repo_key, id);
    if (refused) return refused;
    let gate: GateAnswer;
    try {
      gate = await ports.decisionFor(query);
    } catch {
      ports.log({
        op: "ingest",
        output: "error",
        reason: "decision-read-failed",
        ...id,
      });
      return { outputKey: "error" };
    }
    const outputKey: IngestOutput = `decision-${gate}`;
    ports.log({ op: "ingest", output: outputKey, ...id });
    return { outputKey };
  }

  /** Nonce, store, queue and health: the same for a site's own result and a live one. */
  async function admit(
    event: ModelpinEvent,
    id: Record<string, unknown>,
  ): Promise<IngestResult> {
    let claim: "claimed" | "exists";
    try {
      claim = await ports.claimNonce(event.event_id);
    } catch {
      ports.log({
        op: "ingest",
        output: "error",
        reason: "nonce-failed",
        ...id,
      });
      return { outputKey: "error" };
    }
    if (claim === "exists") {
      ports.log({ op: "ingest", output: "duplicate", ...id });
      return { outputKey: "duplicate" };
    }

    try {
      await ports.storeEvent(event);
      await ports.enqueue(event.event_id);
    } catch {
      try {
        await ports.releaseNonce(event.event_id);
      } catch {
        // The nonce expires after 15 minutes anyway.
      }
      ports.log({
        op: "ingest",
        output: "error",
        reason: "store-failed",
        ...id,
      });
      await recordRejection(ports, "store-failed");
      return { outputKey: "error" };
    }

    try {
      await ports.writeHealth(
        withAccepted(
          asHealth(await ports.readHealth()),
          event.kind,
          ports.nowMs(),
        ),
      );
    } catch {
      // Best effort.
    }
    ports.log({ op: "ingest", output: "accepted", ...id });
    return { outputKey: "accepted" };
  }
}
