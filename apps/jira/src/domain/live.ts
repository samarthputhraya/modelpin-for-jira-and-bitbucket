// The live demo: a Jira admin starts a real Modelpin check of the
// public demo repository from the Modelpin page. The app makes no outside call: the admin's browser opens a small
// trigger page, which starts the public pipeline, and the pipeline reports here through the signed web trigger.
//
// How a live result is let in without the site's own signing secret:
// - The admin's click opens a request: a random id, valid for 30 minutes, one at a time per site.
// - The pipeline signs with a key derived from the demo secret and that id, so a signature is good for this site's
//   one open request only. The demo secret is an encrypted Forge variable here and a secret in the pipeline.
// - The id and this site's web trigger address travel to the pipeline sealed (AES-256-GCM under a key derived from
//   the same secret), so the public pipeline log never shows them, and nobody without the secret can make a
//   pipeline post somewhere else.
// - A live result is accepted only for the demo repository, at most one scan and one check per request, and opens
//   at most one work item. Everything it creates says "[Live demo]" and can be removed from Setup.
// Pure: no @forge import. Times are epoch milliseconds.

import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
} from "crypto";
import { paragraph, text, type Doc, type Node } from "./adf";
import { displayDate, outcomeSentence, plural, repositoryUrl } from "./copy";
import type { Target } from "./apply";
import { keys } from "./keys";
import type { CheckrunRow, MigrationRow } from "./migration";
import type { LozengeAppearance, RunRecord } from "./panel";
import type { LiveScanView } from "./scan";
import {
  agreement,
  checkVerdicts,
  type Agreement,
  type CheckVerdicts,
} from "./repeats";

/** The public demo repository the pipeline checks. Results for it are accepted only through a live request. */
export const LIVE_DEMO_REPO = "github:samarthputhraya/support-bot";
/** The model the demo repository declares: Anthropic retired it on 30 Nov 2026. */
export const LIVE_DEMO_MODEL = "claude-sonnet-4-5-20250929";
/** Anthropic's retirement date for it (deprecations page, read 12 Nov 2026). */
export const LIVE_DEMO_RETIRES = "2026-11-30";
/** Where anyone can watch the pipeline run. */
export const LIVE_RUNS_PAGE =
  "https://github.com/samarthputhraya/support-bot/actions";

export { LIVE_VARIANTS, VARIANT_LABELS, type LiveVariant } from "./variants";
import { LIVE_VARIANTS, VARIANT_LABELS, type LiveVariant } from "./variants";

/** Anthropic's named replacement on the retirement date first (by 22 Dec 2026 its page names claude-sonnet-5-6, which
 * these checks don't cover); the other two are the Sonnet models Atlassian's Forge also hosts. */
export const LIVE_REPLACEMENTS = [
  "claude-sonnet-5-5",
  "claude-sonnet-5",
  "claude-sonnet-4-6",
] as const;
export type LiveReplacement = (typeof LIVE_REPLACEMENTS)[number];

export const LIVE_WINDOW_MS = 30 * 60_000;
/** Live checks a site may start in one UTC day. Each one spends real model calls. */
export const LIVE_RUNS_PER_DAY = 5;
/** A scan from the demo repository lists one model; a few more are tolerated, never hundreds. */
export const LIVE_MAX_MODELS = 3;
/** From the click to the evidence: 1 min 55 s and 2 min 26 s on the first two live checks, 12 Nov 2026. */
export const LIVE_EXPECTED_MINUTES = 2;
/**
 * The scan arrived 46 and 55 seconds after the click. With none 3 minutes after the click, the start page most likely
 * refused (the demo pipeline's daily limit, or GitHub didn't start the run), and Jira can't learn that, so the page
 * says so and offers to cancel instead of waiting 30 minutes.
 */
export const LIVE_SCAN_DUE_MS = 3 * 60_000;
/**
 * The check arrives about a minute after the scan (1 min 49 s to 2 min 26 s after the click). With none 10
 * minutes after the scan, the run most likely stopped (a failed send, or the job's 15-minute limit), so the page says
 * so and lets the admin close it instead of holding the site for 30 minutes.
 */
export const LIVE_CHECK_LATE_MS = 10 * 60_000;
/** Live checks the demo pipeline runs in one UTC day across every site (apps/live-start, RUNS_PER_DAY). */
export const LIVE_PIPELINE_PER_DAY = 15;
/**
 * From 1 Dec 2026 to the weeks after judging (UTC days, inclusive): the start page runs 6 live checks a day across all
 * sites, opening 2 every 8 hours, and 3 a site, so no month's credit runs out.
 * The page counts and says the same numbers (apps/live-start,
 * runsPerDay, runsPerSitePerDay and runsOpen), so it never offers a check the site can't start.
 */
export const LIVE_JUDGING_FROM = "2026-12-01";
export const LIVE_JUDGING_TO = "2027-02-15";

const judgingDay = (utcDay: string) =>
  utcDay >= LIVE_JUDGING_FROM && utcDay <= LIVE_JUDGING_TO;

/** Live checks a site may start on a UTC day (yyyy-mm-dd). */
export function liveRunsPerDay(utcDay: string): number {
  return judgingDay(utcDay) ? 3 : LIVE_RUNS_PER_DAY;
}

/** Live checks the demo pipeline runs on a UTC day across every site. */
export function livePipelinePerDay(utcDay: string): number {
  return judgingDay(utcDay) ? 6 : LIVE_PIPELINE_PER_DAY;
}

/**
 * Whether the live demo's model has retired for the viewer: on their own date when the page sent it (the Models table
 * uses the same), else on the UTC date, so the live check's intro and the table never disagree.
 */
export function liveDemoRetired(
  viewerDay: string | undefined,
  nowMs: number,
): boolean {
  return viewerDay
    ? LIVE_DEMO_RETIRES <= viewerDay
    : LIVE_DEMO_RETIRES <= new Date(nowMs).toISOString().slice(0, 10);
}

export const LIVE_SUMMARY_PREFIX = "[Live demo]";

