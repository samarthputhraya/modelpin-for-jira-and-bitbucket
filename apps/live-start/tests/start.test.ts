import { createCipheriv, createHmac, randomBytes } from "crypto";
import { describe, expect, it } from "vitest";
import {
  MAX_SCAN_KB,
  MIN_LEFT_MS,
  openTicket,
  RUNS_PAGE,
  RUNS_PER_DAY,
  RUNS_PER_SITE_PER_DAY,
  runsOpen,
  runsPerDay,
  runsPerSitePerDay,
  SCAN_RUNS_PAGE,
  SCANS_PER_SITE_PER_DAY,
  siteOf,
  start,
  type StartPorts,
} from "../src/start";

// The vector Modelpin for Jira's tests seal (apps/jira/tests/live.test.ts) and the demo repository's pipeline opens.
const SECRET = "test-secret-not-used-anywhere";
const TICKET = {
  u: "https://0f0e0d0c-0000-4000-8000-000000000000.webtrigger.atlassian.app/public/abcDEF123",
  r: "a".repeat(32),
  b: "main",
  m: "claude-sonnet-5-5",
  x: 1794213000,
};
const SEALED =
  "v1.BwcHBwcHBwcHBwcHk31SB7YjKhO4mly8PmlnI6lxdSVFQ-PDEhNbbr-FRkeVXmyfhA5JpYvevdaM-PeVg4aWgaid1nDKWpITNl8EsEZCuVuw2oe3lVyz2kgXc6Wk9NWQPNrwGn6aghCtKoeRA4wzhGbAEpqgTB1ggc7fy0jLPduCGkIQToLDQUhaYHuCRFhdZ2petU5274maza8fBBw6DU5wk3jk_Kuplppvp5ujBXV4wlz1fEXTuXRKdtmXwUNeasfuZ-yIy4179ZPDinmwkwcs6w";
const BEFORE_MS = (TICKET.x - 600) * 1000;
const RUN = "https://github.com/samarthputhraya/support-bot/actions/runs/12345";

/** Seals a ticket as Modelpin for Jira does (apps/jira/src/domain/live.ts), for a second request in one test. */
function seal(ticket: Record<string, unknown>): string {
  const key = createHmac("sha256", Buffer.from(SECRET, "utf8"))
    .update("modelpin-live-seal-v1", "utf8")
    .digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from("modelpin-live-v1", "utf8"));
  const body = Buffer.concat([
    cipher.update(JSON.stringify(ticket), "utf8"),
    cipher.final(),
  ]);
  return `v1.${Buffer.concat([iv, body, cipher.getAuthTag()]).toString("base64url")}`;
}

function ports(overrides: Partial<StartPorts> = {}) {
  const claimed = new Set<string>();
  const slots = new Set<string>();
  const siteSlots = new Set<string>();
  const dispatched: Record<string, unknown>[] = [];
  const logs: Record<string, unknown>[] = [];
  const p: StartPorts = {
    demoSecret: () => SECRET,
    githubToken: () => "token-for-tests",
    claim: async (id) => {
      if (claimed.has(id)) return false;
      claimed.add(id);
      return true;
    },
    release: async (id) => {
      claimed.delete(id);
    },
    claimSlot: async (day, n) => {
      const key = `${day}:${n}`;
      if (slots.has(key)) return false;
      slots.add(key);
      return true;
    },
    releaseSlot: async (day, n) => {
      slots.delete(`${day}:${n}`);
    },
    claimSiteSlot: async (day, site, n) => {
      const key = `${day}:${site}:${n}`;
      if (siteSlots.has(key)) return false;
      siteSlots.add(key);
      return true;
    },
    releaseSiteSlot: async (day, site, n) => {
      siteSlots.delete(`${day}:${site}:${n}`);
    },
    dispatch: async (_token, workflow, body) => {
      dispatched.push({ ...body, workflow });
      return { status: 200, json: { workflow_run_id: 12345, html_url: RUN } };
    },
    repository: async () => ({
      status: 200,
      json: { private: false, size: 1200 },
    }),
    nowMs: () => BEFORE_MS,
    log: (entry) => logs.push(entry),
    ...overrides,
  };
  return { p, claimed, slots, siteSlots, dispatched, logs };
}

const get = (t: string | undefined = SEALED) => ({
  method: "GET",
  queryParameters: t === undefined ? {} : { t: [t] },
});

