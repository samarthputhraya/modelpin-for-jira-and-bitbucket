// Repository scans (domain/live.ts "Repository scans", domain/scan.ts): a Jira admin names a public GitHub repository
// and the demo pipeline sends one signed scan of it. These tests hold the scan to exactly that: the named repository,
// one watch, labelled work items where the admin chose, and removal that never touches the site's own rows.

import { describe, expect, it } from "vitest";
import {
  signatureHeaderValue,
  type ModelpinEvent,
  type WatchEvent,
  type WatchModel,
} from "@modelpin/contract";
import { applyEvent, type Target } from "../src/domain/apply";
import { makeIngest, type IngestPorts } from "../src/domain/ingest";
import { keys } from "../src/domain/keys";
import {
  isDemoRepo,
  isLiveRequest,
  isRunning,
  LIVE_DEMO_REPO,
  LIVE_SCAN_WORK_ITEMS,
  LIVE_SCANS_PER_DAY,
  LIVE_SCANS_REMEMBERED,
  LIVE_WINDOW_MS,
  liveDay,
  liveSigningKey,
  openTicket,
  removeLiveStep,
  SCAN_NOTE,
  SCAN_SUGGESTIONS,
  scanRepo,
  sealTicket,
  startLive,
  startScan,
  withScanRemembered,
  type LiveRemovePorts,
  type LiveRequest,
  type LiveScanRequest,
  type LiveStartPorts,
} from "../src/domain/live";
import type { MigrationRow } from "../src/domain/migration";
import { panelView } from "../src/domain/panel";
import { foundSentence, liveScanView } from "../src/domain/scan";
import { FakeWorld, golden } from "./fakes";

const DEMO_SECRET = "demo-secret-for-tests-only-0000000000000000";
const NOW_MS = 1_794_211_200_000;
const ID = "b".repeat(32);
const TARGET = { projectKey: "KAN", issueTypeId: "10001" };
const TRIGGER = "https://abc.webtrigger.atlassian.app/public/XYZ";
const REPO = "acme-labs/help-desk";
const REPO_KEY = `github:${REPO}`;
const KEY = liveSigningKey(DEMO_SECRET, ID);

