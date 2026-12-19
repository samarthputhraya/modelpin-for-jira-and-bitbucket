// What the start page does with a request, behind ports so it stays testable. A Jira admin's browser opens
// <this web trigger>?t=<ticket>; the ticket was sealed by Modelpin for Jira (apps/jira/src/domain/live.ts) and only
// the demo secret opens it. A ticket starts at most one run, while it is open, and the day's runs are capped. Then
// the browser goes to the run on GitHub, so the admin watches it there.
//
// Two kinds of ticket: a live check's (branch and replacement model; workflow modelpin-live.yml, which calls a model)
// and a repository scan's (a public GitHub repository; workflow modelpin-scan.yml, which calls none). Each kind has
// its own slots and caps. Before a scan spends anything, GitHub is asked whether the repository is public and small
// enough to clone, so a typo or a private repository is refused here with a reason.
//
// The opener repeats apps/jira/src/domain/live.ts and the demo repository's .github/live/open-ticket.mjs; all three
// are tested against the same vector.

import { createDecipheriv, createHash, createHmac } from "crypto";

export const REPO = "samarthputhraya/support-bot";
export const WORKFLOW = "modelpin-live.yml";
export const RUNS_PAGE = `https://github.com/${REPO}/actions/workflows/${WORKFLOW}`;
export const SCAN_WORKFLOW = "modelpin-scan.yml";
export const SCAN_RUNS_PAGE = `https://github.com/${REPO}/actions/workflows/${SCAN_WORKFLOW}`;
/** Repository scans a Jira site can start in a UTC day (Modelpin for Jira counts the same 10). */
export const SCANS_PER_SITE_PER_DAY = 10;
/** Repository scans across every site in a UTC day: they call no model, so the cap is only against misuse; 30 sites
 *  at their own 10 reach it (security review of the scan, F4). */
export const SCANS_PER_DAY = 300;
/** The largest repository a scan clones, in GitHub's own measure (`size`, in KB): 250 MB. */
export const MAX_SCAN_KB = 250_000;
/**
 * Live checks the demo pipeline starts in one UTC day, across every site; each Jira site also caps its own at 5. At
 * about 0.44 USD a check, 15 a day keeps one busy day from using up the month's API credit, after which every check
 * fails until the next month (SAM, 12 Nov 2026).
 */
export const RUNS_PER_DAY = 15;
/**
 * Live checks one Jira site can start in a UTC day. Modelpin for Jira counts the same 5, but its count is read and
 * written in two steps, so parallel starts could pass it; here each run takes a numbered slot that is written only if
 * it doesn't exist yet (security review, 14 Nov 2026, L1).
 */
export const RUNS_PER_SITE_PER_DAY = 5;
/**
 * From 1 Dec 2026 to about 15 Feb 2027 (the video, submission, judging and the weeks to the winners): 6 live checks a
 * day across all sites, about 2.64 USD a day and 82 USD a month, so no month's credit runs out under the 90 USD
 * workspace limit (H-1, QUALITY_REVIEW_4; SAM, 19 Nov 2026: "the January cap of about 6 live checks a day"; from 1 Dec
 * since the audit of 21 Nov, B2: at 15 a day three sites could use December's credit in 14 days), and 3 a site, so one
 * site can't use a day's checks and two judges a day can each run the guide's two. UTC days, inclusive. Modelpin for
 * Jira shows the same numbers (domain/live.ts).
 */
export const JUDGING_FROM = "2026-12-01";
export const JUDGING_TO = "2027-02-15";
export const JUDGING_RUNS_PER_DAY = 6;
export const JUDGING_RUNS_PER_SITE_PER_DAY = 3;
/**
 * In those weeks the day's live checks open 2 at a time, every 8 hours of the UTC day (00:00, 08:00, 16:00), and a
 * check not used stays open later in the day: a burst from one region can't take the whole day, so judges in other
 * time zones still find some (audit 21 Nov 2026, B1: two free sites could take all 6 in 10 minutes).
 */
export const JUDGING_RUNS_PER_WINDOW = 2;
export const JUDGING_WINDOW_HOURS = 8;

const judging = (utcDay: string) =>
  utcDay >= JUDGING_FROM && utcDay <= JUDGING_TO;

/** Live checks across all sites on a UTC day (yyyy-mm-dd). */
export function runsPerDay(utcDay: string): number {
  return judging(utcDay) ? JUDGING_RUNS_PER_DAY : RUNS_PER_DAY;
}

/**
 * Of the day's live checks across all sites, how many are open at `nowMs` (the rest open later that UTC day), and the
 * UTC hour the next ones open (null when all are open).
 */