describe("start page", () => {
  it("opens the same vector Modelpin for Jira seals", () => {
    expect(openTicket(SECRET, SEALED)).toEqual(TICKET);
    expect(openTicket("another-secret", SEALED)).toBeNull();
  });

  it("starts the workflow on the ticket's branch, once, and sends the browser to the run", async () => {
    const { p, dispatched, slots } = ports();
    const response = await start(p, get());
    expect(response.statusCode).toBe(303);
    expect(response.headers.Location).toEqual([RUN]);
    expect(response.headers["Referrer-Policy"]).toEqual(["no-referrer"]);
    expect(dispatched).toEqual([
      {
        ref: "main",
        inputs: { ticket: SEALED },
        return_run_details: true,
        workflow: "modelpin-live.yml",
      },
    ]);
    expect([...slots]).toEqual([
      `${new Date(BEFORE_MS).toISOString().slice(0, 10)}:0`,
    ]);
    const again = await start(p, get());
    expect(again.statusCode).toBe(303);
    expect(again.headers.Location).toEqual([RUNS_PAGE]);
    expect(again.body).toContain("already used");
    expect(dispatched).toHaveLength(1);
  });

  it("starts a check of the third prompt on its own branch, and nothing on an unknown one", async () => {
    const steps = seal({ ...TICKET, b: "explicit-rules" });
    expect(openTicket(SECRET, steps)).toMatchObject({ b: "explicit-rules" });
    const { p, dispatched } = ports();
    expect((await start(p, get(steps))).statusCode).toBe(303);
    expect(dispatched.map((d) => d.ref)).toEqual(["explicit-rules"]);
    expect(
      openTicket(SECRET, seal({ ...TICKET, b: "explicit_rules" })),
    ).toBeNull();
  });

  it("goes to the runs list when GitHub doesn't name the run, or names one elsewhere", async () => {
    const quiet = ports({
      dispatch: async () => ({ status: 204, json: null }),
    });
    expect((await start(quiet.p, get())).headers.Location).toEqual([RUNS_PAGE]);
    const odd = ports({
      dispatch: async () => ({
        status: 200,
        json: { html_url: "https://evil.example/run" },
      }),
    });
    expect((await start(odd.p, get())).headers.Location).toEqual([RUNS_PAGE]);
  });

  it("refuses what isn't a live ticket, an expired one, and anything but GET", async () => {
    expect(
      (await start(ports().p, { method: "GET", queryParameters: {} }))
        .statusCode,
    ).toBe(400);
    expect((await start(ports().p, get("v1.abc"))).statusCode).toBe(400);
    // Only the exact form: stray characters, which Node's decoder would skip, refuse the ticket (21 Nov, B10).
    expect((await start(ports().p, get(`${SEALED}!`))).statusCode).toBe(400);
    expect(
      (await start(ports().p, get(`v1.${"=".repeat(4)}${SEALED.slice(3)}`)))
        .statusCode,
    ).toBe(400);
    expect(
      (await start(ports({ demoSecret: () => "other" }).p, get())).statusCode,
    ).toBe(400);
    expect(
      (await start(ports({ nowMs: () => TICKET.x * 1000 }).p, get()))
        .statusCode,
    ).toBe(410);
    expect(
      (
        await start(ports().p, {
          method: "POST",
          queryParameters: { t: [SEALED] },
        })
      ).statusCode,
    ).toBe(405);
    expect(
      (await start(ports({ githubToken: () => null }).p, get())).statusCode,
    ).toBe(503);
  });

  it("stops at the day's limit, and lets a ticket try again when GitHub fails", async () => {
    const full = ports();
    const today = new Date(BEFORE_MS).toISOString().slice(0, 10);
    for (let n = 0; n < RUNS_PER_DAY; n += 1) full.slots.add(`${today}:${n}`);
    expect((await start(full.p, get())).statusCode).toBe(429);
    expect(full.claimed.size).toBe(0);
    expect(full.siteSlots.size).toBe(0);
    let calls = 0;
    const flaky = ports({
      dispatch: async () => {
        calls += 1;
        return calls === 1
          ? { status: 500, json: null }
          : { status: 204, json: null };
      },
    });
    expect((await start(flaky.p, get())).statusCode).toBe(502);
    expect((await start(flaky.p, get())).statusCode).toBe(303);
  });

  // Audit 16 Nov 2026 (D5-2, G-5): a revoked token, a disabled workflow or a missing branch said "Reload this page in a
  // minute", which can't help; a 401 happened on production on 15 Nov. Only a passing failure says to reload.
  it("sends the admin back to cancel when GitHub refuses for good, and to reload only when it may pass", async () => {
    for (const status of [401, 404, 422]) {
      const { p } = ports({ dispatch: async () => ({ status, json: null }) });
      const answer = await start(p, get());
      expect(answer.statusCode).toBe(502);
      expect(answer.body).toContain(`HTTP ${status}`);
      expect(answer.body).toContain(
        "Back in Modelpin for Jira, cancel this live check to see a recorded one.",
      );
      expect(answer.body).not.toContain("Reload");
    }
    for (const status of [403, 429, 500, 503]) {
      const { p } = ports({ dispatch: async () => ({ status, json: null }) });
      const answer = await start(p, get());
      expect(answer.body).toContain("Reload this page in a minute");
      expect(answer.body).toContain(
        "or cancel this live check in Modelpin for Jira to see a recorded one",
      );
    }
  });

  it("never starts more than the day's cap, even when two starts race for the last slot", async () => {
    const second = seal({ ...TICKET, r: "b".repeat(32) });
    const { p, slots, dispatched } = ports();
    const day = new Date(BEFORE_MS).toISOString().slice(0, 10);
    for (let n = 0; n < RUNS_PER_DAY - 1; n += 1) slots.add(`${day}:${n}`);
    const answers = await Promise.all([start(p, get()), start(p, get(second))]);
    expect(answers.map((a) => a.statusCode).sort()).toEqual([303, 429]);
    expect(dispatched).toHaveLength(1);
  });

  // H-1 (QUALITY_REVIEW_4; SAM, 19 Nov 2026: "the January cap of about 6 live checks a day"), from 1 Dec since the audit
  // of 21 Nov (B2): to 15 Feb 2027 the demo pipeline runs 6 live checks a day across all sites and 3 a site, so no
  // month's credit runs out and one site can't use a day's checks by itself.
  it("from 1 Dec to 15 Feb, caps the day at 6 live checks across all sites and each site at 3", async () => {
    expect(runsPerDay("2026-11-30")).toBe(RUNS_PER_DAY);
    expect(runsPerDay("2026-12-01")).toBe(6);
    expect(runsPerDay("2027-01-01")).toBe(6);
    expect(runsPerDay("2027-02-15")).toBe(6);
    expect(runsPerDay("2027-02-16")).toBe(RUNS_PER_DAY);
    expect(runsPerSitePerDay("2026-11-30")).toBe(RUNS_PER_SITE_PER_DAY);
    expect(runsPerSitePerDay("2026-12-01")).toBe(3);
    expect(runsPerSitePerDay("2027-01-01")).toBe(3);
    expect(runsPerSitePerDay("2027-02-15")).toBe(3);
    expect(runsPerSitePerDay("2027-02-16")).toBe(RUNS_PER_SITE_PER_DAY);
    const jan = Date.parse("2027-01-12T10:00:00Z");
    const ticket = (i: number) =>
      seal({
        ...TICKET,
        r: i.toString(16).padStart(32, "0"),
        x: jan / 1000 + 1200,
      });
    const { p, dispatched } = ports({ nowMs: () => jan });
    const answers = await Promise.all(
      [0, 1, 2, 3, 4].map((i) => start(p, get(ticket(i)))),
    );
    expect(answers.filter((a) => a.statusCode === 303)).toHaveLength(3);
    expect(dispatched).toHaveLength(3);
    expect(answers.find((a) => a.statusCode === 429)?.body).toContain(
      "This Jira site has started its 3 live checks for today (UTC)",
    );
    // At 10:00 UTC 4 of the day's 6 are open: with all 4 taken nothing starts, and the page says when more open.
    const day = "2027-01-12";
    const full = ports({ nowMs: () => jan });
    for (let n = 0; n < 4; n += 1) full.slots.add(`${day}:${n}`);
    const refused = await start(full.p, get(ticket(9)));
    expect(refused.statusCode).toBe(429);
    expect(refused.body).toContain("until 16:00 UTC");
    // A slot given back earlier in the day is found again, whatever was taken after it (audit 21 Nov, B11).
    const gap = ports({ nowMs: () => jan });
    for (const n of [0, 2, 3]) gap.slots.add(`${day}:${n}`);
    expect((await start(gap.p, get(ticket(9)))).statusCode).toBe(303);
    expect(gap.slots.has(`${day}:1`)).toBe(true);
  });

  // Audit 21 Nov 2026, B1: two free sites could take all 6 of a January day in minutes. The day's checks open 2 at a
  // time, every 8 hours of the UTC day, and one not used stays open for later.
  it("opens the capped day's live checks 2 at a time, every 8 hours (UTC), keeping unused ones", async () => {
    expect(runsOpen(Date.parse("2026-11-30T23:00:00Z"))).toEqual({
      open: RUNS_PER_DAY,
      nextHour: null,
    });
    expect(runsOpen(Date.parse("2027-01-12T00:00:00Z"))).toEqual({
      open: 2,
      nextHour: 8,
    });
    expect(runsOpen(Date.parse("2027-01-12T07:59:59Z"))).toEqual({
      open: 2,
      nextHour: 8,
    });
    expect(runsOpen(Date.parse("2027-01-12T08:00:00Z"))).toEqual({
      open: 4,
      nextHour: 16,
    });
    expect(runsOpen(Date.parse("2027-01-12T23:59:59Z"))).toEqual({
      open: 6,
      nextHour: null,
    });
    const early = Date.parse("2027-01-12T01:00:00Z");
    const site = (i: number) =>
      seal({
        ...TICKET,
        u: `https://${String(i).padStart(8, "0")}-0000-4000-8000-000000000000.webtrigger.atlassian.app/public/x${i}`,
        r: i.toString(16).padStart(32, "0"),
        x: early / 1000 + 1200,
      });
    const { p, dispatched, slots } = ports({ nowMs: () => early });
    const answers = await Promise.all(
      [1, 2, 3].map((i) => start(p, get(site(i)))),
    );
    expect(answers.filter((a) => a.statusCode === 303)).toHaveLength(2);
    const refused = answers.find((a) => a.statusCode === 429);
    expect(refused?.body).toContain(
      "The demo pipeline has run the live checks it offers until 08:00 UTC",
    );
    expect(dispatched).toHaveLength(2);
    // At 17:00 the rest are open, the 2 taken at 01:00 still count, and the day stops at 6.
    const late = Date.parse("2027-01-12T17:00:00Z");
    const later = (i: number) =>
      seal({
        ...TICKET,
        u: `https://${String(i).padStart(8, "0")}-0000-4000-8000-000000000000.webtrigger.atlassian.app/public/x${i}`,
        r: (100 + i).toString(16).padStart(32, "0"),
        x: late / 1000 + 1200,
      });
    const second = ports({ nowMs: () => late });
    for (const key of slots) second.slots.add(key);
    const more = await Promise.all(
      [4, 5, 6, 7, 8].map((i) => start(second.p, get(later(i)))),
    );
    expect(more.filter((a) => a.statusCode === 303)).toHaveLength(4);
    expect(more.find((a) => a.statusCode === 429)?.body).toContain(
      "all of today's live checks",
    );
  });

  it("gives the slots back when GitHub doesn't start the run", async () => {
    const { p, slots, siteSlots, claimed } = ports({
      dispatch: async () => ({ status: 500, json: null }),
    });
    expect((await start(p, get())).statusCode).toBe(502);
    expect(slots.size).toBe(0);
    expect(siteSlots.size).toBe(0);
    expect(claimed.size).toBe(0);
  });

  it("caps each site at its own runs a day, even when its starts race, and leaves other sites alone", async () => {
    const tickets = Array.from({ length: RUNS_PER_SITE_PER_DAY + 2 }, (_, i) =>
      seal({ ...TICKET, r: i.toString(16).padStart(32, "0") }),
    );
    const { p, dispatched, siteSlots, logs } = ports();
    const answers = await Promise.all(tickets.map((t) => start(p, get(t))));
    expect(answers.filter((a) => a.statusCode === 303)).toHaveLength(
      RUNS_PER_SITE_PER_DAY,
    );
    const refused = answers.filter((a) => a.statusCode === 429);
    expect(refused).toHaveLength(2);
    expect(refused[0]?.body).toContain("This Jira site has started its 5");
    expect(dispatched).toHaveLength(RUNS_PER_SITE_PER_DAY);
    expect(siteSlots.size).toBe(RUNS_PER_SITE_PER_DAY);
    expect(logs.filter((l) => l.outcome === "site-limit")).toHaveLength(2);
    // The site is kept as a hash, never as its address.
    expect([...siteSlots].join()).not.toContain("webtrigger");
    expect(siteOf(TICKET)).toMatch(/^[0-9a-f]{32}$/);
    const other = seal({
      ...TICKET,
      u: "https://11111111-0000-4000-8000-000000000000.webtrigger.atlassian.app/public/xyz789",
      r: "c".repeat(32),
    });
    expect((await start(p, get(other))).statusCode).toBe(303);
  });

  it("refuses a ticket with under 5 minutes left, as the pipeline would", async () => {
    const late = ports({ nowMs: () => TICKET.x * 1000 - MIN_LEFT_MS + 1000 });
    const answer = await start(late.p, get());
    expect(answer.statusCode).toBe(410);
    expect(answer.body).toContain("under 5 minutes left");
    expect(late.dispatched).toHaveLength(0);
    expect(late.claimed.size).toBe(0);
    const inTime = ports({ nowMs: () => TICKET.x * 1000 - MIN_LEFT_MS });
    expect((await start(inTime.p, get())).statusCode).toBe(303);
  });

  it("keeps the ticket and its slots when GitHub doesn't answer, so a reload can't start a second run", async () => {
    let calls = 0;
    const { p, claimed, slots, siteSlots, logs } = ports({
      dispatch: async () => {
        calls += 1;
        throw new Error("timeout");
      },
    });
    const first = await start(p, get());
    expect(first.statusCode).toBe(303);
    expect(first.headers.Location).toEqual([RUNS_PAGE]);
    expect(first.body).toContain("may or may not have started");
    expect([claimed.size, slots.size, siteSlots.size]).toEqual([1, 1, 1]);
    expect(logs.at(-1)).toEqual({ op: "start", outcome: "dispatch-unknown" });
    const reload = await start(p, get());
    expect(reload.body).toContain("already used");
    expect(calls).toBe(1);
  });

  it("releases the ticket when its storage fails", async () => {
    const broken = ports({
      claimSlot: async () => {
        throw new Error("kvs");
      },
    });
    expect((await start(broken.p, get())).statusCode).toBe(503);
    expect(broken.claimed.size).toBe(0);
    expect(broken.dispatched).toHaveLength(0);
    // Audit 16 Nov 2026 (D5-3): a storage error on the ticket's own claim escaped as an unhandled rejection, so the
    // visitor got no sentence at all.
    const unclaimable = ports({
      claim: async () => {
        throw new Error("kvs");
      },
    });
    const answer = await start(unclaimable.p, get());
    expect(answer.statusCode).toBe(503);
    expect(answer.body).toContain("couldn't reach its storage");
    expect(unclaimable.dispatched).toHaveLength(0);
  });

  it("never logs the ticket, the token or the address", async () => {
    const { p, logs } = ports();
    await start(p, get());
    const text = JSON.stringify(logs);
    expect(text).not.toContain(SEALED.slice(3, 20));
    expect(text).not.toContain("token-for-tests");
    expect(text).not.toContain("webtrigger");
  });
});

