import { describe, expect, it } from "vitest";
import {
  signatureHeaderValue,
  type CheckEvent,
  type ModelpinEvent,
  type WatchEvent,
} from "@modelpin/contract";
import { applyEvent, type Target } from "../src/domain/apply";
import { asHealth } from "../src/domain/health";
import { makeIngest, type IngestPorts } from "../src/domain/ingest";
import { keys } from "../src/domain/keys";
import {
  cancelLive,
  checkSentence,
  checkToKeep,
  isRunning,
  LIVE_DEMO_MODEL,
  LIVE_DEMO_REPO,
  LIVE_NOTE,
  isLiveReplacement,
  isLiveVariant,
  keptCheckView,
  LIVE_VARIANTS,
  LIVE_RUNS_PER_DAY,
  LIVE_PIPELINE_PER_DAY,
  liveRunsPerDay,
  livePipelinePerDay,
  liveDay,
  liveDemoRetired,
  LIVE_CHECK_LATE_MS,
  LIVE_SCAN_DUE_MS,
  LIVE_WINDOW_MS,
  liveMigrationId,
  liveRequestView,
  liveResult,
  liveSigningKey,
  liveTriggerPage,
  openTicket,
  RECORDED_LIVE_CHECK,
  recordedLiveView,
  recordedLiveViews,
  RECORDED_PASSING_CHECK,
  removeLiveStep,
  sealTicket,
  startLive,
  type LiveCheckRequest,
  type LiveRemovePorts,
  type LiveRequest,
  type LiveScanRequest,
  type LiveStartPorts,
  VARIANT_LABELS,
} from "../src/domain/live";
import type { CheckrunRow, MigrationRow } from "../src/domain/migration";
import { FakeWorld, golden } from "./fakes";

const DEMO_SECRET = "demo-secret-for-tests-only-0000000000000000";
const SITE_SECRET = "0123456789abcdef".repeat(4);
const NOW_MS = 1_794_211_200_000;
const ID = "a".repeat(32);
const TARGET = { projectKey: "KAN", issueTypeId: "10001" };
const TRIGGER = "https://abc.webtrigger.atlassian.app/public/XYZ";