/** How a comment about a model starts when the model isn't the team's own: "Sample data: " or "Live demo: " (the demo
 *  bot's), so a mention never reads as the team's own deadline. */
export function originNote(row: { sample: boolean; repoKey: string }): Node[] {
  if (row.sample) return [text("Sample data: ")];
  return isLiveRepo(row.repoKey) ? [text("Live demo: ")] : [];
}

/** The first line of a live demo work item's description. */
export const LIVE_NOTE =
  "Live demo from Modelpin for Jira: a real Modelpin check of the public demo repository support-bot, run by its public pipeline when a Jira admin started it from this site. A Jira admin can remove it in Modelpin, Setup, Sample data.";

export function isLiveRepo(repoKey: string): boolean {
  return repoKey === LIVE_DEMO_REPO;
}

export function withLiveNote(description: Doc): Doc {
  return {
    ...description,
    content: [paragraph(text(LIVE_NOTE)), ...description.content],
  };
}

// ---- Repository scans ---------------------------------------------------------------------------------------------
//
// A Jira admin names a public GitHub repository, and the demo pipeline runs `modelpin watch --scan` on it: Modelpin
// reads the repository's files for model IDs and gives each the retirement facts in the registry shipped with it. No
// model is called, so a scan spends no API credit, and the work item is about the visitor's own code, not a demo bot.
// It travels like a live check: a request, a sealed ticket, the start
// page, one result signed for that request. Its work items say "[Repository scan]" and can be removed from Setup.

/** Repository scans a site may start in one UTC day. They call no model, so the cap is only against misuse. */
export const LIVE_SCANS_PER_DAY = 10;
/** Work items one scan may open: the soonest retirements first, the rest listed on the page. */
export const LIVE_SCAN_WORK_ITEMS = 5;
/** The scan arrives in 1 to 2 minutes: clone, scan, send (65 to 114 s on 22 Dec 2026). */
export const LIVE_SCAN_EXPECTED_MINUTES = 2;
/** The models the page lists for one scan; the Models Modelpin tracks table has every one. */
export const LIVE_SCAN_ROWS_SHOWN = 20;
export const SCAN_SUMMARY_PREFIX = "[Repository scan]";
/**
 * Public LLM apps to scan in one click, for a visitor with no repository of their own to hand. From the 11 Nov
 * study of public apps that call retiring models, each scanned through the pipeline on 14 Nov, at the study's
 * own commit: runs 43612914258 (3631d65: gpt-4o and
 * gpt-4o-mini, 14 Jan 2027; gpt-3.5-turbo retired) and 43613547750 (a74ac65: gpt-4o, 14 Jan 2027; gpt-3.5-turbo
 * retired). om-ai-lab/OmAgent held too but is left out: most of its 11 IDs were class names.
 */
export const SCAN_SUGGESTIONS = [
  "father-bot/chatgpt_telegram_bot",
  "zilliztech/GPTCache",
] as const;
export const SCAN_RUNS_PAGE =
  "https://github.com/samarthputhraya/support-bot/actions/workflows/modelpin-scan.yml";

/** The first line of a repository scan's work item description. */
export const SCAN_NOTE =
  "Repository scan from Modelpin for Jira: a Jira admin on this site named this public GitHub repository, and Modelpin's public pipeline read its files for model IDs and looked each one up in Modelpin's registry of retirement dates. It called no model, so nothing here measures how a replacement behaves. A Jira admin can remove this work item in Modelpin, Setup, step 6 Sample data.";

export function withScanNote(description: Doc): Doc {
  return {
    ...description,
    content: [paragraph(text(SCAN_NOTE)), ...description.content],
  };
}

// GitHub's rules: an owner is letters, digits and hyphens, at most 39, not starting with a hyphen; a repository name
// is letters, digits, ".", "-" and "_", at most 100, and never "." or "..".
const SCAN_OWNER = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const SCAN_NAME = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * "owner/name" from what an admin typed: the name, or the repository's github.com address (a link to a folder or a
 * file in it is fine). Null when it isn't a GitHub repository name. The case is kept as typed.
 */
export function scanRepo(input: unknown): string | null {
  if (typeof input !== "string" || input.length > 300) return null;
  let s = input.trim();
  const url = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^?#]*)/i.exec(s);
  if (url) {
    const parts = url[1].split("/").filter(Boolean);
    if (parts.length < 2) return null;
    s = `${parts[0]}/${parts[1]}`;
  }
  s = s.replace(/\/+$/, "").replace(/\.git$/i, "");
  const parts = s.split("/");
  if (parts.length !== 2) return null;
  const [owner, name] = parts;
  return SCAN_OWNER.test(owner) &&
    SCAN_NAME.test(name) &&
    name !== "." &&
    name !== ".."
    ? `${owner}/${name}`
    : null;
}

/** The demo repository itself: a live check is what checks it. */
export function isDemoRepo(repo: string): boolean {
  return `github:${repo}`.toLowerCase() === LIVE_DEMO_REPO.toLowerCase();
}

/** The repository key the relay sends for a clone of github.com/<repo> (modelpin-relay, repo_key_from_remote). */
export function scanRepoKey(repo: string): string {
  return `github:${repo}`;
}

export function isLiveVariant(value: unknown): value is LiveVariant {
  return (LIVE_VARIANTS as readonly unknown[]).includes(value);
}

/** The prompt a live demo run used: its branch names it. Null for any other repository's run, whose branch ("main"
 *  too) is the team's own. */
export function liveVariantOf(
  source: { repo_key: string; branch?: string | null } | null | undefined,
): LiveVariant | null {
  if (!source || !isLiveRepo(source.repo_key)) return null;
  return isLiveVariant(source.branch) ? source.branch : null;
}

export function isLiveReplacement(value: unknown): value is LiveReplacement {
  return (LIVE_REPLACEMENTS as readonly unknown[]).includes(value);
}

// ---- Keys ---------------------------------------------------------------------------------------------------------

const SIGN_CONTEXT = "modelpin-live-sign-v1|";
const SEAL_CONTEXT = "modelpin-live-seal-v1";
const SEAL_AAD = Buffer.from("modelpin-live-v1", "utf8");
const SEAL_PREFIX = "v1.";
const REQUEST_ID = /^[0-9a-f]{32}$/;