export function runsOpen(nowMs: number): {
  open: number;
  nextHour: number | null;
} {
  const utcDay = new Date(nowMs).toISOString().slice(0, 10);
  const perDay = runsPerDay(utcDay);
  if (!judging(utcDay)) return { open: perDay, nextHour: null };
  const window = Math.floor(
    new Date(nowMs).getUTCHours() / JUDGING_WINDOW_HOURS,
  );
  const open = Math.min(perDay, (window + 1) * JUDGING_RUNS_PER_WINDOW);
  return {
    open,
    nextHour: open < perDay ? (window + 1) * JUDGING_WINDOW_HOURS : null,
  };
}

/** Live checks one site may start on a UTC day (yyyy-mm-dd). */
export function runsPerSitePerDay(utcDay: string): number {
  return judging(utcDay)
    ? JUDGING_RUNS_PER_SITE_PER_DAY
    : RUNS_PER_SITE_PER_DAY;
}
/** A ticket with less left than this is refused, as the pipeline refuses it: a check takes about 2 minutes, and its
 *  results must reach Jira while the request is open (security review, 14 Nov 2026, L2). */
export const MIN_LEFT_MS = 5 * 60 * 1000;

const REPLACEMENTS = [
  "claude-sonnet-5-5",
  "claude-sonnet-5",
  "claude-sonnet-4-6",
];
const BRANCHES = ["main", "fixed-prompt", "explicit-rules"];
const REQUEST_ID = /^[0-9a-f]{32}$/;
const WEB_TRIGGER =
  /^https:\/\/[a-z0-9-]+\.webtrigger\.atlassian\.app\/public\/[A-Za-z0-9_-]+$/;
const MAX_TICKET = 2000;

export interface CheckTicket {
  u: string;
  r: string;
  b: string;
  m: string;
  x: number;
}

export interface ScanTicket {
  u: string;
  r: string;
  k: "scan";
  /** "owner/name". */
  g: string;
  x: number;
}

export type Ticket = CheckTicket | ScanTicket;

export function isScan(ticket: Ticket): ticket is ScanTicket {
  return (ticket as ScanTicket).k === "scan";
}

// GitHub's rules, as Modelpin for Jira checks them (apps/jira/src/domain/live.ts, scanRepo).
const SCAN_REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;

function isScanRepo(value: unknown): value is string {
  return (
    typeof value === "string" &&
    SCAN_REPO.test(value) &&
    !value.endsWith("/.") &&
    !value.endsWith("/..")
  );
}

function hmac(secret: string, text: string) {
  return createHmac("sha256", Buffer.from(secret, "utf8")).update(text, "utf8");
}

export function openTicket(secret: string, sealed: string): Ticket | null {
  // Only the exact form Modelpin for Jira writes: Node's base64url decoder skips stray characters, so without this a
  // ticket with text added would still open and be forwarded as received (audit 16 Nov, B1-4; 21 Nov, B10).
  if (sealed.length > MAX_TICKET || !/^v1\.[A-Za-z0-9_-]+$/.test(sealed))
    return null;
  const raw = Buffer.from(sealed.slice(3), "base64url");
  if (raw.length < 12 + 16 + 2) return null;
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      hmac(secret, "modelpin-live-seal-v1").digest(),
      raw.subarray(0, 12),
    );
    decipher.setAAD(Buffer.from("modelpin-live-v1", "utf8"));
    decipher.setAuthTag(raw.subarray(raw.length - 16));
    const plain = Buffer.concat([
      decipher.update(raw.subarray(12, raw.length - 16)),
      decipher.final(),
    ]).toString("utf8");
    const t = JSON.parse(plain) as Partial<CheckTicket> &
      Partial<Omit<ScanTicket, "k">> & { k?: unknown };
    if (
      typeof t.u !== "string" ||
      !WEB_TRIGGER.test(t.u) ||
      typeof t.r !== "string" ||
      !REQUEST_ID.test(t.r) ||
      typeof t.x !== "number"
    )
      return null;
    // A scan's ticket never names a branch or model, and a check's never a repository.
    if (t.k === "scan")
      return isScanRepo(t.g) && t.b === undefined && t.m === undefined
        ? { u: t.u, r: t.r, k: "scan", g: t.g, x: t.x }
        : null;
    return t.k === undefined &&
      t.g === undefined &&
      typeof t.b === "string" &&
      BRANCHES.includes(t.b) &&
      typeof t.m === "string" &&
      REPLACEMENTS.includes(t.m)
      ? { u: t.u, r: t.r, b: t.b, m: t.m, x: t.x }
      : null;
  } catch {
    return null;
  }
}

