// Forge side of the live demo (domain/live.ts). Two encrypted Forge variables turn it on for an installation:
// MODELPIN_LIVE_SECRET (shared with the demo repository's pipeline) and MODELPIN_LIVE_TRIGGER (the trigger page's
// address). Without both, the page says live checks aren't set up and nothing else changes. Variables take effect
// on the next deploy (Forge CLI reference, variables set).

import { webTrigger } from "@forge/api";
import { kvs } from "@forge/kvs";
import * as entities from "./entities";
import { canCreateIn, checkrunsOf, deleteLabelledIssue } from "./sample";
import type { LiveIngestPorts } from "../domain/ingest";
import { keys } from "../domain/keys";
import { checkVerdicts } from "../domain/repeats";
import {
  checkSentence,
  checkToKeep,
  isLiveRequest,
  keptCheckView,
  LIVE_DEMO_MODEL,
  LIVE_EXPECTED_MINUTES,
  LIVE_RUNS_PAGE,
  livePipelinePerDay,
  liveDemoRetired,
  LIVE_PIPELINE_PER_DAY,
  liveRunsPerDay,
  LIVE_SCAN_EXPECTED_MINUTES,
  LIVE_SCANS_PER_DAY,
  LIVE_SUMMARY_PREFIX,
  isScanRequest,
  SCAN_RUNS_PAGE,
  SCAN_SUGGESTIONS,
  SCAN_SUMMARY_PREFIX,
  scanRepoKey,
  withScanRemembered,
  liveDay,
  liveMigrationId,
  liveRequestView,
  liveTriggerPage,
  newRequestId,
  recordedLiveViews,
  startPageUrl,
  type LiveCancelPorts,
  type LiveCheckRequest,
  type LiveRequestView,
  type LiveRemovePorts,
  type LiveRequest,
  type LiveStartPorts,
  type LiveView,
} from "../domain/live";
import { liveScanView } from "../domain/scan";

function variable(name: string): string | null {
  const value = process.env[name];
  return typeof value === "string" && value.length > 0 ? value : null;
}

const demoSecret = () => variable("MODELPIN_LIVE_SECRET");
const triggerPage = () => liveTriggerPage(variable("MODELPIN_LIVE_TRIGGER"));

async function readRequest(): Promise<LiveRequest | null> {
  const value = await kvs.get(keys.liveRequest);
  return isLiveRequest(value) ? value : null;
}

/** The live check a scan replaced in the slot (checkToKeep), or null. */
async function readLastCheck(): Promise<LiveCheckRequest | null> {
  const value = await kvs.get(keys.liveLastCheck);
  return isLiveRequest(value) && !isScanRequest(value) ? value : null;
}

async function writeRequest(request: LiveRequest): Promise<void> {
  const kept = checkToKeep(
    isScanRequest(request) ? await readRequest() : null,
    request,
  );
  if (kept) await kvs.set(keys.liveLastCheck, kept);
  await kvs.set(keys.liveRequest, request);
}

export const liveCancelPorts: LiveCancelPorts = {
  readRequest,
  writeRequest,
  countDay: (day) => liveStartPorts.countDay(day),
  bumpDay: (day, count) => liveStartPorts.bumpDay(day, count),
  countScanDay: (day) => liveStartPorts.countScanDay(day),
  bumpScanDay: (day, count) => liveStartPorts.bumpScanDay(day, count),
  nowMs: () => Date.now(),
};

export const liveIngestPorts: LiveIngestPorts = {
  demoSecret,
  readRequest,
  writeRequest,
  // Kept as long as a processed marker: the queue redelivers within that window.
  markScanEvent: async (eventId, target) => {
    await kvs.set(
      keys.scanEvent(eventId),
      { projectKey: target.projectKey, issueTypeId: target.issueTypeId },
      { ttl: { unit: "DAYS", value: 7 } },
    );
  },
};

async function scannedRepos(): Promise<string[]> {
  const value = await kvs.get<unknown>(keys.liveScans);
  return Array.isArray(value)
    ? value.filter((k): k is string => typeof k === "string")
    : [];
}

export const liveStartPorts: LiveStartPorts = {
  demoSecret,
  triggerPage,
  webTriggerUrl: () => webTrigger.getUrl("modelpin-ingest"),
  readRequest,
  writeRequest,
  countDay: async (day) => {
    const value = await kvs.get<number>(keys.liveDay(day));
    return typeof value === "number" ? value : 0;
  },
  bumpDay: async (day, count) => {
    await kvs.set(keys.liveDay(day), count, {
      ttl: { unit: "DAYS", value: 2 },
    });
  },
  countScanDay: async (day) => {
    const value = await kvs.get<number>(keys.liveScanDay(day));
    return typeof value === "number" ? value : 0;
  },
  bumpScanDay: async (day, count) => {
    await kvs.set(keys.liveScanDay(day), count, {
      ttl: { unit: "DAYS", value: 2 },
    });
  },
  rememberScan: async (repoKey) => {
    await kvs.set(
      keys.liveScans,
      withScanRemembered(await scannedRepos(), repoKey),
    );
  },
  canCreateIn,
  newId: newRequestId,
  nowMs: () => Date.now(),
};