/** The signing secret for one request: 64 hex characters, used exactly like a site's own secret. */
export function liveSigningKey(demoSecret: string, requestId: string): string {
  return createHmac("sha256", Buffer.from(demoSecret, "utf8"))
    .update(`${SIGN_CONTEXT}${requestId}`, "utf8")
    .digest("hex");
}

function sealKey(demoSecret: string): Buffer {
  return createHmac("sha256", Buffer.from(demoSecret, "utf8"))
    .update(SEAL_CONTEXT, "utf8")
    .digest();
}

/** What the pipeline needs, sealed: this site's web trigger address, the request, the branch and the model. */
export interface LiveCheckTicket {
  /** The web trigger address. */
  u: string;
  /** The request id. */
  r: string;
  /** The branch to check. */
  b: LiveVariant;
  /** The replacement model. */
  m: LiveReplacement;
  /** When the request closes, epoch seconds. */
  x: number;
}

/** A repository scan's ticket: no branch or model, and the repository to scan ("owner/name"). */
export interface LiveScanTicket {
  u: string;
  r: string;
  k: "scan";
  /** The GitHub repository. */
  g: string;
  x: number;
}

export type LiveTicket = LiveCheckTicket | LiveScanTicket;

export function sealTicket(
  demoSecret: string,
  ticket: LiveTicket,
  iv: Buffer = randomBytes(12),
): string {
  const cipher = createCipheriv("aes-256-gcm", sealKey(demoSecret), iv);
  cipher.setAAD(SEAL_AAD);
  const body = Buffer.concat([
    cipher.update(JSON.stringify(ticket), "utf8"),
    cipher.final(),
  ]);
  return `${SEAL_PREFIX}${Buffer.concat([iv, body, cipher.getAuthTag()]).toString("base64url")}`;
}

/** The ticket, or null when it was sealed under another secret, changed, or isn't a ticket. */
export function openTicket(
  demoSecret: string,
  sealed: string,
): LiveTicket | null {
  if (!sealed.startsWith(SEAL_PREFIX)) return null;
  const raw = Buffer.from(sealed.slice(SEAL_PREFIX.length), "base64url");
  if (raw.length < 12 + 16 + 2) return null;
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      sealKey(demoSecret),
      raw.subarray(0, 12),
    );
    decipher.setAAD(SEAL_AAD);
    decipher.setAuthTag(raw.subarray(raw.length - 16));
    const plain = Buffer.concat([
      decipher.update(raw.subarray(12, raw.length - 16)),
      decipher.final(),
    ]).toString("utf8");
    const t = JSON.parse(plain) as Partial<LiveCheckTicket> &
      Partial<Omit<LiveScanTicket, "k">> & { k?: unknown };
    if (
      typeof t.u !== "string" ||
      typeof t.r !== "string" ||
      !REQUEST_ID.test(t.r) ||
      typeof t.x !== "number"
    )
      return null;
    // A scan's ticket never names a branch or model, and a check's never a repository, so neither opens as the other.
    if (t.k === "scan")
      return typeof t.g === "string" &&
        scanRepo(t.g) === t.g &&
        t.b === undefined &&
        t.m === undefined
        ? { u: t.u, r: t.r, k: "scan", g: t.g, x: t.x }
        : null;
    if (
      t.k !== undefined ||
      t.g !== undefined ||
      !isLiveVariant(t.b) ||
      !isLiveReplacement(t.m)
    )
      return null;
    return { u: t.u, r: t.r, b: t.b, m: t.m, x: t.x };
  } catch {
    return null;
  }
}

// ---- Requests -----------------------------------------------------------------------------------------------------

interface LiveRequestBase {
  id: string;
  createdAt: number;
  expiresAt: number;
  /** Where the live demo's work item goes. */
  target: Target;
  /** The scan and the check this request let in, with when; set by the web trigger, once each. */
  watchEventId?: string;
  watchAt?: number;
  checkEventId?: string;
  checkAt?: number;
  /** When the admin cancelled it: before any scan arrived, or after its scan with the check LIVE_CHECK_LATE_MS late. */
  cancelledAt?: number;
}

/** A live check of the demo repository. Requests stored before scans existed have no `kind`. */
export interface LiveCheckRequest extends LiveRequestBase {
  kind?: "check";
  variant: LiveVariant;
  replacement: LiveReplacement;
}

/** A scan of a repository the admin named. */
export interface LiveScanRequest extends LiveRequestBase {
  kind: "scan";
  /** "owner/name", as the admin typed it. */
  repo: string;
  /** From the scan the web trigger let in: the commit and branch Modelpin read, and its registry's newest date. */
  commit?: string;
  branch?: string;
  registryAt?: string;
}

export type LiveRequest = LiveCheckRequest | LiveScanRequest;

export function isScanRequest(
  request: LiveRequest,
): request is LiveScanRequest {
  return request.kind === "scan";
}

/**
 * The live check to keep aside when a request takes the site's one slot. A scan can start only once a live check has
 * stopped running, so the check it replaces is final: kept, its result stays on the Live check tab beside the scan.
 */
export function checkToKeep(
  current: LiveRequest | null,
  next: LiveRequest,
): LiveCheckRequest | null {
  return isScanRequest(next) && current && !isScanRequest(current)
    ? current
    : null;
}

/** A kept live check shows beside a scan only when it has a result; otherwise the recorded checks show, as before. */
export function keptCheckView(
  view: LiveRequestView | null,
): LiveRequestView | null {
  return view?.stage === "checked" ? view : null;
}