export interface StartRequest {
  method?: string;
  queryParameters?: Record<string, string[] | undefined>;
}

export interface StartResponse {
  statusCode: number;
  headers: Record<string, string[]>;
  body: string;
}

export interface StartPorts {
  /** The demo secret and the GitHub token (encrypted Forge variables), or null when unset. */
  demoSecret(): string | null;
  githubToken(): string | null;
  /** Marks the request as started: false when it already was. */
  claim(requestId: string): Promise<boolean>;
  release(requestId: string): Promise<void>;
  /**
   * Takes run slot `n` of the day: false when it is already taken. The cap holds even when starts race. For a scan,
   * `day` is "scan:<day>" here and in the site's ports below, so scans and checks never share a slot.
   */
  claimSlot(day: string, n: number): Promise<boolean>;
  releaseSlot(day: string, n: number): Promise<void>;
  /** Takes the site's run slot `n` of the day (`site` is a hash of its web trigger address): false when taken. */
  claimSiteSlot(day: string, site: string, n: number): Promise<boolean>;
  releaseSiteSlot(day: string, site: string, n: number): Promise<void>;
  /** POSTs to GitHub's workflow dispatch API for one of the demo repository's workflows; the status and body. */
  dispatch(
    token: string,
    workflow: string,
    body: Record<string, unknown>,
  ): Promise<{ status: number; json: unknown }>;
  /** GETs a repository from GitHub's API: the status and the parsed body, if any. */
  repository(
    token: string,
    fullName: string,
  ): Promise<{ status: number; json: unknown }>;
  nowMs(): number;
  log(entry: Record<string, unknown>): void;
}

const HEADERS = {
  "Cache-Control": ["no-store"],
  // The ticket is in this page's address: GitHub must not receive it as the referrer.
  "Referrer-Policy": ["no-referrer"],
};

const hour = (h: number) => `${String(h).padStart(2, "0")}:00`;

function text(statusCode: number, message: string): StartResponse {
  return {
    statusCode,
    headers: { ...HEADERS, "Content-Type": ["text/plain; charset=utf-8"] },
    body: `${message}\n`,
  };
}

function goTo(
  url: string,
  message = `The live check has started. Watch it at ${url}`,
): StartResponse {
  return {
    statusCode: 303,
    headers: {
      ...HEADERS,
      Location: [url],
      "Content-Type": ["text/plain; charset=utf-8"],
    },
    body: `${message}\n`,
  };
}

/** Which site a ticket is for, without keeping its address: the first 32 hex digits of its SHA-256. */
export function siteOf(ticket: Ticket): string {
  return createHash("sha256")
    .update(ticket.u, "utf8")
    .digest("hex")
    .slice(0, 32);
}

/** The run's own page, only when GitHub's answer points into the demo repository's runs. */
function runPage(json: unknown): string | null {
  const url = (json as { html_url?: unknown } | null)?.html_url;
  return typeof url === "string" &&
    url.startsWith(`https://github.com/${REPO}/actions/runs/`)
    ? url
    : null;
}