export const liveRemovePorts: LiveRemovePorts = {
  migrations: entities.listMigrations,
  checkruns: checkrunsOf,
  deleteIssue: (key) => deleteLabelledIssue(key, LIVE_SUMMARY_PREFIX),
  deleteScanIssue: (key) => deleteLabelledIssue(key, SCAN_SUMMARY_PREFIX),
  scannedRepos,
  forgetScans: async () => kvs.delete(keys.liveScans),
  deleteValue: async (key) => kvs.delete(key),
  deleteMigration: async (id) => kvs.entity(entities.MIGRATION).delete(id),
  deleteCheckrun: async (key) => kvs.entity(entities.CHECKRUN).delete(key),
  readRequest,
  deleteRequest: async () => {
    await kvs.delete(keys.liveRequest);
    await kvs.delete(keys.liveLastCheck);
  },
  nowMs: () => Date.now(),
};

/** What the page shows: whether live checks are set up, today's count, and where the latest request has got to. */
/** `today`: the viewer's date, checked by the resolver (viewerToday), so a scan's days match the Models table's. */
export async function loadLiveView(today?: string): Promise<LiveView> {
  const now = Date.now();
  const [request, used, scansToday] = await Promise.all([
    readRequest(),
    liveStartPorts.countDay(liveDay(now)),
    liveStartPorts.countScanDay(liveDay(now)),
  ]);
  const pipelineLimit = livePipelinePerDay(liveDay(now));
  const base = {
    configured: !!demoSecret() && !!triggerPage(),
    model: LIVE_DEMO_MODEL,
    retired: liveDemoRetired(today, now),
    limit: liveRunsPerDay(liveDay(now)),
    usedToday: used,
    pipelineLimit,
    pipelineWindowed: pipelineLimit < LIVE_PIPELINE_PER_DAY,
    expectedMinutes: LIVE_EXPECTED_MINUTES,
    runsPage: LIVE_RUNS_PAGE,
    recorded: recordedLiveViews(),
    scanLimit: LIVE_SCANS_PER_DAY,
    scansToday,
    scanExpectedMinutes: LIVE_SCAN_EXPECTED_MINUTES,
    scanRunsPage: SCAN_RUNS_PAGE,
    scanSuggestions: SCAN_SUGGESTIONS,
  };
  if (!request) return { ...base, request: null, scan: null, openUrl: null };
  if (isScanRequest(request)) {
    const repoKey = scanRepoKey(request.repo);
    const [rows, seen, kept] = await Promise.all([
      entities.listMigrations(repoKey),
      kvs.get<{ eventId?: unknown }>(keys.watchSeen(repoKey, false, true)),
      readLastCheck(),
    ]);
    const scan = liveScanView(
      request,
      rows.map((r) => r.row).filter((r) => r.repoKey === repoKey && r.scan),
      typeof seen?.eventId === "string" ? seen.eventId : null,
      now,
      today,
    );
    return {
      ...base,
      // The site's own live result stays on the tab while a scan holds the slot, and after.
      request: keptCheckView(kept ? await checkView(kept, now) : null),
      scan,
      openUrl:
        scan.stage === "waiting"
          ? await startPageUrl(liveStartPorts, request)
          : null,
    };
  }
  const view = await checkView(request, now);
  return {
    ...base,
    request: view,
    scan: null,
    // Sealed again while no scan has arrived: the link survives a reload, and the start page still runs it once.
    openUrl:
      view.stage === "waiting" && !request.watchEventId
        ? await startPageUrl(liveStartPorts, request)
        : null,
  };
}

/** A live check's view: its request, the live demo's migration row and the latest run stored for it. */
async function checkView(
  request: LiveCheckRequest,
  now: number,
): Promise<LiveRequestView> {
  const row = await entities.getMigration(liveMigrationId());
  const runKey = row?.latestRunKey;
  const [checkrun, record] = runKey
    ? await Promise.all([
        entities.getCheckrun(keys.checkrun(runKey)),
        kvs.get<{
          source?: { build_url?: unknown };
          check?: unknown;
        }>(keys.run(runKey)),
      ])
    : [undefined, undefined];
  const buildUrl = record?.source?.build_url;
  return liveRequestView(
    request,
    row,
    checkrun
      ? {
          ...checkrun,
          buildUrl: typeof buildUrl === "string" ? buildUrl : null,
        }
      : undefined,
    now,
    checkVerdicts(record?.check),
    checkSentence(record?.check),
  );
}