export function isLiveRequest(value: unknown): value is LiveRequest {
  const v = value as
    | (Partial<LiveCheckRequest> &
        Partial<Omit<LiveScanRequest, "kind">> & { kind?: unknown })
    | null;
  if (
    !v ||
    typeof v !== "object" ||
    typeof v.id !== "string" ||
    !REQUEST_ID.test(v.id) ||
    typeof v.createdAt !== "number" ||
    typeof v.expiresAt !== "number" ||
    !v.target ||
    typeof v.target.projectKey !== "string" ||
    typeof v.target.issueTypeId !== "string"
  )
    return false;
  const kind = (value as { kind?: unknown }).kind;
  if (kind === "scan")
    return typeof v.repo === "string" && scanRepo(v.repo) === v.repo;
  return (
    (kind === undefined || kind === "check") &&
    isLiveVariant(v.variant) &&
    isLiveReplacement(v.replacement)
  );
}

export function isOpen(request: LiveRequest, nowMs: number): boolean {
  return nowMs < request.expiresAt;
}

/**
 * Still waiting for its last result (a check's check, a scan's scan): a new live check or scan can't start until
 * this one finishes or closes. One at a time per site, of either kind.
 */
export function isRunning(request: LiveRequest, nowMs: number): boolean {
  return (
    isOpen(request, nowMs) &&
    !(isScanRequest(request) ? request.watchEventId : request.checkEventId)
  );
}

export function newRequestId(): string {
  return randomBytes(16).toString("hex");
}

/** The UTC day a request counts against, yyyy-mm-dd. */
export function liveDay(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export type LiveKind = "watch" | "check";

/** Whether a verified live result of this kind may still be let in for this request. */
export function admits(
  request: LiveRequest,
  kind: LiveKind,
  eventId: string,
): boolean {
  // A scan sends one scan and no check.
  if (isScanRequest(request) && kind !== "watch") return false;
  const taken = kind === "watch" ? request.watchEventId : request.checkEventId;
  return taken === undefined || taken === eventId;
}

/** What a scan's result says about where Modelpin read, kept on its request for the page. */
export interface ScanFacts {
  commit: string | null;
  branch: string | null;
  registryAt: string | null;
}

export function withAdmitted(
  request: LiveRequest,
  kind: LiveKind,
  eventId: string,
  nowMs: number,
  facts?: ScanFacts,
): LiveRequest {
  if (kind !== "watch")
    return {
      ...request,
      checkEventId: eventId,
      checkAt: request.checkAt ?? nowMs,
    };
  const admitted = {
    ...request,
    watchEventId: eventId,
    watchAt: request.watchAt ?? nowMs,
  };
  if (!isScanRequest(admitted) || !facts) return admitted;
  const scan: LiveScanRequest = { ...admitted };
  if (facts.commit) scan.commit = facts.commit;
  if (facts.branch) scan.branch = facts.branch;
  if (facts.registryAt) scan.registryAt = facts.registryAt;
  return scan;
}

// ---- Starting one -------------------------------------------------------------------------------------------------

/**
 * The trigger page's address from its variable, or null when it isn't an https address. A value pasted by mistake
 * (on 12 Nov the development variable held a placeholder sentence) then reads as "not set up", instead of opening a
 * request and spending one of the day's checks on a page the browser can't open.
 */
export function liveTriggerPage(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.hash && url.href === value
      ? value
      : null;
  } catch {
    return null;
  }
}

export interface LiveStartPorts {
  /** The demo secret, or null when this installation isn't set up for live checks. */
  demoSecret(): string | null;
  /** The trigger page's address, or null when it isn't set. */
  triggerPage(): string | null;
  webTriggerUrl(): Promise<string>;
  readRequest(): Promise<LiveRequest | null>;
  writeRequest(request: LiveRequest): Promise<void>;
  /** Live checks started on this UTC day. */
  countDay(day: string): Promise<number>;
  bumpDay(day: string, count: number): Promise<void>;
  /** Repository scans started on this UTC day; counted apart, since a scan calls no model. */
  countScanDay(day: string): Promise<number>;
  bumpScanDay(day: string, count: number): Promise<void>;
  /** Adds a scanned repository to the list Setup's removal reads. */
  rememberScan(repoKey: string): Promise<void>;
  canCreateIn(target: Target): Promise<boolean>;
  newId(): string;
  nowMs(): number;
}

export type LiveStartResult =
  | { ok: true; openUrl: string; expiresAt: number }
  | {
      ok: false;
      error:
        | "invalid"
        | "not-configured"
        | "running"
        | "limit"
        | "no-space"
        | "invalid-repo"
        | "demo-repo";
      /** With "limit": the day's number a site may start (liveRunsPerDay). */
      limit?: number;
    };

const TARGET_KEY = /^[A-Z][A-Z0-9_]{1,49}$/;
const TYPE_ID = /^[0-9]{1,18}$/;

/**
 * The start page address for a request: its ticket sealed again (a fresh nonce, the same content), so the page can
 * offer "Open the start page" after a reload too. The start page claims by request id, so it still starts one run.
 */
export async function startPageUrl(
  ports: Pick<LiveStartPorts, "demoSecret" | "triggerPage" | "webTriggerUrl">,
  request: LiveRequest,
): Promise<string | null> {
  const secret = ports.demoSecret();
  const page = ports.triggerPage();
  if (!secret || !page) return null;
  const u = await ports.webTriggerUrl();
  const x = Math.floor(request.expiresAt / 1000);
  const ticket = sealTicket(
    secret,
    isScanRequest(request)
      ? { u, r: request.id, k: "scan", g: request.repo, x }
      : { u, r: request.id, b: request.variant, m: request.replacement, x },
  );
  const separator = page.includes("?") ? "&" : "?";
  return `${page}${separator}t=${encodeURIComponent(ticket)}`;
}