export async function start(
  ports: StartPorts,
  request: StartRequest,
): Promise<StartResponse> {
  if ((request.method ?? "GET").toUpperCase() !== "GET")
    return text(
      405,
      "Open this page from the Modelpin page in Jira, with Run a live check or Scan repository.",
    );
  const sealed = request.queryParameters?.t?.[0];
  const secret = ports.demoSecret();
  const token = ports.githubToken();
  if (!secret || !token) {
    ports.log({ op: "start", outcome: "not-configured" });
    return text(
      503,
      "The start page isn't set up, so nothing started. Back in Modelpin for Jira, cancel what you started. If it was a live check, Jira then shows a recorded one.",
    );
  }
  const ticket = typeof sealed === "string" ? openTicket(secret, sealed) : null;
  if (!ticket) {
    ports.log({ op: "start", outcome: "bad-ticket" });
    return text(
      400,
      "This link wasn't made by Modelpin for Jira, so nothing started. Start a live check from the Modelpin page in Jira.",
    );
  }
  const now = ports.nowMs();
  const scan = isScan(ticket);
  const what = scan ? "scan" : "live check";
  if (ticket.x * 1000 <= now) {
    ports.log({ op: "start", outcome: "expired" });
    return text(
      410,
      `This ${what}'s link expired after 30 minutes, so nothing started. Start a new one from the Modelpin page in Jira.`,
    );
  }
  if (ticket.x * 1000 - now < MIN_LEFT_MS) {
    ports.log({ op: "start", outcome: "too-late" });
    return text(
      410,
      `This ${what} has under 5 minutes left, too little for its results to reach Jira, so nothing started. Start a new one from the Modelpin page in Jira.`,
    );
  }
  const runsPage = scan ? SCAN_RUNS_PAGE : RUNS_PAGE;
  const today = new Date(now).toISOString().slice(0, 10);
  const perSite = scan ? SCANS_PER_SITE_PER_DAY : runsPerSitePerDay(today);
  // The slots open now: a live check's open through the day in the capped weeks (runsOpen), a scan's all at once.
  const window = scan ? { open: SCANS_PER_DAY, nextHour: null } : runsOpen(now);
  const perDay = window.open;
  // Jira keeps "Open the start page" on screen while the check runs, so a second open is ordinary: it goes to the
  // demo repository's runs instead of a page of text (Gate 2 review, 12 Nov 2026). Nothing starts.
  // A storage error here answers like the slot claims below, never as an unhandled rejection (audit 16 Nov, D5-3).
  let claimed: boolean;
  try {
    claimed = await ports.claim(ticket.r);
  } catch {
    ports.log({ op: "start", outcome: "storage-failed" });
    return text(
      503,
      "The start page couldn't reach its storage, so nothing started. Reload this page in a minute to try again.",
    );
  }
  if (!claimed) {
    ports.log({ op: "start", outcome: "used" });
    return goTo(
      runsPage,
      `This ${what} was already used, and a link starts one run at most. Its runs are at ${runsPage}`,
    );
  }
  // After the claim, so a link opened again and again asks GitHub once at most and reloads can't spend the shared
  // token's hourly limit (security review of the scan, 14 Nov 2026, F1). A refusal keeps the claim: the admin cancels
  // in Jira and starts a new scan, which brings a new link.
  if (scan) {
    const refused = await checkRepository(ports, token, ticket.g);
    if (refused) return refused;
  }
  const day = scan ? `scan:${today}` : today;
  const site = siteOf(ticket);
  // Each run takes one numbered slot for its site and one for the day, each written only if it doesn't exist yet, so
  // starts at the same moment can't both take the last one (automated security review, 12 Nov 2026; 14 Nov, L1).
  let siteSlot = -1;
  let slot = -1;
  const giveBack = async () => {
    if (slot >= 0) await ports.releaseSlot(day, slot).catch(() => undefined);
    if (siteSlot >= 0)
      await ports.releaseSiteSlot(day, site, siteSlot).catch(() => undefined);
    await ports.release(ticket.r).catch(() => undefined);
  };
  try {
    for (let n = 0; n < perSite; n += 1)
      if (await ports.claimSiteSlot(day, site, n)) {
        siteSlot = n;
        break;
      }
    // From slot 0 every time (at most 15 conditional writes for a live check): a slot given back after a failed start
    // is found again (audit 21 Nov 2026, B11: starting from the day's count could pass it by).
    if (siteSlot >= 0)
      for (let n = 0; n < perDay; n += 1)
        if (await ports.claimSlot(day, n)) {
          slot = n;
          break;
        }
  } catch {
    // A storage error must not leave the ticket marked as started when nothing ran (defect review, 12 Nov 2026).
    await giveBack();
    ports.log({ op: "start", outcome: "storage-failed" });
    return text(
      503,
      "The start page couldn't reach its storage, so nothing started. Reload this page in a minute to try again.",
    );
  }
  if (siteSlot < 0) {
    await giveBack();
    ports.log({ op: "start", outcome: "site-limit" });
    return text(
      429,
      scan
        ? `This Jira site has started its ${SCANS_PER_SITE_PER_DAY} repository scans for today (UTC), so nothing started. Back in Modelpin for Jira, cancel this scan so a live check can run, and scan again tomorrow.`
        : `This Jira site has started its ${perSite} live checks for today (UTC), so nothing started. Back in Modelpin for Jira, cancel this live check to see a recorded one, or try again tomorrow.`,
    );
  }
  if (slot < 0) {
    await giveBack();
    ports.log({ op: "start", outcome: "day-limit" });
    return text(
      429,
      scan
        ? `The demo pipeline has run its ${SCANS_PER_DAY} repository scans for today across all sites (UTC), so nothing started. Back in Modelpin for Jira, cancel this scan, and scan again tomorrow.`
        : window.nextHour !== null
          ? `The demo pipeline has run the live checks it offers until ${hour(window.nextHour)} UTC, so nothing started. Back in Modelpin for Jira, cancel this live check to see a recorded one, or try again after ${hour(window.nextHour)} UTC.`
          : "The demo pipeline has run all of today's live checks (UTC), so nothing started. Back in Modelpin for Jira, cancel this live check to see a recorded one, or try again tomorrow.",
    );
  }
  let answer: { status: number; json: unknown };
  try {
    // A scan runs the default branch's workflow; a live check the branch its ticket names.
    answer = await ports.dispatch(token, scan ? SCAN_WORKFLOW : WORKFLOW, {
      ref: scan ? "main" : ticket.b,
      inputs: { ticket: sealed },
      return_run_details: true,
    });
  } catch {
    // No answer: GitHub may have started the run anyway (a timeout after it accepted). Keeping the ticket and both
    // slots means a reload can't start a second run; the admin sees the runs and can cancel in Jira (14 Nov, L3).
    ports.log({ op: "start", outcome: "dispatch-unknown" });
    return goTo(
      runsPage,
      `GitHub didn't answer in time, so this ${what} may or may not have started. Its runs are at ${runsPage}. If none started in the last minute, cancel it on the Modelpin page in Jira and start a new one.`,
    );
  }
  if (answer.status !== 200 && answer.status !== 204) {
    await giveBack();
    ports.log({
      op: "start",
      outcome: "dispatch-failed",
      status: answer.status,
    });
    // A refusal that won't pass (a revoked token, a missing workflow or branch) sends the admin back to
    // Jira, where cancelling shows the recorded checks; only a passing failure says to reload (audit 16 Nov, D5-2).
    // 403 isn't counted: GitHub also answers it for a secondary rate limit, which passes.
    const lasting = [401, 404, 422].includes(answer.status);
    return text(
      502,
      lasting
        ? `GitHub refused to start the pipeline (HTTP ${answer.status}), so nothing ran, and trying again won't help. Back in Modelpin for Jira, ${scan ? "cancel this scan" : "cancel this live check to see a recorded one"}.`
        : `GitHub didn't start the pipeline (${answer.status ? `HTTP ${answer.status}` : "no answer"}), so nothing ran. Reload this page in a minute to try again, or ${scan ? "cancel this scan in Modelpin for Jira" : "cancel this live check in Modelpin for Jira to see a recorded one"}.`,
    );
  }
  ports.log({ op: "start", outcome: "started", kind: scan ? "scan" : "check" });
  const run = runPage(answer.json) ?? runsPage;
  return goTo(run, `The ${what} has started. Watch it at ${run}`);
}