describe("start page: repository scans", () => {
  const SCAN = {
    u: TICKET.u,
    r: "c".repeat(32),
    k: "scan",
    g: "acme-labs/help-desk",
    x: TICKET.x,
  };

  it("opens a scan's ticket, and never one that mixes a scan and a check", () => {
    expect(openTicket(SECRET, seal(SCAN))).toEqual(SCAN);
    expect(openTicket(SECRET, seal({ ...SCAN, b: "main" }))).toBeNull();
    expect(
      openTicket(SECRET, seal({ ...SCAN, m: "claude-sonnet-5-5" })),
    ).toBeNull();
    expect(openTicket(SECRET, seal({ ...SCAN, g: "acme/../x" }))).toBeNull();
    expect(openTicket(SECRET, seal({ ...SCAN, g: "acme/.." }))).toBeNull();
    expect(openTicket(SECRET, seal({ ...SCAN, g: "acme labs/x" }))).toBeNull();
    expect(openTicket(SECRET, seal({ ...TICKET, g: SCAN.g }))).toBeNull();
    expect(openTicket(SECRET, seal({ ...TICKET, k: "check" }))).toBeNull();
  });

  it("asks GitHub about the repository, then starts the scan workflow on main and sends the browser to the run", async () => {
    const asked: string[] = [];
    const { p, dispatched, slots } = ports({
      repository: async (_token, name) => {
        asked.push(name);
        return { status: 200, json: { private: false, size: 900 } };
      },
    });
    const sealed = seal(SCAN);
    const response = await start(p, get(sealed));
    expect(asked).toEqual(["acme-labs/help-desk"]);
    expect(response.statusCode).toBe(303);
    expect(response.headers.Location).toEqual([RUN]);
    expect(response.body).toContain("The scan has started.");
    expect(dispatched).toEqual([
      {
        ref: "main",
        inputs: { ticket: sealed },
        return_run_details: true,
        workflow: "modelpin-scan.yml",
      },
    ]);
    // Scans have their own slots, apart from the live checks'.
    expect([...slots]).toEqual([
      `scan:${new Date(BEFORE_MS).toISOString().slice(0, 10)}:0`,
    ]);
  });

  it("refuses a repository GitHub doesn't have, a private or disabled one and a large one, before spending anything", async () => {
    for (const [answer, status] of [
      [{ status: 404, json: null }, 404],
      [{ status: 200, json: { private: true, size: 10 } }, 403],
      [
        { status: 200, json: { private: false, disabled: true, size: 10 } },
        403,
      ],
      [{ status: 200, json: { private: false, size: MAX_SCAN_KB + 1 } }, 413],
    ] as const) {
      const { p, dispatched, claimed, siteSlots } = ports({
        repository: async () => answer,
      });
      const response = await start(p, get(seal(SCAN)));
      expect(response.statusCode).toBe(status);
      expect(response.body).toContain("nothing started");
      expect(dispatched).toEqual([]);
      // The link is used up, so opening it again never asks GitHub again; no slot was taken.
      expect(claimed.size).toBe(1);
      expect(siteSlots.size).toBe(0);
    }
  });

  it("asks GitHub once per link, however often the link is opened", async () => {
    let asked = 0;
    const { p } = ports({
      repository: async () => {
        asked += 1;
        return { status: 404, json: null };
      },
    });
    const sealed = seal(SCAN);
    for (let n = 0; n < 50; n += 1) await start(p, get(sealed));
    expect(asked).toBe(1);
  });

  it("goes ahead when GitHub's answer about the repository isn't clear, and lets the pipeline's clone decide", async () => {
    for (const repository of [
      async () => ({ status: 403, json: null }),
      async () => {
        throw new Error("timeout");
      },
    ]) {
      const { p, dispatched, logs } = ports({ repository });
      expect((await start(p, get(seal(SCAN)))).statusCode).toBe(303);
      expect(dispatched).toHaveLength(1);
      expect(logs[0]).toMatchObject({
        op: "start",
        outcome: "repo-check-skipped",
      });
    }
  });

  it("caps a site's scans apart from its live checks", async () => {
    const { p } = ports();
    for (let n = 0; n < SCANS_PER_SITE_PER_DAY; n += 1)
      expect(
        (
          await start(
            p,
            get(seal({ ...SCAN, r: n.toString(16).padStart(32, "0") })),
          )
        ).statusCode,
      ).toBe(303);
    const over = await start(p, get(seal({ ...SCAN, r: "f".repeat(32) })));
    expect(over.statusCode).toBe(429);
    expect(over.body).toContain(`${SCANS_PER_SITE_PER_DAY} repository scans`);
    // The site's live checks are untouched.
    expect((await start(p, get())).statusCode).toBe(303);
  });

  it("sends a used scan ticket to the scans' runs, and never logs the repository's name", async () => {
    const { p, logs } = ports();
    await start(p, get(seal(SCAN)));
    const again = await start(p, get(seal(SCAN)));
    expect(again.headers.Location).toEqual([SCAN_RUNS_PAGE]);
    const missing = ports({
      repository: async () => ({ status: 404, json: null }),
    });
    await start(missing.p, get(seal(SCAN)));
    const logged = JSON.stringify([...logs, ...missing.logs]);
    expect(logged).not.toContain("acme-labs");
    expect(logged).not.toContain("help-desk");
  });
});