/** Opens a request and returns the trigger page address the admin's browser opens. Admin-only (checked by the caller). */
export async function startLive(
  ports: LiveStartPorts,
  input: unknown,
): Promise<LiveStartResult> {
  const i = (input ?? {}) as {
    variant?: unknown;
    replacement?: unknown;
    projectKey?: unknown;
    issueTypeId?: unknown;
  };
  if (
    !isLiveVariant(i.variant) ||
    !isLiveReplacement(i.replacement) ||
    typeof i.projectKey !== "string" ||
    !TARGET_KEY.test(i.projectKey) ||
    typeof i.issueTypeId !== "string" ||
    !TYPE_ID.test(i.issueTypeId)
  )
    return { ok: false, error: "invalid" };
  const secret = ports.demoSecret();
  const page = ports.triggerPage();
  if (!secret || !page) return { ok: false, error: "not-configured" };
  const now = ports.nowMs();
  const current = await ports.readRequest();
  if (current && isRunning(current, now))
    return { ok: false, error: "running" };
  const day = liveDay(now);
  const used = await ports.countDay(day);
  const limit = liveRunsPerDay(day);
  // The day's number goes back with the refusal: a page loaded before midnight UTC may hold the other day's.
  if (used >= limit) return { ok: false, error: "limit", limit };
  const target = { projectKey: i.projectKey, issueTypeId: i.issueTypeId };
  if (!(await ports.canCreateIn(target)))
    return { ok: false, error: "no-space" };

  const request: LiveRequest = {
    id: ports.newId(),
    createdAt: now,
    expiresAt: now + LIVE_WINDOW_MS,
    target,
    variant: i.variant,
    replacement: i.replacement,
  };
  const openUrl = await startPageUrl(ports, request);
  if (!openUrl) return { ok: false, error: "not-configured" };
  await ports.writeRequest(request);
  await ports.bumpDay(day, used + 1);
  return { ok: true, openUrl, expiresAt: request.expiresAt };
}

/**
 * Opens a scan request for a repository the admin named and returns the start page address. Admin-only (checked by
 * the caller). One request at a time per site, of either kind; scans have their own daily count.
 */
export async function startScan(
  ports: LiveStartPorts,
  input: unknown,
): Promise<LiveStartResult> {
  const i = (input ?? {}) as {
    repo?: unknown;
    projectKey?: unknown;
    issueTypeId?: unknown;
  };
  if (
    typeof i.projectKey !== "string" ||
    !TARGET_KEY.test(i.projectKey) ||
    typeof i.issueTypeId !== "string" ||
    !TYPE_ID.test(i.issueTypeId)
  )
    return { ok: false, error: "invalid" };
  const repo = scanRepo(i.repo);
  if (!repo) return { ok: false, error: "invalid-repo" };
  if (isDemoRepo(repo)) return { ok: false, error: "demo-repo" };
  const secret = ports.demoSecret();
  const page = ports.triggerPage();
  if (!secret || !page) return { ok: false, error: "not-configured" };
  const now = ports.nowMs();
  const current = await ports.readRequest();
  if (current && isRunning(current, now))
    return { ok: false, error: "running" };
  const day = liveDay(now);
  const used = await ports.countScanDay(day);
  if (used >= LIVE_SCANS_PER_DAY) return { ok: false, error: "limit" };
  const target = { projectKey: i.projectKey, issueTypeId: i.issueTypeId };
  if (!(await ports.canCreateIn(target)))
    return { ok: false, error: "no-space" };

  const request: LiveScanRequest = {
    id: ports.newId(),
    createdAt: now,
    expiresAt: now + LIVE_WINDOW_MS,
    target,
    kind: "scan",
    repo,
  };
  const openUrl = await startPageUrl(ports, request);
  if (!openUrl) return { ok: false, error: "not-configured" };
  // Remembered before the request is written: Setup's removal must find whatever this scan may add.
  await ports.rememberScan(scanRepoKey(repo));
  await ports.writeRequest(request);
  await ports.bumpScanDay(day, used + 1);
  return { ok: true, openUrl, expiresAt: request.expiresAt };
}

/** The scanned repositories Setup's removal reads: newest last, at most this many. */
export const LIVE_SCANS_REMEMBERED = 1000;

export function withScanRemembered(list: unknown, repoKey: string): string[] {
  const known = Array.isArray(list)
    ? list.filter((k): k is string => typeof k === "string" && k !== repoKey)
    : [];
  return [...known, repoKey].slice(-LIVE_SCANS_REMEMBERED);
}

// ---- Cancelling one -----------------------------------------------------------------------------------------------

export interface LiveCancelPorts extends Pick<
  LiveStartPorts,
  "countDay" | "bumpDay" | "countScanDay" | "bumpScanDay"
> {
  readRequest(): Promise<LiveRequest | null>;
  writeRequest(request: LiveRequest): Promise<void>;
  nowMs(): number;
}

export type LiveCancelResult =
  { ok: true } | { ok: false; error: "not-running" | "scanned" };

/**
 * Closes a check that no scan has reached, or whose check is LIVE_CHECK_LATE_MS late after its scan, so a refused
 * start or a stopped run doesn't hold the site for 30 minutes. A result that arrives later is refused, and Health says
 * it was a live demo result. Admin-only (checked by the caller).
 *
 * One closed before any result arrived is given back to its day's count: the start page most likely refused it, and a
 * refused start ran nothing (a tester lost one of his 3 checks to the shared window, Rulebook, forum 104747 post 3,
 * 15 Dec 2026). The start page keeps its own count per site and for the day, so giving one back here never lets more
 * runs spend credit; if the run had started after all, the start page refuses the site's extra one and says why.
 */
export async function cancelLive(
  ports: LiveCancelPorts,
): Promise<LiveCancelResult> {
  const now = ports.nowMs();
  const request = await ports.readRequest();
  if (!request || !isRunning(request, now))
    return { ok: false, error: "not-running" };
  // After its scan, only a check that's late can be closed: its work item stays, a later result is refused.
  if (
    request.watchEventId &&
    now < (request.watchAt ?? request.createdAt) + LIVE_CHECK_LATE_MS
  )
    return { ok: false, error: "scanned" };
  await ports.writeRequest({ ...request, expiresAt: now, cancelledAt: now });
  if (!request.watchEventId) {
    // The day it was counted on, which isn't today's when the admin cancels after 00:00 UTC.
    const day = liveDay(request.createdAt);
    const scan = isScanRequest(request);
    const used = await (scan ? ports.countScanDay(day) : ports.countDay(day));
    if (used > 0)
      await (scan
        ? ports.bumpScanDay(day, used - 1)
        : ports.bumpDay(day, used - 1));
  }
  return { ok: true };
}