/**
 * Before a scan spends a slot or a run: is the repository there, public and small enough to clone? A 404 is final
 * (GitHub answers 404 for a private repository too). Any other answer that isn't 200, a rate limit say, doesn't
 * refuse: the pipeline's own clone is the last word, and its run says why if it fails. Logs the outcome only, never
 * the repository's name.
 */
async function checkRepository(
  ports: StartPorts,
  token: string,
  fullName: string,
): Promise<StartResponse | null> {
  let answer: { status: number; json: unknown };
  try {
    answer = await ports.repository(token, fullName);
  } catch {
    ports.log({ op: "start", outcome: "repo-check-skipped" });
    return null;
  }
  if (answer.status === 404) {
    ports.log({ op: "start", outcome: "repo-missing" });
    return text(
      404,
      `GitHub has no public repository named ${fullName}, so nothing started. Check the name, or whether the repository is private. Then, in Modelpin for Jira, cancel this scan and scan the right name.`,
    );
  }
  if (answer.status !== 200) {
    ports.log({
      op: "start",
      outcome: "repo-check-skipped",
      status: answer.status,
    });
    return null;
  }
  const repo = (answer.json ?? {}) as {
    private?: unknown;
    disabled?: unknown;
    size?: unknown;
  };
  if (repo.private !== false) {
    ports.log({ op: "start", outcome: "repo-private" });
    return text(
      403,
      `${fullName} isn't public, and a scan reads only public repositories, so nothing started. In Modelpin for Jira, cancel this scan. To check a private repository, run Modelpin in its own pipeline (Setup, step 3 Pipeline snippets).`,
    );
  }
  if (repo.disabled === true) {
    ports.log({ op: "start", outcome: "repo-disabled" });
    return text(
      403,
      `GitHub has disabled ${fullName}, so it can't be cloned and nothing started. In Modelpin for Jira, cancel this scan and scan another repository.`,
    );
  }
  if (typeof repo.size === "number" && repo.size > MAX_SCAN_KB) {
    ports.log({ op: "start", outcome: "repo-too-large" });
    return text(
      413,
      `${fullName} is larger than the 250 MB a scan clones, so nothing started. In Modelpin for Jira, cancel this scan. Scan a smaller repository, or run Modelpin in its own pipeline.`,
    );
  }
  return null;
}