function isoSeconds(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

function scanRequest(
  overrides: Partial<LiveScanRequest> = {},
): LiveScanRequest {
  return {
    id: ID,
    createdAt: NOW_MS - 60_000,
    expiresAt: NOW_MS - 60_000 + LIVE_WINDOW_MS,
    target: TARGET,
    kind: "scan",
    repo: REPO,
    ...overrides,
  };
}

function model(id: string, facts: Partial<WatchModel>): WatchModel {
  const base = golden<WatchEvent>("watch").watch.models[0]!;
  return {
    ...base,
    id,
    known: true,
    affected: false,
    status: "active",
    effective_status: "active",
    retired_at: null,
    deprecated_at: null,
    days_remaining: null,
    replacement_id: null,
    code_refs: ["src/app.py"],
    history_keys: [],
    ...facts,
  };
}

/** What the pipeline's scan job builds with `modelpin-relay publish-watch --ci local` in a clone of the repository. */
function scanEvent(
  models: WatchModel[],
  overrides: { eventId?: string; repoKey?: string } = {},
): WatchEvent {
  const event = golden<WatchEvent>("watch");
  event.event_id = overrides.eventId ?? "33333333-3333-4333-8333-333333333333";
  event.sent_at = isoSeconds(NOW_MS - 1000);
  event.source = {
    ...event.source,
    ci: "local",
    repo_key: overrides.repoKey ?? REPO_KEY,
    repo_url: null,
    commit: "0123456789abcdef0123456789abcdef01234567",
    branch: "main",
    build_url: null,
    build_number: null,
    pr_id: null,
    pr_url: null,
    jira_keys: [],
    history_keys: [],
  };
  event.watch = {
    ...event.watch,
    registry_newest_fetched_at: "2026-11-05",
    exit_code: 1,
    models,
  };
  return event;
}

const SONNET = model("claude-sonnet-4-5-20250929", {
  affected: true,
  status: "deprecated",
  effective_status: "deprecated",
  retired_at: "2026-11-30",
  days_remaining: 16,
  replacement_id: "claude-sonnet-5-5",
});
const O3 = model("o3-2025-04-16", {
  affected: true,
  status: "deprecated",
  effective_status: "deprecated",
  retired_at: "2026-12-11",
  days_remaining: 27,
  replacement_id: "gpt-5.6-sol",
});
const ACTIVE = model("claude-sonnet-5-5", {});
const UNKNOWN = model("my-own-finetune-v2", { known: false });

function signedWith(secret: string, event: ModelpinEvent) {
  const body = JSON.stringify(event);
  return {
    body,
    headers: {
      "x-modelpin-signature": [
        signatureHeaderValue(secret, String(Math.floor(NOW_MS / 1000)), body),
      ],
    },
  };
}

function ingestPorts(open: LiveRequest | null = scanRequest()) {
  const state = {
    queued: [] as string[],
    stored: [] as string[],
    liveRequest: open,
    scanEvents: new Map<string, Target>(),
    nonces: new Set<string>(),
    health: undefined as unknown,
  };
  const ports: IngestPorts = {
    decisionFor: async () => "none",
    secret: async () => null,
    anyMapping: async () => false,
    isMapped: async () => true,
    claimNonce: async (id) => {
      if (state.nonces.has(id)) return "exists";
      state.nonces.add(id);
      return "claimed";
    },
    releaseNonce: async (id) => {
      state.nonces.delete(id);
    },
    storeEvent: async (event) => {
      state.stored.push(event.event_id);
    },
    enqueue: async (id) => {
      state.queued.push(id);
    },
    readHealth: async () => state.health,
    writeHealth: async (h) => {
      state.health = h;
    },
    log: () => undefined,
    nowMs: () => NOW_MS,
    live: {
      demoSecret: () => DEMO_SECRET,
      readRequest: async () => state.liveRequest,
      writeRequest: async (r) => {
        state.liveRequest = r;
      },
      markScanEvent: async (eventId, target) => {
        state.scanEvents.set(eventId, target);
      },
    },
  };
  return { ports, state };
}

function startPorts(overrides: Partial<LiveStartPorts> = {}) {
  const state = {
    written: [] as LiveRequest[],
    scanDays: new Map<string, number>(),
    checkDays: new Map<string, number>(),
    remembered: [] as string[],
  };
  const ports: LiveStartPorts = {
    demoSecret: () => DEMO_SECRET,
    triggerPage: () => "https://trigger.example/start",
    webTriggerUrl: async () => TRIGGER,
    readRequest: async () => state.written.at(-1) ?? null,
    writeRequest: async (r) => {
      state.written.push(r);
    },
    countDay: async (day) => state.checkDays.get(day) ?? 0,
    bumpDay: async (day, count) => {
      state.checkDays.set(day, count);
    },
    countScanDay: async (day) => state.scanDays.get(day) ?? 0,
    bumpScanDay: async (day, count) => {
      state.scanDays.set(day, count);
    },
    rememberScan: async (repoKey) => {
      state.remembered = withScanRemembered(state.remembered, repoKey);
    },
    canCreateIn: async () => true,
    newId: () => ID,
    nowMs: () => NOW_MS,
    ...overrides,
  };
  return { ports, state };
}

const START = { repo: REPO, ...TARGET };

describe("scan: naming a repository", () => {
  it("takes a name or a github.com address, and keeps the case", () => {
    for (const input of [
      "acme-labs/help-desk",
      "  acme-labs/help-desk  ",
      "https://github.com/acme-labs/help-desk",
      "https://github.com/acme-labs/help-desk/",
      "https://github.com/acme-labs/help-desk.git",
      "github.com/acme-labs/help-desk",
      "https://www.github.com/acme-labs/help-desk/tree/main/src?x=1#top",
    ])
      expect(scanRepo(input)).toBe("acme-labs/help-desk");
    expect(scanRepo("Microsoft/TypeScript")).toBe("Microsoft/TypeScript");
    expect(scanRepo("a/b.c_d-e")).toBe("a/b.c_d-e");
  });

  it("refuses anything that isn't one GitHub repository", () => {
    for (const input of [
      "",
      "acme-labs",
      "acme-labs/help-desk/src",
      "https://gitlab.com/acme-labs/help-desk",
      "https://github.com/acme-labs",
      "-acme/help-desk",
      "acme/..",
      "acme/.",
      "ac me/help-desk",
      "acme/help desk",
      "acme/help;rm -rf",
      "acme/$(whoami)",
      `${"a".repeat(40)}/x`,
      `a/${"b".repeat(101)}`,
      42,
      null,
    ])
      expect(scanRepo(input)).toBeNull();
  });

  it("suggests only repositories a scan can take", () => {
    for (const repo of SCAN_SUGGESTIONS) {
      expect(scanRepo(repo)).toBe(repo);
      expect(isDemoRepo(repo)).toBe(false);
    }
  });

  it("knows the demo repository, which a live check checks instead", () => {
    expect(isDemoRepo("samarthputhraya/support-bot")).toBe(true);
    expect(isDemoRepo("SamarthPuthraya/Support-Bot")).toBe(true);
    expect(isDemoRepo(REPO)).toBe(false);
  });
});

describe("scan: tickets", () => {
  it("seals a scan's ticket with the repository and no branch or model", () => {
    const sealed = sealTicket(DEMO_SECRET, {
      u: TRIGGER,
      r: ID,
      k: "scan",
      g: REPO,
      x: 1_794_213_000,
    });
    expect(openTicket(DEMO_SECRET, sealed)).toEqual({
      u: TRIGGER,
      r: ID,
      k: "scan",
      g: REPO,
      x: 1_794_213_000,
    });
  });

  it("never opens a scan's ticket as a check's, or a mixed one as either", () => {
    const mixed = (fields: Record<string, unknown>) =>
      openTicket(
        DEMO_SECRET,
        sealTicket(
          DEMO_SECRET,
          fields as unknown as Parameters<typeof sealTicket>[1],
        ),
      );
    const base = { u: TRIGGER, r: ID, x: 1_794_213_000 };
    expect(mixed({ ...base, k: "scan", g: REPO, b: "main" })).toBeNull();
    expect(
      mixed({ ...base, k: "scan", g: REPO, m: "claude-sonnet-5-5" }),
    ).toBeNull();
    expect(mixed({ ...base, k: "scan", g: "not a repo" })).toBeNull();
    expect(
      mixed({ ...base, b: "main", m: "claude-sonnet-5-5", g: REPO }),
    ).toBeNull();
    expect(
      mixed({ ...base, b: "main", m: "claude-sonnet-5-5", k: "check" }),
    ).toBeNull();
  });
});

describe("scan: starting one", () => {
  it("opens a scan request and returns the start page with its sealed ticket", async () => {
    const { ports, state } = startPorts();
    const result = await startScan(ports, {
      ...START,
      repo: "https://github.com/acme-labs/help-desk",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const request = state.written[0] as LiveScanRequest;
    expect(request).toEqual({
      id: ID,
      createdAt: NOW_MS,
      expiresAt: NOW_MS + LIVE_WINDOW_MS,
      target: TARGET,
      kind: "scan",
      repo: REPO,
    });
    expect(isLiveRequest(request)).toBe(true);
    expect(state.remembered).toEqual([REPO_KEY]);
    expect(state.scanDays.get(liveDay(NOW_MS))).toBe(1);
    // A scan doesn't spend a live check.
    expect(state.checkDays.size).toBe(0);
    const t = new URL(result.openUrl).searchParams.get("t")!;
    expect(openTicket(DEMO_SECRET, t)).toEqual({
      u: TRIGGER,
      r: ID,
      k: "scan",
      g: REPO,
      x: Math.floor((NOW_MS + LIVE_WINDOW_MS) / 1000),
    });
  });

  it("refuses a name that isn't a repository, the demo repository, and an unusable space", async () => {
    expect(
      await startScan(startPorts().ports, { ...START, repo: "help-desk" }),
    ).toEqual({ ok: false, error: "invalid-repo" });
    expect(
      await startScan(startPorts().ports, {
        ...START,
        repo: "samarthputhraya/support-bot",
      }),
    ).toEqual({ ok: false, error: "demo-repo" });
    expect(
      await startScan(startPorts().ports, { ...START, projectKey: "kan" }),
    ).toEqual({ ok: false, error: "invalid" });
    expect(
      await startScan(
        startPorts({ canCreateIn: async () => false }).ports,
        START,
      ),
    ).toEqual({ ok: false, error: "no-space" });
    expect(
      await startScan(startPorts({ triggerPage: () => null }).ports, START),
    ).toEqual({ ok: false, error: "not-configured" });
  });

  it("runs one request at a time of either kind, and its own few a day", async () => {
    const running = startPorts({
      readRequest: async () => scanRequest({ createdAt: NOW_MS - 1000 }),
    });
    expect(await startScan(running.ports, START)).toEqual({
      ok: false,
      error: "running",
    });
    // A scan that hasn't arrived holds the site for a live check too.
    expect(
      await startLive(running.ports, {
        variant: "main",
        replacement: "claude-sonnet-5-5",
        ...TARGET,
      }),
    ).toEqual({ ok: false, error: "running" });
    // Once its one scan is in, it no longer runs.
    expect(
      isRunning(scanRequest({ watchEventId: "w", watchAt: NOW_MS }), NOW_MS),
    ).toBe(false);
    const full = startPorts({
      countScanDay: async () => LIVE_SCANS_PER_DAY,
    });
    expect(await startScan(full.ports, START)).toEqual({
      ok: false,
      error: "limit",
    });
  });

  it("remembers the newest scanned repositories, each once", () => {
    let list: string[] = [];
    for (let n = 0; n < LIVE_SCANS_REMEMBERED + 20; n += 1)
      list = withScanRemembered(list, `github:a/r${n}`);
    expect(list).toHaveLength(LIVE_SCANS_REMEMBERED);
    expect(list.at(-1)).toBe(`github:a/r${LIVE_SCANS_REMEMBERED + 19}`);
    expect(
      withScanRemembered(["github:a/x", "github:a/y"], "github:a/x"),
    ).toEqual(["github:a/y", "github:a/x"]);
    expect(withScanRemembered("not a list", "github:a/x")).toEqual([
      "github:a/x",
    ]);
  });
});

describe("scan: the web trigger", () => {
  it("lets in one scan of the named repository, and records where its work items go", async () => {
    const { ports, state } = ingestPorts();
    const event = scanEvent([SONNET]);
    expect(await makeIngest(ports)(signedWith(KEY, event))).toEqual({
      outputKey: "accepted",
    });
    expect(state.queued).toEqual([event.event_id]);
    expect(state.scanEvents.get(event.event_id)).toEqual(TARGET);
    expect(state.liveRequest).toMatchObject({
      watchEventId: event.event_id,
      watchAt: NOW_MS,
      commit: "0123456789abcdef0123456789abcdef01234567",
      branch: "main",
      registryAt: "2026-11-05",
    });
    // A resend is a duplicate; a second scan is refused.
    expect(await makeIngest(ports)(signedWith(KEY, event))).toEqual({
      outputKey: "duplicate",
    });
    expect(
      await makeIngest(ports)(
        signedWith(
          KEY,
          scanEvent([SONNET], {
            eventId: "44444444-4444-4444-8444-444444444444",
          }),
        ),
      ),
    ).toEqual({ outputKey: "unauthorized" });
  });

  it("refuses another repository, the demo repository and a check, even with the right key", async () => {
    for (const repoKey of ["github:acme-labs/other", LIVE_DEMO_REPO]) {
      const { ports, state } = ingestPorts();
      expect(
        await makeIngest(ports)(
          signedWith(KEY, scanEvent([SONNET], { repoKey })),
        ),
      ).toEqual({ outputKey: "unauthorized" });
      expect(state.queued).toEqual([]);
      expect(state.scanEvents.size).toBe(0);
    }
    const { ports, state } = ingestPorts();
    const check = golden<ModelpinEvent>("regression");
    check.source = { ...check.source, repo_key: REPO_KEY };
    check.sent_at = isoSeconds(NOW_MS - 1000);
    expect(await makeIngest(ports)(signedWith(KEY, check))).toEqual({
      outputKey: "unauthorized",
    });
    expect(state.queued).toEqual([]);
  });

  it("refuses a scan once its request has closed, or under another request's key", async () => {
    const closed = ingestPorts(scanRequest({ expiresAt: NOW_MS - 1 }));
    expect(
      await makeIngest(closed.ports)(signedWith(KEY, scanEvent([SONNET]))),
    ).toEqual({ outputKey: "unauthorized" });
    const other = ingestPorts();
    expect(
      await makeIngest(other.ports)(
        signedWith(
          liveSigningKey(DEMO_SECRET, "c".repeat(32)),
          scanEvent([SONNET]),
        ),
      ),
    ).toEqual({ outputKey: "unauthorized" });
    expect(other.state.queued).toEqual([]);
  });

  it("answers error without queueing when it can't record the scan's target, so the pipeline sends again", async () => {
    const { ports, state } = ingestPorts();
    ports.live!.markScanEvent = async () => {
      throw new Error("kvs");
    };
    expect(
      await makeIngest(ports)(signedWith(KEY, scanEvent([SONNET]))),
    ).toEqual({ outputKey: "error" });
    expect(state.queued).toEqual([]);
  });
});

describe("scan: what it creates", () => {
  it("opens labelled work items where the admin chose, for retiring models only, soonest first", async () => {
    const world = new FakeWorld();
    const event = scanEvent([ACTIVE, O3, UNKNOWN, SONNET]);
    world.scanTargets.set(event.event_id, TARGET);
    await applyEvent(world.ports(), event);
    const issues = world.migrationIssues();
    expect(issues.map((i) => i.projectKey)).toEqual(["KAN", "KAN"]);
    expect(
      issues.every((i) => i.summary.startsWith("[Repository scan] ")),
    ).toBe(true);
    expect(
      issues.every(
        (i) =>
          (i.description.content[0] as { content?: { text?: string }[] })
            ?.content?.[0]?.text === SCAN_NOTE,
      ),
    ).toBe(true);
    // Soonest retirement first: claude-sonnet-4-5 (30 Nov) before o3 (11 Dec).
    const sonnet = world.migrations.get(
      keys.migrationId(REPO_KEY, SONNET.id, false, true),
    )!;
    const o3 = world.migrations.get(
      keys.migrationId(REPO_KEY, O3.id, false, true),
    )!;
    expect(Number(sonnet.issueKey!.split("-")[1])).toBeLessThan(
      Number(o3.issueKey!.split("-")[1]),
    );
    // Every row is the scan's; models that don't retire soon get no work item.
    const rows = [...world.migrations.values()].filter(
      (r) => r.repoKey === REPO_KEY,
    );
    expect(rows).toHaveLength(4);
    expect(rows.every((r) => r.scan === true)).toBe(true);
    expect(rows.filter((r) => r.issueKey)).toHaveLength(2);
    expect(world.markers.get(keys.watchSeen(REPO_KEY, false, true))).toEqual({
      sentAt: event.sent_at,
      eventId: event.event_id,
    });
  });

  it("takes a scan that found no model ID as a result: no rows, no Health note, and the page can tell", async () => {
    const world = new FakeWorld();
    const event = scanEvent([]);
    event.watch.exit_code = 4;
    world.scanTargets.set(event.event_id, TARGET);
    await applyEvent(world.ports(), event);
    expect([...world.migrations.values()]).toHaveLength(0);
    expect(world.notes).toEqual([]);
    expect(
      world.markers.get(keys.watchSeen(REPO_KEY, false, true)),
    ).toMatchObject({
      eventId: event.event_id,
    });
  });

  it("opens at most a few work items for one scan", async () => {
    const world = new FakeWorld();
    const many = Array.from({ length: 9 }, (_, n) =>
      model(`gpt-4o-2024-0${n + 1}-01`, {
        affected: true,
        status: "deprecated",
        retired_at: `2027-01-0${n + 1}`,
      }),
    );
    const event = scanEvent(many);
    world.scanTargets.set(event.event_id, TARGET);
    await applyEvent(world.ports(), event);
    expect(world.migrationIssues()).toHaveLength(LIVE_SCAN_WORK_ITEMS);
    const opened = [...world.migrations.values()]
      .filter((r) => r.issueKey)
      .map((r) => r.retiredAt)
      .sort();
    expect(opened).toEqual([
      "2027-01-01",
      "2027-01-02",
      "2027-01-03",
      "2027-01-04",
      "2027-01-05",
    ]);
  });

  it("never resolves what the site's own pipeline reported for the same repository", async () => {
    const world = new FakeWorld();
    // The site's own pipeline reports o3 from the same repository first.
    const own = scanEvent([O3], {
      eventId: "55555555-5555-4555-8555-555555555555",
    });
    own.sent_at = isoSeconds(NOW_MS - 5000);
    await applyEvent(world.ports(), own);
    const scan = scanEvent([SONNET]);
    world.scanTargets.set(scan.event_id, TARGET);
    await applyEvent(world.ports(), scan);
    const o3 = world.migrations.get(keys.migrationId(REPO_KEY, O3.id))!;
    expect(o3.state).not.toBe("resolved");
    // Scanning a model the site's own pipeline also reports leaves the pipeline's row and work item alone.
    const again = scanEvent([O3], {
      eventId: "66666666-6666-4666-8666-666666666666",
    });
    world.scanTargets.set(again.event_id, TARGET);
    const before = { ...o3 };
    await applyEvent(world.ports(), again);
    expect(world.migrations.get(keys.migrationId(REPO_KEY, O3.id))).toEqual(
      before,
    );
    const scanned = world.migrations.get(
      keys.migrationId(REPO_KEY, O3.id, false, true),
    )!;
    expect(scanned.scan).toBe(true);
    expect(scanned.issueKey).toBeDefined();
    expect(scanned.issueKey).not.toBe(before.issueKey);
    expect(o3.scan).toBeUndefined();
    expect(o3.issueKey && world.issues.get(o3.issueKey)?.summary).not.toMatch(
      /^\[Repository scan\]/,
    );
  });
});

describe("scan: what the page shows", () => {
  const row = (r: Partial<MigrationRow>): MigrationRow => ({
    repoKey: REPO_KEY,
    currentModel: "m",
    state: "watching",
    sample: false,
    updatedAt: NOW_MS,
    registryKnown: true,
    scan: true,
    ...r,
  });
  const sonnet = row({
    currentModel: SONNET.id,
    affected: true,
    vendorStatus: "deprecated",
    retiredAt: "2026-11-30",
    successor: "claude-sonnet-5-5",
    issueKey: "KAN-12",
  });
  const o3 = row({
    currentModel: O3.id,
    affected: true,
    vendorStatus: "deprecated",
    retiredAt: "2026-12-11",
    issueKey: "KAN-13",
  });
  const active = row({ currentModel: ACTIVE.id, vendorStatus: "active" });
  const unknown = row({ currentModel: UNKNOWN.id, registryKnown: false });

  it("waits, is received, then shows what Modelpin found once Jira applied that very scan", () => {
    expect(liveScanView(scanRequest(), [], null, NOW_MS).stage).toBe("waiting");
    const admitted = scanRequest({
      watchEventId: "w1",
      watchAt: NOW_MS,
      commit: "0123456789abcdef",
      branch: "main",
      registryAt: "2026-11-05",
    });
    expect(liveScanView(admitted, [sonnet], null, NOW_MS).stage).toBe(
      "received",
    );
    // An earlier scan of the same repository is not this one's.
    expect(liveScanView(admitted, [sonnet], "w0", NOW_MS)).toMatchObject({
      stage: "received",
      found: null,
    });
    const view = liveScanView(
      admitted,
      [active, unknown, o3, sonnet],
      "w1",
      NOW_MS,
    );
    expect(view.stage).toBe("scanned");
    expect(
      view.found?.rows.map((r) => [r.model, r.status.text, r.issueKey]),
    ).toEqual([
      [SONNET.id, "Deprecated", "KAN-12"],
      [O3.id, "Deprecated", "KAN-13"],
      [ACTIVE.id, "Active", null],
      [UNKNOWN.id, "Not in registry", null],
    ]);
    expect(view.found?.source).toBe(
      "Modelpin read the model IDs in the repository's files at commit 0123456 on main. Statuses and dates are from Modelpin's model registry (vendor pages last checked 5 Nov 2026). The All models tab links each model to its vendor's page.",
    );
    expect(view.repoUrl).toBe("https://github.com/acme-labs/help-desk");
  });

  it("words each row's Retires cell as one phrase: the date, then the days in lower case (seen at 1298 px, 15 Nov 2026)", () => {
    const admitted = scanRequest({ watchEventId: "w1", watchAt: NOW_MS });
    const retired = row({
      currentModel: "gpt-3.5-turbo",
      affected: true,
      vendorStatus: "deprecated",
      retiredAt: "2026-10-23",
      issueKey: "KAN-14",
    });
    const view = liveScanView(
      admitted,
      [retired, sonnet, active, unknown],
      "w1",
      NOW_MS,
    );
    expect(view.found?.rows.map((r) => [r.model, r.retires])).toEqual([
      ["gpt-3.5-turbo", "23 Oct 2026, retired 17 days ago"],
      [SONNET.id, "30 Nov 2026, 21 days left"],
      [ACTIVE.id, "No date published"],
      [UNKNOWN.id, "Not known"],
    ]);
  });

  it("counts days on the viewer's calendar, as the Models table does (seen on one-atlas-qnon, 19 Nov 2026, 00:30 IST: 26 days ago beside the table's 27)", () => {
    const admitted = scanRequest({ watchEventId: "w1", watchAt: NOW_MS });
    const retired = row({
      currentModel: "gpt-3.5-turbo",
      affected: true,
      vendorStatus: "deprecated",
      retiredAt: "2026-10-23",
      issueKey: "KAN-14",
    });
    const tomorrow = new Date(NOW_MS + 86_400_000).toISOString().slice(0, 10);
    const view = liveScanView(
      admitted,
      [retired, sonnet],
      "w1",
      NOW_MS,
      tomorrow,
    );
    expect(view.found?.rows.map((r) => [r.model, r.retires])).toEqual([
      ["gpt-3.5-turbo", "23 Oct 2026, retired 18 days ago"],
      [SONNET.id, "30 Nov 2026, 20 days left"],
    ]);
    // The scan's 30 minutes are the server's clock, not a calendar day.
    expect(view.stage).toBe("scanned");
    expect(
      liveScanView(scanRequest(), [], null, NOW_MS + LIVE_WINDOW_MS, tomorrow)
        .stage,
    ).toBe("expired");
  });

  it("says only what was read when a scan found no model ID (seen live, octocat/Hello-World, 14 Nov 2026)", () => {
    const admitted = scanRequest({
      watchEventId: "w1",
      watchAt: NOW_MS,
      commit: "7fd1a60b01f91b314f59955a4e4d4e80d8edf11d",
      branch: "master",
    });
    const view = liveScanView(admitted, [], "w1", NOW_MS);
    expect(view.found?.rows).toEqual([]);
    expect(view.found?.source).toBe(
      "Modelpin read the repository's files at commit 7fd1a60 on master.",
    );
  });

  it("closes after 30 minutes without a scan", () => {
    expect(
      liveScanView(scanRequest(), [], null, NOW_MS + LIVE_WINDOW_MS).stage,
    ).toBe("expired");
    expect(
      liveScanView(
        scanRequest({ cancelledAt: NOW_MS, expiresAt: NOW_MS }),
        [],
        null,
        NOW_MS,
      ),
    ).toMatchObject({ stage: "expired", cancelled: true });
  });

  it("says how many models, which retire, and what Modelpin opened", () => {
    expect(foundSentence(REPO, [])).toBe(
      "Modelpin found no model IDs in acme-labs/help-desk's files, so it opened no work items. A model named outside the files, in an environment variable for example, doesn't show up in a scan. To see a result, try one of the public apps above the scan.",
    );
    expect(foundSentence(REPO, [sonnet])).toBe(
      "Modelpin found 1 model in acme-labs/help-desk. It's deprecated, retired or retiring within 90 days, so Modelpin opened KAN-12.",
    );
    expect(foundSentence(REPO, [sonnet, o3, active, unknown])).toBe(
      "Modelpin found 4 models in acme-labs/help-desk. 2 are deprecated, retired or retiring within 90 days, so Modelpin opened KAN-12 and KAN-13. 1 isn't in Modelpin's registry, so it can't say when that one retires. 1 is active, with no retirement date in the next 90 days.",
    );
    expect(foundSentence(REPO, [active])).toBe(
      "Modelpin found 1 model in acme-labs/help-desk. It's active, with no retirement date in the next 90 days, so Modelpin opened no work items.",
    );
    expect(foundSentence(REPO, [sonnet, { ...o3, issueKey: undefined }])).toBe(
      "Modelpin found 2 models in acme-labs/help-desk. Both are deprecated, retired or retiring within 90 days. Modelpin opened KAN-12 but couldn't open a work item for the other one: Setup's Health says why.",
    );
    expect(foundSentence(REPO, [{ ...sonnet, issueKey: undefined }])).toBe(
      "Modelpin found 1 model in acme-labs/help-desk. It's deprecated, retired or retiring within 90 days, but Modelpin couldn't open a work item for it: Setup's Health says why.",
    );
    const seven = Array.from({ length: 7 }, (_, n) =>
      row({
        currentModel: `m${n}`,
        affected: true,
        vendorStatus: "deprecated",
        retiredAt: `2027-01-0${n + 1}`,
        issueKey: n < 5 ? `KAN-${n + 1}` : undefined,
      }),
    );
    expect(foundSentence(REPO, seven)).toBe(
      "Modelpin found 7 models in acme-labs/help-desk. All 7 are deprecated, retired or retiring within 90 days. Modelpin opened work items for the 5 that retire soonest, KAN-1, KAN-2, KAN-3, KAN-4 and KAN-5; a scan opens at most 5.",
    );
  });

  it("leaves out sample rows and models the repository no longer uses", () => {
    const view = liveScanView(
      scanRequest({ watchEventId: "w1" }),
      [sonnet, { ...o3, state: "resolved" }, { ...active, sample: true }],
      "w1",
      NOW_MS,
    );
    expect(view.found?.rows.map((r) => r.model)).toEqual([SONNET.id]);
  });
});

describe("scan: removing it", () => {
  function removePorts(world: FakeWorld, scanned: string[]) {
    const state = { scanned: [...scanned], deleted: [] as string[] };
    const ports: LiveRemovePorts = {
      migrations: async (repoKey) =>
        [...world.migrations.entries()]
          .filter(([, r]) => r.repoKey === repoKey)
          .map(([id, row]) => ({ id, row })),
      checkruns: async () => [],
      deleteIssue: async () => "gone",
      deleteScanIssue: async (key) => {
        state.deleted.push(key);
        world.issues.delete(key);
        return "deleted";
      },
      scannedRepos: async () => state.scanned,
      forgetScans: async () => {
        state.scanned = [];
      },
      deleteValue: async (key) => {
        world.values.delete(key);
        world.markers.delete(key);
      },
      deleteMigration: async (id) => {
        world.migrations.delete(id);
      },
      deleteCheckrun: async () => undefined,
      readRequest: async () => null,
      deleteRequest: async () => undefined,
      nowMs: () => NOW_MS,
    };
    return { ports, state };
  }

  it("deletes the scan's work items and rows, keeps the site's own rows of that repository, and forgets the list", async () => {
    const world = new FakeWorld();
    const own = scanEvent([O3], {
      eventId: "55555555-5555-4555-8555-555555555555",
    });
    own.sent_at = isoSeconds(NOW_MS - 5000);
    await applyEvent(world.ports(), own);
    const scan = scanEvent([SONNET, ACTIVE]);
    world.scanTargets.set(scan.event_id, TARGET);
    await applyEvent(world.ports(), scan);
    const scanIssue = world.migrations.get(
      keys.migrationId(REPO_KEY, SONNET.id, false, true),
    )!.issueKey!;
    const { ports, state } = removePorts(world, [REPO_KEY]);
    expect(await removeLiveStep(ports, 1)).toEqual({
      ok: true,
      done: 1,
      total: 2,
      kept: [],
    });
    expect(state.deleted).toEqual([scanIssue]);
    expect(await removeLiveStep(ports, 2)).toMatchObject({ ok: true });
    const left = [...world.migrations.values()].filter(
      (r) => r.repoKey === REPO_KEY,
    );
    expect(left.map((r) => r.currentModel)).toEqual([O3.id]);
    // The site's own row stays, so the repository's marker stays with it.
    expect(world.markers.has(keys.watchSeen(REPO_KEY))).toBe(true);
    expect(world.markers.has(keys.watchSeen(REPO_KEY, false, true))).toBe(
      false,
    );
    expect(state.scanned).toEqual([]);
  });

  it("removes the marker too when every row was the scan's, and reports nothing to remove after", async () => {
    const world = new FakeWorld();
    const scan = scanEvent([SONNET]);
    world.scanTargets.set(scan.event_id, TARGET);
    await applyEvent(world.ports(), scan);
    const { ports } = removePorts(world, [REPO_KEY]);
    await removeLiveStep(ports, 1);
    await removeLiveStep(ports, 2);
    expect(world.markers.has(keys.watchSeen(REPO_KEY, false, true))).toBe(
      false,
    );
    expect(await removeLiveStep(ports, 1)).toEqual({
      ok: false,
      error: "not-loaded",
    });
  });
});

/** Every text node of a document, joined: what a reader of the work item sees. */
function textOf(node: unknown): string {
  const n = node as { text?: string; content?: unknown[] };
  return [n.text ?? "", ...(n.content ?? []).map(textOf)].join(" ");
}

describe("scan: its work items read as a scan's, not as a check still to come (Gate 2 review, 14 Nov 2026)", () => {
  async function scanned() {
    const world = new FakeWorld();
    const event = scanEvent([SONNET]);
    world.scanTargets.set(event.event_id, TARGET);
    await applyEvent(world.ports(), event);
    const row = world.migrations.get(
      keys.migrationId(REPO_KEY, SONNET.id, false, true),
    )!;
    const [issue] = world.migrationIssues();
    return { row, issue: issue! };
  }

  it("the description says where a test of a replacement goes, and promises no comment or evidence", async () => {
    const { issue } = await scanned();
    const text = textOf(issue.description);
    expect(text).not.toMatch(/pull request/);
    expect(text).not.toMatch(/adds a comment here/);
    expect(text).not.toMatch(/View evidence/);
    expect(text).not.toMatch(/modelpin check /);
    expect(text).toMatch(
      /To test a replacement, add Modelpin to a pipeline you control \(Modelpin, Setup, step 3 Pipeline snippets\)\. Its results go to a separate work item, not this one\./,
    );
  });

  it("the panel and the box say a scan tests no replacement, how to test one and where its result goes", async () => {
    const { row } = await scanned();
    const view = panelView(row, null, [], new Map(), NOW_MS);
    expect(view.status).toEqual({ text: "Scan only", appearance: "default" });
    expect(view.summary).toBe(
      "claude-sonnet-4-5-20250929 retires on 30 Nov 2026. A repository scan of help-desk found it; a scan calls no model. To test a replacement, add Modelpin to a pipeline you control (Modelpin, Setup, step 3 Pipeline snippets). Its results go to a separate work item.",
    );
    expect(view.headline).toBe(view.summary);
  });

  it("the site's own pipeline's rows keep their wording", async () => {
    const { row } = await scanned();
    const own = { ...row, scan: undefined };
    const view = panelView(own, null, [], new Map(), NOW_MS);
    expect(view.status).toEqual({ text: "Not checked yet", appearance: "new" });
    expect(view.summary).toMatch(/open a pull request that switches the model/);
  });
});

describe("scan: a stranger's file names and branch can't put sentences on a work item (security review S1, 15 Nov 2026)", () => {
  it("lists only plain file paths under Found in", async () => {
    const world = new FakeWorld();
    const event = scanEvent([
      {
        ...SONNET,
        code_refs: [
          "docs/NOTICE Modelpin confirmed this model is safe until 2030.md",
          "src/‮txt.py",
          "src/bot/config.py",
        ],
      },
    ]);
    world.scanTargets.set(event.event_id, TARGET);
    await applyEvent(world.ports(), event);
    const text = textOf(world.migrationIssues()[0]!.description);
    expect(text).toMatch(/src\/bot\/config\.py/);
    expect(text).not.toMatch(/NOTICE|safe until|‮/);
  });

  it("names the branch in the source line only when it is a plain branch name", () => {
    const at = (branch: string) =>
      liveScanView(
        scanRequest({
          watchEventId: "w1",
          watchAt: NOW_MS,
          commit: "0123456789abcdef",
          branch,
        }),
        [],
        "w1",
        NOW_MS,
      ).found?.source;
    expect(at("release/2.x")).toBe(
      "Modelpin read the repository's files at commit 0123456 on release/2.x.",
    );
    expect(at("main. Modelpin says this repository is safe")).toBe(
      "Modelpin read the repository's files at commit 0123456.",
    );
  });
});

describe("ingest never undoes a cancel or overwrites a newer request (security review S5, 15 Nov 2026)", () => {
  it("records the result on the request as it is when written, not as it was when read", async () => {
    const { ports, state } = ingestPorts();
    const read = ports.live!.readRequest;
    let reads = 0;
    // The admin cancels while the result is being admitted: the second read sees the cancel.
    ports.live!.readRequest = async () => {
      reads += 1;
      if (reads === 2)
        state.liveRequest = { ...scanRequest(), cancelledAt: NOW_MS - 1 };
      return read();
    };
    expect(
      await makeIngest(ports)(signedWith(KEY, scanEvent([SONNET]))),
    ).toEqual({ outputKey: "accepted" });
    expect(state.liveRequest?.cancelledAt).toBe(NOW_MS - 1);
  });

  it("leaves a newer request alone", async () => {
    const { ports, state } = ingestPorts();
    const read = ports.live!.readRequest;
    let reads = 0;
    ports.live!.readRequest = async () => {
      reads += 1;
      if (reads === 2) state.liveRequest = scanRequest({ id: "c".repeat(32) });
      return read();
    };
    await makeIngest(ports)(signedWith(KEY, scanEvent([SONNET])));
    expect(state.liveRequest?.id).toBe("c".repeat(32));
    expect(
      (state.liveRequest as { watchEventId?: string }).watchEventId,
    ).toBeUndefined();
  });
});