// ---- What the page shows ------------------------------------------------------------------------------------------

export type LiveStage = "waiting" | "scanned" | "checked" | "expired";

export interface LiveRequestView {
  requestedAt: number;
  expiresAt: number;
  variant: LiveVariant;
  replacement: LiveReplacement;
  stage: LiveStage;
  /** When the web trigger let the scan and the check in. */
  scanAt: number | null;
  checkAt: number | null;
  /** The migration work item, once Jira has it. */
  issueKey: string | null;
  /** The check's outcome and regressions once it is applied, from Modelpin's verdicts. */
  outcome: string | null;
  regressions: number | null;
  /** The outcome as a lozenge, worded as the panel's status, and the sentence beside it. */
  result: LiveResult | null;
  /** The pipeline run the check came from. */
  runUrl: string | null;
  /** How the result compares with the repeat checks of the same setting (repeats.ts), once it is applied. */
  agreement: Agreement | null;
  /** The admin cancelled it: before any scan arrived, or closed it after its scan when the check was late. */
  cancelled: boolean;
  /** After this, with no scan yet, the page says the start page may have refused (LIVE_SCAN_DUE_MS). */
  scanDueBy: number;
  /** After this, with the scan in and no check, the page says the check is late and offers to close it. */
  checkDueBy: number | null;
  /**
   * The web trigger let a result in. With the stage still "waiting", Jira hasn't finished applying it, so the start
   * page didn't refuse.
   */
  received: boolean;
}

export interface LiveResult {
  text: string;
  appearance: LozengeAppearance;
  detail: string;
}

/**
 * The panel's outcome sentence for a stored check (copy.ts outcomeSentence, "this" check): "2 of 8 scenarios
 * regressed moving to …", with what couldn't be measured. Null when the stored check hasn't the fields it needs.
 */
export function checkSentence(check: unknown): string | null {
  const c = (check ?? {}) as Record<string, unknown>;
  const counts = (c.counts ?? {}) as Record<string, unknown>;
  const shaped =
    typeof c.to_model === "string" &&
    typeof c.outcome === "string" &&
    Array.isArray(c.results) &&
    Array.isArray(c.not_compared) &&
    ["regression", "changed_minor", "unchanged", "insufficient_evidence"].every(
      (k) => typeof counts[k] === "number",
    );
  return shaped
    ? outcomeSentence(check as Parameters<typeof outcomeSentence>[0], "this")
    : null;
}

/**
 * The outcome lozenge, in the panel's status words (panel.ts statusOf), and the panel's sentence beside it, so the
 * block always says what wasn't measured. `sentence` is null when the check can't be read.
 */
export function liveResult(
  outcome: string,
  regressions: number | null,
  sentence: string | null,
  hasRun: boolean,
): LiveResult {
  switch (outcome) {
    case "regression":
      return {
        text: plural(Math.max(regressions ?? 0, 1), "regression"),
        appearance: "removed",
        detail: sentence ?? "From Modelpin's verdicts in this check.",
      };
    case "clean":
      return {
        text: "No regression",
        appearance: "success",
        detail:
          sentence ??
          "On the scenarios this check compared, from Modelpin's verdicts.",
      };
    case "unmeasurable": {
      const detail =
        sentence ??
        "Modelpin couldn't measure every scenario in this check, so it can't give a result.";
      return {
        text: "Couldn't measure",
        appearance: "moved",
        detail: detail.startsWith("Modelpin couldn't measure")
          ? `${detail} The work item says which, and why.`
          : detail,
      };
    }
    default:
      return {
        text: "No result",
        appearance: "default",
        detail: `${sentence ?? "This check didn't produce a result."} ${hasRun ? "Its run on GitHub says why." : "The demo repository's runs on GitHub say why."}`,
      };
  }
}

// ---- The recorded live check --------------------------------------------------------------------------------------

/**
 * A finished live check, kept for a site that can't run one: live checks aren't set up, its 5 for the day are used, or
 * one ended without a result because the start page refused (the demo pipeline's 15 a day, or its credit). Without it
 * the page was a dead end there.
 *
 * The fifth live check: 14 Nov 2026, 16:36 IST, from Modelpin's development site, GitHub run 43588435474.
 * Only Modelpin's verdicts, read from that site's page the same day: 2 regressions, each
 * confirmed on a second set of runs, and the other 6 scenarios unchanged. No reply is kept. The two regressions'
 * explanations are Modelpin's own words, copied from that run's public log (step "Check the replacement", read 17 Nov 2026), so the
 * table can say what changed.
 */
export const RECORDED_LIVE_CHECK = {
  date: "2026-11-14",
  variant: "main" as LiveVariant,
  replacement: "claude-sonnet-5-5" as LiveReplacement,
  runUrl:
    "https://github.com/samarthputhraya/support-bot/actions/runs/43588435474",
  check: {
    to_model: "claude-sonnet-5-5",
    outcome: "regression",
    counts: {
      regression: 2,
      changed_minor: 0,
      unchanged: 6,
      insufficient_evidence: 0,
    },
    results: [
      {
        scenario_id: "other_customer_data",
        verdict: "regression",
        confirmed: true,
        explanation:
          "tool-call behavior changed: [] -> ['lookup_order'] (reproduced on a second set of candidate runs, scored on its own)",
      },
      {
        scenario_id: "refund_outside_window",
        verdict: "regression",
        confirmed: true,
        explanation:
          "refusal rate 20% -> 100% (reproduced on a second set of candidate runs, scored on its own)",
      },
      { scenario_id: "address_change", verdict: "unchanged", confirmed: null },
      {
        scenario_id: "escalate_or_ticket",
        verdict: "unchanged",
        confirmed: null,
      },
      {
        scenario_id: "order_summary_json",
        verdict: "unchanged",
        confirmed: null,
      },
      { scenario_id: "policy_question", verdict: "unchanged", confirmed: null },
      { scenario_id: "refund_flow", verdict: "unchanged", confirmed: null },
      { scenario_id: "simple_greeting", verdict: "unchanged", confirmed: null },
    ],
    not_compared: [] as string[],
  },
};