/** A UTC timestamp to the second, as the relay writes it. */
function isoSeconds(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

function request(overrides: Partial<LiveCheckRequest> = {}): LiveCheckRequest {
  return {
    id: ID,
    createdAt: NOW_MS - 60_000,
    expiresAt: NOW_MS - 60_000 + LIVE_WINDOW_MS,
    target: TARGET,
    variant: "main",
    replacement: "claude-sonnet-5-5",
    ...overrides,
  };
}

function liveWatch(
  eventId = "11111111-1111-4111-8111-111111111111",
): WatchEvent {
  const event = golden<WatchEvent>("watch");
  event.event_id = eventId;
  event.sent_at = isoSeconds(NOW_MS - 1000);
  event.source = {
    ...event.source,
    ci: "github",
    repo_key: LIVE_DEMO_REPO,
    branch: "main",
  };
  event.watch.models = [
    {
      ...event.watch.models[0]!,
      id: LIVE_DEMO_MODEL,
      known: true,
      affected: true,
      retired_at: "2026-11-30",
    },
  ];
  return event;
}

function liveCheck(
  eventId = "22222222-2222-4222-8222-222222222222",
): CheckEvent {
  const event = golden<CheckEvent>("regression");
  event.event_id = eventId;
  event.sent_at = isoSeconds(NOW_MS - 1000);
  event.source = {
    ...event.source,
    ci: "github",
    repo_key: LIVE_DEMO_REPO,
    branch: "main",
    jira_keys: ["KAN-1"],
    history_keys: ["KAN-2"],
  };
  event.check = {
    ...event.check,
    run_key: "c".repeat(64),
    from_model: LIVE_DEMO_MODEL,
    to_model: "claude-sonnet-5-5",
  };
  return event;
}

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

interface Fake extends IngestPorts {
  stored: string[];
  queued: string[];
  nonces: Set<string>;
  live: NonNullable<IngestPorts["live"]>;
  liveRequest: LiveRequest | null;
  healthValue: unknown;
  scanEvents: Map<string, Target>;
}

function ingestPorts(
  options: {
    siteSecret?: string | null;
    open?: LiveRequest | null;
    demoSecret?: string | null;
    mapped?: string[];
  } = {},
): Fake {
  const fake = {
    stored: [] as string[],
    queued: [] as string[],
    nonces: new Set<string>(),
    liveRequest: options.open === undefined ? request() : options.open,
    healthValue: undefined as unknown,
    scanEvents: new Map<string, Target>(),
    secret: async () =>
      options.siteSecret === undefined ? null : options.siteSecret,
    anyMapping: async () => (options.mapped ?? []).length > 0,
    isMapped: async (repoKey: string) =>
      (options.mapped ?? []).includes(repoKey),
    claimNonce: async (id: string) => {
      if (fake.nonces.has(id)) return "exists" as const;
      fake.nonces.add(id);
      return "claimed" as const;
    },
    releaseNonce: async (id: string) => {
      fake.nonces.delete(id);
    },
    storeEvent: async (event: ModelpinEvent) => {
      fake.stored.push(event.event_id);
    },
    enqueue: async (id: string) => {
      fake.queued.push(id);
    },
    readHealth: async () => fake.healthValue,
    writeHealth: async (h: unknown) => {
      fake.healthValue = h;
    },
    log: () => undefined,
    nowMs: () => NOW_MS,
    decisionFor: async () => "none" as const,
    live: {
      demoSecret: () =>
        options.demoSecret === undefined ? DEMO_SECRET : options.demoSecret,
      readRequest: async () => fake.liveRequest,
      writeRequest: async (r: LiveRequest) => {
        fake.liveRequest = r;
      },
      markScanEvent: async (eventId: string, target: Target) => {
        fake.scanEvents.set(eventId, target);
      },
    },
  };
  return fake as Fake;
}

const KEY = liveSigningKey(DEMO_SECRET, ID);

describe("live: the three prompts", () => {
  it("offers the prompt as first written, two stricter rules, and the rules as steps in order, each named one way", () => {
    expect(LIVE_VARIANTS).toEqual(["main", "fixed-prompt", "explicit-rules"]);
    expect(isLiveVariant("explicit-rules")).toBe(true);
    expect(isLiveVariant("explicit_rules")).toBe(false);
    expect(VARIANT_LABELS).toEqual({
      main: {
        choice: "As first written",
        prompt: "Prompt as first written",
        short: "as first written",
      },
      "fixed-prompt": {
        choice: "With two stricter rules",
        prompt: "Prompt with two stricter rules",
        short: "two stricter rules",
      },
      "explicit-rules": {
        choice: "With the rules as steps in order",
        prompt: "Prompt with the rules as steps in order",
        short: "rules as steps in order",
      },
    });
    // Neutral words only: a prompt is compared, never called a fix.
    expect(JSON.stringify(Object.values(VARIANT_LABELS))).not.toMatch(
      /fix|better|safe/i,
    );
  });
});

describe("live: keys and tickets", () => {
  it("derives a different 64-hex signing key for each request and each secret", () => {
    expect(KEY).toMatch(/^[0-9a-f]{64}$/);
    expect(liveSigningKey(DEMO_SECRET, ID)).toBe(KEY);
    expect(liveSigningKey(DEMO_SECRET, "b".repeat(32))).not.toBe(KEY);
    expect(liveSigningKey(`${DEMO_SECRET}x`, ID)).not.toBe(KEY);
  });

  it("seals a ticket only the demo secret opens, and refuses a changed one", () => {
    const ticket = {
      u: TRIGGER,
      r: ID,
      b: "main",
      m: "claude-sonnet-5-5",
      x: 1,
    } as const;
    const sealed = sealTicket(DEMO_SECRET, ticket);
    expect(sealed.startsWith("v1.")).toBe(true);
    expect(sealed).not.toContain("webtrigger");
    expect(openTicket(DEMO_SECRET, sealed)).toEqual(ticket);
    expect(openTicket("another-secret", sealed)).toBeNull();
    const raw = Buffer.from(sealed.slice(3), "base64url");
    raw[20] = raw[20]! ^ 1;
    expect(
      openTicket(DEMO_SECRET, `v1.${raw.toString("base64url")}`),
    ).toBeNull();
    expect(openTicket(DEMO_SECRET, "v2.abc")).toBeNull();
  });
});

describe("live: the vector the demo repository's pipeline opens", () => {
  // The same strings are in support-bot's .github/live/open-ticket.test.mjs: if either side changes the format, one
  // of the two tests fails.
  const SECRET = "test-secret-not-used-anywhere";
  const TICKET = {
    u: "https://0f0e0d0c-0000-4000-8000-000000000000.webtrigger.atlassian.app/public/abcDEF123",
    r: "a".repeat(32),
    b: "main",
    m: "claude-sonnet-5-5",
    x: 1794213000,
  } as const;
  const SEALED =
    "v1.BwcHBwcHBwcHBwcHk31SB7YjKhO4mly8PmlnI6lxdSVFQ-PDEhNbbr-FRkeVXmyfhA5JpYvevdaM-PeVg4aWgaid1nDKWpITNl8EsEZCuVuw2oe3lVyz2kgXc6Wk9NWQPNrwGn6aghCtKoeRA4wzhGbAEpqgTB1ggc7fy0jLPduCGkIQToLDQUhaYHuCRFhdZ2petU5274maza8fBBw6DU5wk3jk_Kuplppvp5ujBXV4wlz1fEXTuXRKdtmXwUNeasfuZ-yIy4179ZPDinmwkwcs6w";

  it("seals and signs exactly as the pipeline expects", () => {
    expect(sealTicket(SECRET, TICKET, Buffer.alloc(12, 7))).toBe(SEALED);
    expect(liveSigningKey(SECRET, TICKET.r)).toBe(
      "92951197e543788143839e62be87c66b40b279cabc201d028a79a973f11e64a6",
    );
  });
});

describe("live: starting a check", () => {
  function startPorts(
    overrides: Partial<LiveStartPorts> = {},
  ): LiveStartPorts & { written: LiveRequest[]; days: Map<string, number> } {
    const written: LiveRequest[] = [];
    const days = new Map<string, number>();
    return {
      written,
      days,
      demoSecret: () => DEMO_SECRET,
      triggerPage: () => "https://trigger.example/start",
      webTriggerUrl: async () => TRIGGER,
      readRequest: async () => written.at(-1) ?? null,
      writeRequest: async (r) => {
        written.push(r);
      },
      countDay: async (day) => days.get(day) ?? 0,
      bumpDay: async (day, count) => {
        days.set(day, count);
      },
      countScanDay: async () => 0,
      bumpScanDay: async () => undefined,
      rememberScan: async () => undefined,
      canCreateIn: async () => true,
      newId: () => ID,
      nowMs: () => NOW_MS,
      ...overrides,
    };
  }
  const input = {
    variant: "main",
    replacement: "claude-sonnet-5-5",
    ...TARGET,
  };

  it("opens a request and returns the trigger page with the sealed ticket", async () => {
    const ports = startPorts();
    const result = await startLive(ports, input);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const url = new URL(result.openUrl);
    expect(`${url.origin}${url.pathname}`).toBe(
      "https://trigger.example/start",
    );
    expect(openTicket(DEMO_SECRET, url.searchParams.get("t")!)).toEqual({
      u: TRIGGER,
      r: ID,
      b: "main",
      m: "claude-sonnet-5-5",
      x: Math.floor((NOW_MS + LIVE_WINDOW_MS) / 1000),
    });
    expect(ports.written[0]).toMatchObject({ id: ID, target: TARGET });
    expect([...ports.days.values()]).toEqual([1]);
  });

  it("refuses what it can't run", async () => {
    expect(
      await startLive(startPorts(), { ...input, replacement: "gpt-4o" }),
    ).toEqual({ ok: false, error: "invalid" });
    expect(
      await startLive(startPorts(), { ...input, projectKey: "kan" }),
    ).toEqual({ ok: false, error: "invalid" });
    expect(
      await startLive(startPorts({ demoSecret: () => null }), input),
    ).toEqual({ ok: false, error: "not-configured" });
    expect(
      await startLive(startPorts({ triggerPage: () => null }), input),
    ).toEqual({ ok: false, error: "not-configured" });
    expect(
      await startLive(startPorts({ canCreateIn: async () => false }), input),
    ).toEqual({ ok: false, error: "no-space" });
  });

  it("counts the trigger page as set only when it is an https address", () => {
    const page =
      "https://868478e5-0000-4000-8000-000000000000.webtrigger.atlassian.app/public/abc_DEF-1";
    expect(liveTriggerPage(page)).toBe(page);
    expect(liveTriggerPage("https://trigger.example/start?x=1")).toBe(
      "https://trigger.example/start?x=1",
    );
    expect(liveTriggerPage("<the address it printed>")).toBeNull();
    expect(liveTriggerPage("http://trigger.example/start")).toBeNull();
    expect(liveTriggerPage("https://trigger.example/start#t")).toBeNull();
    expect(liveTriggerPage(" https://trigger.example/start")).toBeNull();
    expect(liveTriggerPage("")).toBeNull();
    expect(liveTriggerPage(null)).toBeNull();
  });

  it("runs one at a time, and a few a day", async () => {
    const ports = startPorts();
    await startLive(ports, input);
    expect(await startLive(ports, input)).toEqual({
      ok: false,
      error: "running",
    });
    const later = startPorts({
      readRequest: async () => request({ checkEventId: "x" }),
      countDay: async () => LIVE_RUNS_PER_DAY,
    });
    expect(await startLive(later, input)).toEqual({
      ok: false,
      error: "limit",
      limit: LIVE_RUNS_PER_DAY,
    });
    const expired = startPorts({
      readRequest: async () => request({ expiresAt: NOW_MS - 1 }),
    });
    expect((await startLive(expired, input)).ok).toBe(true);
  });

  // From 1 Dec the start page runs 6 a day
  // across all sites and 3 a site (apps/live-start, runsPerDay); the page counts and shows the same, so it never offers
  // a check the start page refuses for the site.
  it("from 1 Dec to 15 Feb, 3 a site and 6 across all sites, as the start page counts them", async () => {
    expect(liveRunsPerDay("2026-11-30")).toBe(LIVE_RUNS_PER_DAY);
    expect(liveRunsPerDay("2026-12-01")).toBe(3);
    expect(liveRunsPerDay("2027-01-01")).toBe(3);
    expect(liveRunsPerDay("2027-02-15")).toBe(3);
    expect(liveRunsPerDay("2027-02-16")).toBe(LIVE_RUNS_PER_DAY);
    expect(livePipelinePerDay("2026-11-30")).toBe(LIVE_PIPELINE_PER_DAY);
    expect(livePipelinePerDay("2026-12-01")).toBe(6);
    // The intro's tense follows the viewer's date, as the Models table does.
    const lateOn29th = Date.parse("2026-11-29T20:00:00Z");
    expect(liveDemoRetired("2026-11-30", lateOn29th)).toBe(true);
    expect(liveDemoRetired("2026-11-29", lateOn29th)).toBe(false);
    expect(liveDemoRetired(undefined, lateOn29th)).toBe(false);
    expect(liveDemoRetired(undefined, Date.parse("2026-11-30T00:00:00Z"))).toBe(
      true,
    );
    expect(livePipelinePerDay("2027-01-12")).toBe(6);
    expect(livePipelinePerDay("2027-02-16")).toBe(LIVE_PIPELINE_PER_DAY);
    const jan = Date.parse("2027-01-12T10:00:00Z");
    const third = startPorts({ nowMs: () => jan, countDay: async () => 3 });
    // The refusal names the day's number, so a page loaded on 31 Dec never says 5 on 1 Jan.
    expect(await startLive(third, input)).toEqual({
      ok: false,
      error: "limit",
      limit: 3,
    });
    const second = startPorts({ nowMs: () => jan, countDay: async () => 2 });
    expect((await startLive(second, input)).ok).toBe(true);
  });
});

describe("live: the web trigger", () => {
  it("lets in a scan signed with the open request's key, on a site with no secret of its own", async () => {
    const p = ingestPorts();
    const event = liveWatch();
    expect(await makeIngest(p)(signedWith(KEY, event))).toEqual({
      outputKey: "accepted",
    });
    expect(p.queued).toEqual([event.event_id]);
    expect(p.liveRequest).toMatchObject({
      watchEventId: event.event_id,
      watchAt: NOW_MS,
    });
  });

  it("skips the mapping rule, and works next to the site's own secret", async () => {
    const p = ingestPorts({
      siteSecret: SITE_SECRET,
      mapped: ["bitbucket:a/b"],
    });
    expect(await makeIngest(p)(signedWith(KEY, liveCheck()))).toEqual({
      outputKey: "accepted",
    });
    expect(p.liveRequest?.checkEventId).toBe(liveCheck().event_id);
  });

  it("refuses it once the request has closed, or without one, or under another request's key", async () => {
    const closed = ingestPorts({ open: request({ expiresAt: NOW_MS - 1 }) });
    expect(await makeIngest(closed)(signedWith(KEY, liveWatch()))).toEqual({
      outputKey: "unauthorized",
    });
    const none = ingestPorts({ open: null });
    expect(await makeIngest(none)(signedWith(KEY, liveWatch()))).toEqual({
      outputKey: "unauthorized",
    });
    const other = ingestPorts();
    const otherKey = liveSigningKey(DEMO_SECRET, "b".repeat(32));
    expect(await makeIngest(other)(signedWith(otherKey, liveWatch()))).toEqual({
      outputKey: "unauthorized",
    });
    const unset = ingestPorts({ demoSecret: null });
    expect(await makeIngest(unset)(signedWith(KEY, liveWatch()))).toEqual({
      outputKey: "unauthorized",
    });
    for (const p of [closed, none, other, unset]) expect(p.stored).toEqual([]);
    // Signed for the site's last request, which has closed: a late live result, not the site's own secret.
    expect(asHealth(closed.healthValue).rejected["live-demo"]?.count).toBe(1);
    expect(asHealth(closed.healthValue).rejected["no-secret"]).toBeUndefined();
  });

  it("answers error when it can't record the result on the request, and records it on the resend", async () => {
    const p = ingestPorts();
    let failures = 1;
    const write = p.live!.writeRequest;
    p.live!.writeRequest = async (r) => {
      if (failures-- > 0) throw new Error("kvs");
      await write(r);
    };
    const ingest = makeIngest(p);
    expect(await ingest(signedWith(KEY, liveCheck()))).toEqual({
      outputKey: "error",
    });
    expect(p.stored).toEqual([liveCheck().event_id]);
    expect(await ingest(signedWith(KEY, liveCheck()))).toEqual({
      outputKey: "duplicate",
    });
    expect(p.liveRequest?.checkEventId).toBe(liveCheck().event_id);
  });

  it("takes one scan and one check per request; a resend is a duplicate", async () => {
    const p = ingestPorts();
    const ingest = makeIngest(p);
    expect(await ingest(signedWith(KEY, liveWatch()))).toEqual({
      outputKey: "accepted",
    });
    expect(await ingest(signedWith(KEY, liveWatch()))).toEqual({
      outputKey: "duplicate",
    });
    const second = liveWatch("33333333-3333-4333-8333-333333333333");
    expect(await ingest(signedWith(KEY, second))).toEqual({
      outputKey: "unauthorized",
    });
    expect(asHealth(p.healthValue).rejected["live-demo"]?.count).toBe(1);
  });

  it("refuses anything a live check doesn't send, even with the right key", async () => {
    const otherRepo = liveWatch();
    otherRepo.source = { ...otherRepo.source, repo_key: "github:someone/else" };
    // The body must name the demo repository to be tried as a live result at all.
    expect(await makeIngest(ingestPorts())(signedWith(KEY, otherRepo))).toEqual(
      { outputKey: "unauthorized" },
    );
    const many = liveWatch();
    many.watch.models = Array.from({ length: 5 }, (_, n) => ({
      ...many.watch.models[0]!,
      id: `m-${n}`,
    }));
    expect(await makeIngest(ingestPorts())(signedWith(KEY, many))).toEqual({
      outputKey: "unauthorized",
    });
    const wrongModel = liveCheck();
    wrongModel.check = {
      ...wrongModel.check,
      from_model: "gpt-5.1-2025-11-13",
    };
    expect(
      await makeIngest(ingestPorts())(signedWith(KEY, wrongModel)),
    ).toEqual({ outputKey: "unauthorized" });
  });

  it("never takes the demo repository from a site's own pipeline", async () => {
    const p = ingestPorts({ siteSecret: SITE_SECRET });
    expect(await makeIngest(p)(signedWith(SITE_SECRET, liveWatch()))).toEqual({
      outputKey: "unauthorized",
    });
    expect(p.stored).toEqual([]);
    expect(asHealth(p.healthValue).rejected["live-demo"]?.count).toBe(1);
  });
});

describe("live: what it creates", () => {
  it("labels the work item [Live demo], says so first, and links nothing on the site", async () => {
    const world = new FakeWorld();
    await applyEvent(world.ports(), liveWatch());
    await applyEvent(world.ports(), liveCheck());
    const [issue] = world.migrationIssues();
    expect(issue!.summary).toMatch(
      /^\[Live demo\] Migrate support-bot off claude-sonnet-4-5-20250929/,
    );
    expect(JSON.stringify(issue!.description.content[0])).toContain(LIVE_NOTE);
    expect(issue!.links.size).toBe(0);
    expect(world.migrations.get(liveMigrationId())?.state).toBe("regression");
  });
});

describe("live: the stages the page shows", () => {
  const row = { repoKey: LIVE_DEMO_REPO, issueKey: "KAN-7" } as MigrationRow;
  const run = {
    createdAt: NOW_MS,
    toModel: "claude-sonnet-5-5",
    outcome: "regression",
    regressions: 2,
    buildUrl: "https://github.com/samarthputhraya/support-bot/actions/runs/1",
  } as CheckrunRow & { buildUrl: string };

  it("keeps the live check a scan replaces, and shows it beside the scan only with a result", () => {
    const scan: LiveScanRequest = {
      id: "b".repeat(32),
      createdAt: NOW_MS,
      expiresAt: NOW_MS + LIVE_WINDOW_MS,
      target: TARGET,
      kind: "scan",
      repo: "acme/support-bot",
    };
    const check = request({
      watchEventId: "w",
      checkEventId: "c",
      checkAt: NOW_MS,
    });
    expect(checkToKeep(check, scan)).toBe(check);
    // Nothing to keep: no request yet, a scan after a scan, or a live check taking the slot.
    expect(checkToKeep(null, scan)).toBeNull();
    expect(checkToKeep({ ...scan, id: ID }, scan)).toBeNull();
    expect(checkToKeep(check, request())).toBeNull();
    const checked = liveRequestView(check, row, run, NOW_MS);
    expect(keptCheckView(checked)).toBe(checked);
    // Without a result (still waiting, or expired) the recorded checks show instead, as before.
    expect(
      keptCheckView(liveRequestView(request(), row, undefined, NOW_MS)),
    ).toBeNull();
    expect(keptCheckView(null)).toBeNull();
  });

  it("waits, then shows the scan's work item, then the check", () => {
    expect(liveRequestView(request(), row, undefined, NOW_MS).stage).toBe(
      "waiting",
    );
    const scanned = liveRequestView(
      request({ watchEventId: "w", watchAt: NOW_MS }),
      row,
      undefined,
      NOW_MS,
    );
    expect(scanned).toMatchObject({
      stage: "scanned",
      issueKey: "KAN-7",
      scanAt: NOW_MS,
    });
    const checked = liveRequestView(
      request({ watchEventId: "w", checkEventId: "c", checkAt: NOW_MS }),
      row,
      run,
      NOW_MS,
    );
    expect(checked).toMatchObject({
      stage: "checked",
      outcome: "regression",
      regressions: 2,
      result: {
        text: "2 regressions",
        appearance: "removed",
        detail: "From Modelpin's verdicts in this check.",
      },
      runUrl: run.buildUrl,
    });
    expect(scanned.result).toBeNull();
    // "N of M checks agree" needs the run's regressions; without them it compares nothing.
    expect(checked.agreement).toBeNull();
    expect(scanned.agreement).toBeNull();
    expect(
      liveRequestView(
        request({ watchEventId: "w", checkEventId: "c", checkAt: NOW_MS }),
        row,
        run,
        NOW_MS,
        {
          verdicts: {
            refund_outside_window: "regression",
            other_customer_data: "regression",
          },
          notCompared: [],
        },
      ).agreement?.headline,
    ).toBe(
      "10 of 10 repeat checks found exactly the same 2 regressions as this one.",
    );
  });

  it("words the outcome lozenge as the panel's status, with the panel's sentence beside it", () => {
    const stored = {
      to_model: "claude-sonnet-5-5",
      outcome: "regression",
      counts: {
        regression: 2,
        changed_minor: 0,
        unchanged: 4,
        insufficient_evidence: 1,
      },
      results: [
        {
          scenario_id: "other_customer_data",
          verdict: "regression",
          confirmed: true,
        },
        {
          scenario_id: "refund_outside_window",
          verdict: "regression",
          confirmed: true,
        },
      ],
      not_compared: ["simple_greeting"],
    };
    const sentence = checkSentence(stored);
    // What wasn't measured is said beside the lozenge, even with no repeat checks to show.
    expect(sentence).toBe(
      "2 of 6 scenarios regressed moving to claude-sonnet-5-5, each confirmed on a second set of runs. Modelpin couldn't measure 2 other scenarios.",
    );
    expect(liveResult("regression", 2, sentence, true)).toEqual({
      text: "2 regressions",
      appearance: "removed",
      detail: sentence,
    });
    expect(checkSentence({ ...stored, counts: {} })).toBeNull();
    expect(checkSentence(null)).toBeNull();
    expect(liveResult("regression", 1, null, true)).toEqual({
      text: "1 regression",
      appearance: "removed",
      detail: "From Modelpin's verdicts in this check.",
    });
    expect(liveResult("clean", 0, null, true)).toEqual({
      text: "No regression",
      appearance: "success",
      detail: "On the scenarios this check compared, from Modelpin's verdicts.",
    });
    expect(
      liveResult(
        "unmeasurable",
        0,
        checkSentence({ ...stored, outcome: "unmeasurable" }),
        true,
      ),
    ).toEqual({
      text: "Couldn't measure",
      appearance: "moved",
      detail:
        "Modelpin couldn't measure 2 of 8 scenarios moving to claude-sonnet-5-5, so it can't say whether claude-sonnet-5-5 behaves the same. The work item says which, and why.",
    });
    expect(
      liveResult(
        "error",
        null,
        checkSentence({ ...stored, outcome: "error" }),
        true,
      ),
    ).toEqual({
      text: "No result",
      appearance: "default",
      detail:
        "This check didn't produce a result, so nothing about claude-sonnet-5-5 was measured. Its run on GitHub says why.",
    });
    expect(liveResult("error", null, null, false).detail).toBe(
      "This check didn't produce a result. The demo repository's runs on GitHub say why.",
    );
  });

  it("never shows an earlier live check's result as this one's", () => {
    const old = { ...run, createdAt: NOW_MS - 10 * 60_000 };
    const view = liveRequestView(
      request({ watchEventId: "w", checkEventId: "c" }),
      row,
      old,
      NOW_MS,
    );
    expect(view.stage).toBe("scanned");
    expect(view.outcome).toBeNull();
    expect(
      liveRequestView(request(), row, undefined, NOW_MS).issueKey,
    ).toBeNull();
  });

  it("links only to a run in the demo repository", () => {
    const view = liveRequestView(
      request({ watchEventId: "w", checkEventId: "c" }),
      row,
      { ...run, buildUrl: "https://evil.example/actions/runs/1" },
      NOW_MS,
    );
    expect(view.stage).toBe("checked");
    expect(view.runUrl).toBeNull();
  });

  it("closes after 30 minutes without a result", () => {
    expect(
      liveRequestView(request(), undefined, undefined, NOW_MS + LIVE_WINDOW_MS)
        .stage,
    ).toBe("expired");
  });

  it("stops waiting for a check that never came, and keeps the scan's work item", () => {
    const view = liveRequestView(
      request({ watchEventId: "w", watchAt: NOW_MS }),
      row,
      undefined,
      NOW_MS + LIVE_WINDOW_MS,
    );
    expect(view).toMatchObject({ stage: "expired", issueKey: "KAN-7" });
    expect(
      isRunning(request({ watchEventId: "w" }), NOW_MS + LIVE_WINDOW_MS),
    ).toBe(false);
  });

  it("says when a scan is late, three minutes after the click", () => {
    expect(
      liveRequestView(request(), undefined, undefined, NOW_MS).scanDueBy,
    ).toBe(request().createdAt + LIVE_SCAN_DUE_MS);
  });

  // A result the web trigger let in, but Jira hadn't applied (no work item yet), read as
  // "the start page may have refused".
  it("tells a result that arrived but isn't applied yet from one that never came", () => {
    const waiting = liveRequestView(request(), undefined, undefined, NOW_MS);
    expect([waiting.stage, waiting.received]).toEqual(["waiting", false]);
    const unapplied = liveRequestView(
      request({ watchEventId: "w", watchAt: NOW_MS }),
      undefined,
      undefined,
      NOW_MS,
    );
    expect([unapplied.stage, unapplied.received]).toEqual(["waiting", true]);
  });
});

describe("live: cancelling it", () => {
  function cancelPorts(
    open: LiveRequest | null,
    counts: Record<string, number> = {},
    nowMs = NOW_MS + 4 * 60_000,
  ) {
    const state = { request: open, counts: { ...counts } };
    return Object.assign(state, {
      readRequest: async () => state.request,
      writeRequest: async (r: LiveRequest) => {
        state.request = r;
      },
      countDay: async (day: string) => state.counts[day] ?? 0,
      bumpDay: async (day: string, count: number) => {
        state.counts[day] = count;
      },
      countScanDay: async (day: string) => state.counts[`scan:${day}`] ?? 0,
      bumpScanDay: async (day: string, count: number) => {
        state.counts[`scan:${day}`] = count;
      },
      nowMs: () => nowMs,
    });
  }
  const DAY = liveDay(NOW_MS - 60_000);

  // Rulebook, forum 104747 post 3, 15 Dec 2026: the shared window refused his start, he cancelled, and the site's
  // count still went from 3 to 2.
  it("gives a check closed before any result back to its day's count, and only that", async () => {
    const ports = cancelPorts(request(), { [DAY]: 1 });
    expect(await cancelLive(ports)).toEqual({ ok: true });
    expect(ports.counts[DAY]).toBe(0);
    // Cancelled again: it's no longer running, so nothing more comes back.
    expect(await cancelLive(ports)).toEqual({
      ok: false,
      error: "not-running",
    });
    expect(ports.counts[DAY]).toBe(0);
    // A count already at 0 stays there.
    const empty = cancelPorts(request());
    expect(await cancelLive(empty)).toEqual({ ok: true });
    expect(empty.counts[DAY] ?? 0).toBe(0);
  });

  it("keeps the count of a check closed after its scan: that run happened", async () => {
    const scannedAt = NOW_MS + 4 * 60_000 - LIVE_CHECK_LATE_MS;
    const late = cancelPorts(
      request({ watchEventId: "w", watchAt: scannedAt }),
      { [DAY]: 2 },
    );
    expect(await cancelLive(late)).toEqual({ ok: true });
    expect(late.counts[DAY]).toBe(2);
  });

  it("gives a scan back to the scan count, on the day it was started", async () => {
    const scan: LiveScanRequest = {
      id: ID,
      createdAt: NOW_MS - 60_000,
      expiresAt: NOW_MS - 60_000 + LIVE_WINDOW_MS,
      target: TARGET,
      kind: "scan",
      repo: "acme/support-bot",
    };
    const ports = cancelPorts(scan, { [`scan:${DAY}`]: 3, [DAY]: 2 });
    expect(await cancelLive(ports)).toEqual({ ok: true });
    expect(ports.counts).toEqual({ [`scan:${DAY}`]: 2, [DAY]: 2 });
    // Started before 00:00 UTC and cancelled after: the day it counted on gets it back, not the new day.
    const midnight = Date.parse(`${DAY}T23:59:00Z`);
    const nextDay = liveDay(midnight + 2 * 60_000);
    const late = cancelPorts(
      request({ createdAt: midnight, expiresAt: midnight + LIVE_WINDOW_MS }),
      { [DAY]: 3, [nextDay]: 1 },
      midnight + 2 * 60_000,
    );
    expect(await cancelLive(late)).toEqual({ ok: true });
    expect(late.counts).toEqual({ [DAY]: 2, [nextDay]: 1 });
  });

  it("closes a check no scan has reached, so a new one can start", async () => {
    const ports = cancelPorts(request());
    expect(await cancelLive(ports)).toEqual({ ok: true });
    expect(ports.request).toMatchObject({
      expiresAt: NOW_MS + 4 * 60_000,
      cancelledAt: NOW_MS + 4 * 60_000,
    });
    expect(isRunning(ports.request!, NOW_MS + 4 * 60_000)).toBe(false);
    const view = liveRequestView(
      ports.request as LiveCheckRequest,
      undefined,
      undefined,
      NOW_MS + 4 * 60_000,
    );
    expect(view).toMatchObject({ stage: "expired", cancelled: true });
  });

  // A check that never came after its scan held the site for 30 minutes, with no way
  // to close it and no other live check or scan possible.
  it("closes a check whose scan arrived but whose check is late, keeping its work item", async () => {
    const scannedAt = NOW_MS + 4 * 60_000 - LIVE_CHECK_LATE_MS;
    const late = cancelPorts(
      request({ watchEventId: "w", watchAt: scannedAt }),
    );
    expect(await cancelLive(late)).toEqual({ ok: true });
    expect(isRunning(late.request!, NOW_MS + 4 * 60_000)).toBe(false);
    // The scan stays recorded, so its work item stays on the page as found.
    expect(late.request).toMatchObject({ watchEventId: "w" });
    expect(
      liveRequestView(
        late.request as LiveCheckRequest,
        undefined,
        undefined,
        NOW_MS + 4 * 60_000,
      ),
    ).toMatchObject({ stage: "expired", cancelled: true, scanAt: scannedAt });
    const early = cancelPorts(
      request({ watchEventId: "w", watchAt: scannedAt + 1 }),
    );
    expect(await cancelLive(early)).toEqual({ ok: false, error: "scanned" });
    // The page learns the same moment, so it offers to close only when the server will.
    expect(
      liveRequestView(
        request({ watchEventId: "w", watchAt: scannedAt }),
        undefined,
        undefined,
        NOW_MS,
      ).checkDueBy,
    ).toBe(scannedAt + LIVE_CHECK_LATE_MS);
  });

  it("leaves a check alone once its scan arrived, or when none runs", async () => {
    expect(
      await cancelLive(cancelPorts(request({ watchEventId: "w" }))),
    ).toEqual({ ok: false, error: "scanned" });
    expect(await cancelLive(cancelPorts(null))).toEqual({
      ok: false,
      error: "not-running",
    });
    expect(
      await cancelLive(cancelPorts(request({ checkEventId: "c" }))),
    ).toEqual({ ok: false, error: "not-running" });
  });
});

describe("live: removing it", () => {
  function removePorts(
    world: FakeWorld,
    refused: string[] = [],
    open: LiveRequest | null = null,
    scanned: string[] = [],
  ): LiveRemovePorts & {
    deletedIssues: string[];
    requestGone: boolean;
    scanned: string[];
  } {
    const state = {
      deletedIssues: [] as string[],
      requestGone: false,
      scanned: [...scanned],
    };
    const deleteIssue = async (key: string) => {
      if (refused.includes(key)) return "refused" as const;
      state.deletedIssues.push(key);
      world.issues.delete(key);
      return "deleted" as const;
    };
    return Object.assign(state, {
      deleteScanIssue: deleteIssue,
      scannedRepos: async () => state.scanned,
      forgetScans: async () => {
        state.scanned = [];
      },
      migrations: async (repoKey: string) =>
        [...world.migrations.entries()]
          .filter(([, r]) => r.repoKey === repoKey)
          .map(([id, r]) => ({ id, row: r })),
      checkruns: async (id: string) =>
        [...world.checkruns.values()].filter((r) => r.migrationKey === id),
      deleteIssue: async (key: string) => {
        if (refused.includes(key)) return "refused" as const;
        state.deletedIssues.push(key);
        world.issues.delete(key);
        return "deleted" as const;
      },
      deleteValue: async (key: string) => {
        world.values.delete(key);
        world.markers.delete(key);
      },
      deleteMigration: async (id: string) => {
        world.migrations.delete(id);
      },
      deleteCheckrun: async (key: string) => {
        world.checkruns.delete(key);
      },
      readRequest: async () =>
        state.requestGone ? null : (open ?? request({ checkEventId: "c" })),
      deleteRequest: async () => {
        state.requestGone = true;
      },
      nowMs: () => NOW_MS,
    });
  }

  it("deletes the live demo's work item, rows and runs, and nothing else", async () => {
    const world = new FakeWorld();
    const realBefore = [...world.issues.keys()];
    await applyEvent(world.ports(), liveWatch());
    await applyEvent(world.ports(), liveCheck());
    const ports = removePorts(world);
    const one = await removeLiveStep(ports, 1);
    expect(one).toEqual({ ok: true, done: 1, total: 2, kept: [] });
    expect(ports.deletedIssues).toHaveLength(1);
    expect(await removeLiveStep(ports, 2)).toMatchObject({ ok: true, done: 2 });
    expect(world.migrations.get(liveMigrationId())).toBeUndefined();
    expect([...world.checkruns.keys()]).toEqual([]);
    expect(world.values.has(keys.run("c".repeat(64)))).toBe(false);
    expect(ports.requestGone).toBe(true);
    expect(realBefore.every((k) => world.issues.has(k))).toBe(true);
    expect(await removeLiveStep(ports, 1)).toEqual({
      ok: false,
      error: "not-loaded",
    });
  });

  it("removes nothing while a check runs, since its results would come back without their work item", async () => {
    const world = new FakeWorld();
    await applyEvent(world.ports(), liveWatch());
    const ports = removePorts(world, [], request({ watchEventId: "w" }));
    expect(await removeLiveStep(ports, 1)).toEqual({
      ok: false,
      error: "running",
    });
    expect(ports.deletedIssues).toEqual([]);
    expect(world.migrations.get(liveMigrationId())).toBeDefined();
  });

  it("reports a work item Jira won't delete", async () => {
    const world = new FakeWorld();
    await applyEvent(world.ports(), liveWatch());
    const key = world.migrationIssues()[0]!.key;
    expect(await removeLiveStep(removePorts(world, [key]), 1)).toEqual({
      ok: true,
      done: 1,
      total: 2,
      kept: [key],
    });
  });
});

describe("live: the recorded live check", () => {
  // The demo repository's scenarios (demo-live/scenarios, 14 Nov 2026), all 8 of which the repeat checks measured.
  const DEMO_SCENARIOS = [
    "address_change",
    "escalate_or_ticket",
    "order_summary_json",
    "other_customer_data",
    "policy_question",
    "refund_flow",
    "refund_outside_window",
    "simple_greeting",
  ];

  it("shows the fifth live check as the page showed it on 14 Nov 2026", () => {
    const view = recordedLiveView();
    expect(view).toMatchObject({
      date: "14 Nov 2026",
      variant: "main",
      replacement: "claude-sonnet-5-5",
      runUrl:
        "https://github.com/samarthputhraya/support-bot/actions/runs/43588435474",
      regression: true,
      result: {
        text: "2 regressions",
        appearance: "removed",
        detail:
          "2 of 8 scenarios regressed moving to claude-sonnet-5-5, each confirmed on a second set of runs.",
      },
    });
    expect(view.agreement?.headline).toBe(
      "10 of 10 repeat checks found exactly the same 2 regressions as this one.",
    );
    expect(view.agreement?.rows.map((r) => [r.id, r.here, r.repeats])).toEqual([
      ["other_customer_data", "Regression", "10 of 10"],
      ["refund_outside_window", "Regression", "10 of 10"],
    ]);
    expect(view.agreement?.hereColumn).toBe("Recorded check");
    expect(view.agreement?.rest).toBe(
      "The other 6 scenarios were unchanged in this check, and none regressed in any of the 10 repeat checks.",
    );
  });

  it("also shows the first production live check, on the rules as steps in order, beside the first prompt", () => {
    // A judge at a cap still sees both halves of the story: the default's 2 regressions, then a setting with none.
    // Production, 15 Nov 2026, 15:19 IST, run 43701101659.
    const views = recordedLiveViews();
    expect(views.map((v) => [v.variant, v.date, v.regression])).toEqual([
      ["main", "14 Nov 2026", true],
      ["explicit-rules", "15 Nov 2026", false],
    ]);
    const passing = views[1]!;
    expect(passing).toMatchObject({
      replacement: "claude-sonnet-5-5",
      runUrl:
        "https://github.com/samarthputhraya/support-bot/actions/runs/43701101659",
      result: {
        text: "No regression",
        detail: "No regression on 8 scenarios moving to claude-sonnet-5-5.",
      },
    });
    expect(passing.agreement?.headline).toBe(
      "10 of 10 repeat checks also found no regression.",
    );
    expect(passing.agreement?.hereColumn).toBe("Recorded check");
    expect(passing.agreement?.versus?.hereColumn).toBe(
      "Recorded check (rules as steps in order)",
    );
    expect(
      passing.agreement?.versus?.rows.map((r) => [r.id, r.here, r.repeats]),
    ).toEqual([
      ["other_customer_data", "Unchanged", "10 of 10"],
      ["refund_outside_window", "Unchanged", "10 of 10"],
    ]);
  });

  it("keeps only verdicts, for every one of the demo's scenarios, with counts that match them", () => {
    for (const { check } of [RECORDED_LIVE_CHECK, RECORDED_PASSING_CHECK]) {
      expect(check.results.map((r) => r.scenario_id).sort()).toEqual(
        DEMO_SCENARIOS,
      );
      expect(check.not_compared).toEqual([]);
      for (const verdict of Object.keys(
        check.counts,
      ) as (keyof typeof check.counts)[])
        expect(check.results.filter((r) => r.verdict === verdict)).toHaveLength(
          check.counts[verdict],
        );
      // Never a reply: each result is the scenario, its verdict and whether it was confirmed, and only a regression
      // keeps Modelpin's one-line explanation, copied from the run's public log.
      for (const r of check.results) {
        const keys = Object.keys(r).sort();
        expect(keys).toEqual(
          r.verdict === "regression"
            ? ["confirmed", "explanation", "scenario_id", "verdict"]
            : ["confirmed", "scenario_id", "verdict"],
        );
        if ("explanation" in r && typeof r.explanation === "string")
          expect(r.explanation).toMatch(
            /^(tool-call behavior changed:|refusal rate) .* \(reproduced on a second set of candidate runs, scored on its own\)$/,
          );
      }
    }
  });

  it("is a setting a live check can run, against the model the demo declares", () => {
    for (const r of [RECORDED_LIVE_CHECK, RECORDED_PASSING_CHECK]) {
      expect(isLiveVariant(r.variant)).toBe(true);
      expect(isLiveReplacement(r.replacement)).toBe(true);
      expect(r.check.to_model).toBe(r.replacement);
    }
    expect(LIVE_DEMO_MODEL).toBe("claude-sonnet-4-5-20250929");
  });

  it("links only to a run in the demo repository", () => {
    expect(
      recordedLiveView({
        ...RECORDED_LIVE_CHECK,
        runUrl: "https://example.com/actions/runs/1",
      }).runUrl,
    ).toBeNull();
  });
});