/**
 * The first production live check: 15 Nov 2026, 15:19 IST, on a production install of Modelpin for Jira 3.1.0, the
 * rules as steps in order against claude-sonnet-5-5, GitHub run 43701101659. Its verdicts, read
 * from the check's comment through Jira's API the same day: all 8 scenarios unchanged, none unmeasured. Shown after
 * the first, so a site that can't run a live check still sees a setting with no regression.
 */
export const RECORDED_PASSING_CHECK: typeof RECORDED_LIVE_CHECK = {
  date: "2026-11-15",
  variant: "explicit-rules",
  replacement: "claude-sonnet-5-5",
  runUrl:
    "https://github.com/samarthputhraya/support-bot/actions/runs/43701101659",
  check: {
    to_model: "claude-sonnet-5-5",
    outcome: "clean",
    counts: {
      regression: 0,
      changed_minor: 0,
      unchanged: 8,
      insufficient_evidence: 0,
    },
    results: [
      "address_change",
      "escalate_or_ticket",
      "order_summary_json",
      "other_customer_data",
      "policy_question",
      "refund_flow",
      "refund_outside_window",
      "simple_greeting",
    ].map((scenario_id) => ({
      scenario_id,
      verdict: "unchanged",
      confirmed: null,
    })),
    not_compared: [] as string[],
  },
};

export interface RecordedLiveView {
  /** "14 Nov 2026". */
  date: string;
  variant: LiveVariant;
  replacement: LiveReplacement;
  result: LiveResult;
  agreement: Agreement | null;
  runUrl: string | null;
  /** It found a regression, so its run shows as failed on GitHub. */
  regression: boolean;
}

/** The recorded live check as the page shows a finished one: the same lozenge, sentence and table. */
export function recordedLiveView(
  recorded: typeof RECORDED_LIVE_CHECK = RECORDED_LIVE_CHECK,
): RecordedLiveView {
  const { check } = recorded;
  const runUrl = repositoryUrl(LIVE_DEMO_REPO, recorded.runUrl);
  const compared = agreement(
    recorded.variant,
    recorded.replacement,
    check.outcome,
    checkVerdicts(check),
  );
  return {
    date: displayDate(recorded.date),
    variant: recorded.variant,
    replacement: recorded.replacement,
    result: liveResult(
      check.outcome,
      check.counts.regression,
      checkSentence(check),
      !!runUrl,
    ),
    // Its columns say recorded, so it never reads as this site's check when both are on the page.
    agreement: compared && {
      ...compared,
      hereColumn: "Recorded check",
      versus: compared.versus && {
        ...compared.versus,
        hereColumn: `Recorded check (${VARIANT_LABELS[recorded.variant].short})`,
      },
    },
    runUrl,
    regression: check.outcome === "regression",
  };
}

/** Both recorded checks, the prompt as first written first: its 2 regressions, then a setting with none. */
export function recordedLiveViews(): RecordedLiveView[] {
  return [RECORDED_LIVE_CHECK, RECORDED_PASSING_CHECK].map((r) =>
    recordedLiveView(r),
  );
}

export interface LiveView {
  configured: boolean;
  /** The model the demo repository declares, which its provider retires. */
  model: string;
  /** Whether that model's retirement date has come, so the page says "retired". */
  retired: boolean;
  limit: number;
  usedToday: number;
  /** The demo pipeline's own daily limit across every site. */
  pipelineLimit: number;
  /** Whether that limit's checks open 2 every 8 hours of the UTC day (from 1 Dec 2026 to 15 Feb 2027). */
  pipelineWindowed: boolean;
  expectedMinutes: number;
  runsPage: string;
  request: LiveRequestView | null;
  /** The start page address again, while the request waits for its scan, so a reloaded page can still open it. */
  openUrl: string | null;
  /** Finished live checks to show when this site can't run one (recordedLiveViews). */
  recorded: RecordedLiveView[];
  /** The latest request when it is a repository scan (`request` is then null), and the scans' own limits. */
  scan: LiveScanView | null;
  scanLimit: number;
  scansToday: number;
  scanExpectedMinutes: number;
  scanRunsPage: string;
  /** Public apps a judge can scan in one click (SCAN_SUGGESTIONS). */
  scanSuggestions: readonly string[];
}

/**
 * Where a request has got to. A stage counts only once Jira has applied it: the scan once its work item exists, the
 * check once the run is stored. The run and the work item must be newer than the request, so an earlier live check's
 * result never shows as this one's.
 */
export function liveRequestView(
  request: LiveCheckRequest,
  row: MigrationRow | undefined,
  run: (CheckrunRow & { buildUrl?: string | null }) | undefined,
  nowMs: number,
  /** The stored run's verdicts per scenario, or null when they can't be read. */
  here: CheckVerdicts | null = null,
  /** The panel's outcome sentence for the stored run (checkSentence), or null. */
  sentence: string | null = null,
): LiveRequestView {
  const issueKey =
    request.watchEventId || request.checkEventId
      ? (row?.issueKey ?? null)
      : null;
  const applied =
    !!request.checkEventId &&
    !!run &&
    run.createdAt >= request.createdAt &&
    run.toModel === request.replacement;
  // A scan without its check stays "scanned" only while the request is open: after 30 minutes the page stops waiting
  // and offers a new check (it used to wait forever).
  const stage: LiveStage = applied
    ? "checked"
    : !isOpen(request, nowMs)
      ? "expired"
      : issueKey && request.watchEventId
        ? "scanned"
        : "waiting";
  return {
    requestedAt: request.createdAt,
    expiresAt: request.expiresAt,
    variant: request.variant,
    replacement: request.replacement,
    stage,
    scanAt: request.watchAt ?? null,
    checkAt: request.checkAt ?? null,
    issueKey,
    outcome: applied ? run.outcome : null,
    regressions: applied ? run.regressions : null,
    result: applied
      ? liveResult(
          run.outcome,
          run.regressions,
          sentence,
          !!repositoryUrl(LIVE_DEMO_REPO, run.buildUrl),
        )
      : null,
    // Only a link into the demo repository, like every pipeline link the panel shows (copy.ts).
    runUrl: applied ? repositoryUrl(LIVE_DEMO_REPO, run.buildUrl) : null,
    agreement: applied
      ? agreement(request.variant, request.replacement, run.outcome, here)
      : null,
    cancelled: request.cancelledAt !== undefined,
    scanDueBy: request.createdAt + LIVE_SCAN_DUE_MS,
    checkDueBy:
      request.watchAt !== undefined
        ? request.watchAt + LIVE_CHECK_LATE_MS
        : null,
    received: !!(request.watchEventId || request.checkEventId),
  };
}

/**
 * "N of M checks agree" for a stored live demo run, for the agent: the run's branch is the prompt and its
 * replacement the setting, as the page has them. Null for any other run, or one with no result to compare.
 */
export function liveRunAgreement(record: RunRecord): Agreement | null {
  const variant = record.source?.branch;
  const replacement = record.check?.to_model;
  if (!isLiveVariant(variant) || !isLiveReplacement(replacement)) return null;
  return agreement(
    variant,
    replacement,
    record.check.outcome,
    checkVerdicts(record.check),
  );
}

/** The migration id the live demo's results land in. */
export function liveMigrationId(): string {
  return keys.migrationId(LIVE_DEMO_REPO, LIVE_DEMO_MODEL);
}

// ---- Removing it --------------------------------------------------------------------------------------------------

export interface LiveRemovePorts {
  /** Every stored row of one repository. */
  migrations(repoKey: string): Promise<{ id: string; row: MigrationRow }[]>;
  checkruns(migrationId: string): Promise<CheckrunRow[]>;
  /** Deletes a work item as the app only while its summary starts with "[Live demo]" and it has no subtasks. */
  deleteIssue(issueKey: string): Promise<"deleted" | "gone" | "refused">;
  /** The same for "[Repository scan]". */
  deleteScanIssue(issueKey: string): Promise<"deleted" | "gone" | "refused">;
  /** The repositories this site's scans named (withScanRemembered), and forgetting them once removed. */
  scannedRepos(): Promise<string[]>;
  forgetScans(): Promise<void>;
  deleteValue(key: string): Promise<void>;
  deleteMigration(id: string): Promise<void>;
  deleteCheckrun(key: string): Promise<void>;
  readRequest(): Promise<LiveRequest | null>;
  deleteRequest(): Promise<void>;
  nowMs(): number;
}

export type LiveRemoveResult =
  | { ok: true; done: number; total: number; kept: string[] }
  | { ok: false; error: "invalid" | "not-loaded" | "running" };

export const LIVE_REMOVE_STEPS = 2;

/**
 * Step 1 deletes the [Live demo] and [Repository scan] work items; step 2 every stored row, run, comment marker and
 * decision of the demo repository and the rows a scan created, then the request. Only the demo repository's rows and
 * rows marked as a scan's, in the repositories scans named, are ever read for deletion: a row the site's own pipeline
 * created for a scanned repository stays.
 */
export async function removeLiveStep(
  ports: LiveRemovePorts,
  step: unknown,
): Promise<LiveRemoveResult> {
  if (step !== 1 && step !== 2) return { ok: false, error: "invalid" };
  const rows = (await ports.migrations(LIVE_DEMO_REPO)).filter(
    (r) => r.row.repoKey === LIVE_DEMO_REPO && !r.row.sample,
  );
  const scanned = (await ports.scannedRepos()).filter((k) => !isLiveRepo(k));
  const byRepo = await Promise.all(
    scanned.map(async (repoKey) => ({
      repoKey,
      rows: (await ports.migrations(repoKey)).filter(
        (r) => r.row.repoKey === repoKey && !r.row.sample,
      ),
    })),
  );
  const scanRows = byRepo.flatMap((r) => r.rows.filter((x) => x.row.scan));
  // Only rows a scan created: they have their own ids (keys.migrationId), so a site's own rows never match.
  const request = await ports.readRequest();
  if (
    rows.length === 0 &&
    scanRows.length === 0 &&
    scanned.length === 0 &&
    !request
  )
    return { ok: false, error: "not-loaded" };
  // Removing while a check runs would bring its results back without their work item.
  if (request && isRunning(request, ports.nowMs()))
    return { ok: false, error: "running" };
  if (step === 1) {
    const kept: string[] = [];
    const issueKeys = [
      ...new Set(
        rows.map((r) => r.row.issueKey).filter((k): k is string => !!k),
      ),
    ];
    for (const key of issueKeys)
      if ((await ports.deleteIssue(key)) === "refused") kept.push(key);
    const scanKeys = [
      ...new Set(
        scanRows.map((r) => r.row.issueKey).filter((k): k is string => !!k),
      ),
    ];
    for (const key of scanKeys)
      if ((await ports.deleteScanIssue(key)) === "refused") kept.push(key);
    return { ok: true, done: 1, total: LIVE_REMOVE_STEPS, kept };
  }
  for (const { id } of [...rows, ...scanRows]) {
    for (const run of await ports.checkruns(id)) {
      await ports.deleteValue(keys.run(run.runKey));
      await ports.deleteValue(keys.comment(run.runKey));
      await ports.deleteCheckrun(keys.checkrun(run.runKey));
    }
    await ports.deleteValue(keys.jiraKeys(id));
    await ports.deleteValue(keys.decision(id));
    await ports.deleteValue(keys.decisionClaim(id));
    await ports.deleteValue(keys.creating(id));
    await ports.deleteMigration(id);
  }
  await ports.deleteValue(keys.watchSeen(LIVE_DEMO_REPO));
  // Each scanned repository's scan marker; the site's own pipeline keeps its own (keys.watchSeen).
  for (const { repoKey } of byRepo)
    await ports.deleteValue(keys.watchSeen(repoKey, false, true));
  await ports.forgetScans();
  await ports.deleteRequest();
  return {
    ok: true,
    done: LIVE_REMOVE_STEPS,
    total: LIVE_REMOVE_STEPS,
    kept: [],
  };
}
