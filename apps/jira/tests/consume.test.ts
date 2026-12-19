import { describe, expect, it } from "vitest";
import { consume, type ConsumePorts } from "../src/domain/consume";
import { emptyHealth, withNote, MAX_NOTES } from "../src/domain/health";
import { retryDelay, MAX_WAIT_MS, PAGE_WAIT_MS } from "../src/domain/retry";
import { demoCheck, FakeWorld } from "./fakes";

function setup(stored: unknown) {
  const world = new FakeWorld();
  const state = {
    processed: new Set<string>(),
    events: new Map<string, unknown>(),
    logs: [] as Record<string, unknown>[],
  };
  const event = stored as { event_id?: string } | undefined;
  if (event?.event_id) state.events.set(event.event_id, stored);
  const ports: ConsumePorts = {
    readEvent: async (id) => state.events.get(id),
    isProcessed: async (id) => state.processed.has(id),
    markProcessed: async (id) => {
      state.processed.add(id);
    },
    deleteEvent: async (id) => {
      state.events.delete(id);
    },
    apply: world.ports(),
    log: (entry) => state.logs.push(entry),
  };
  return { world, state, ports };
}

describe("consumer", () => {
  it("applies a stored event, marks it processed and deletes it", async () => {
    const event = demoCheck();
    const { world, state, ports } = setup(event);
    expect(await consume(ports, { eventId: event.event_id })).toBe("applied");
    expect(world.migrationIssues()).toHaveLength(1);
    expect(state.processed.has(event.event_id)).toBe(true);
    expect(state.events.has(event.event_id)).toBe(false);
  });

  it("skips an event already processed (a duplicate delivery)", async () => {
    const event = demoCheck();
    const { world, ports } = setup(event);
    await consume(ports, { eventId: event.event_id });
    expect(await consume(ports, { eventId: event.event_id })).toBe(
      "already-processed",
    );
    expect(world.migrationIssues()[0]!.comments).toHaveLength(1);
  });

  it("rejects a queue body without a UUID event id", async () => {
    const { ports } = setup(undefined);
    expect(await consume(ports, {})).toBe("bad-queue-body");
    expect(await consume(ports, { eventId: "../event:x" })).toBe(
      "bad-queue-body",
    );
    expect(await consume(ports, null)).toBe("bad-queue-body");
  });

  it("reports a missing event", async () => {
    const { ports } = setup(undefined);
    expect(
      await consume(ports, { eventId: "9b2f6c1e-4a7d-4e3b-8f10-2c3d4e5f6a7b" }),
    ).toBe("missing-event");
  });

  it("drops a stored event that no longer validates", async () => {
    const event = { ...demoCheck(), schema: "something-else" };
    const { state, ports } = setup(event);
    expect(await consume(ports, { eventId: event.event_id })).toBe(
      "invalid-event",
    );
    expect(state.events.size).toBe(0);
  });

  it("throws so the platform redelivers when applying fails", async () => {
    const event = demoCheck();
    const { world, state, ports } = setup(event);
    world.failOnce("createIssue");
    await expect(consume(ports, { eventId: event.event_id })).rejects.toThrow();
    expect(state.processed.size).toBe(0);
    expect(world.notes).toContainEqual({
      reason: "apply-failed",
      detail: undefined,
    });
    expect(await consume(ports, { eventId: event.event_id })).toBe("applied");
    expect(world.migrationIssues()).toHaveLength(1);
  });
});

describe("retry rule for Jira calls", () => {
  it("retries a read on 429 with Retry-After, and on 503", () => {
    expect(retryDelay("read", 429, "2", 1, 0)).toBe(2000);
    expect(retryDelay("read", 503, "1", 1, 0.5)).toBe(1500);
    expect(retryDelay("read", 429, null, 1, 0)).toBeNull();
    expect(retryDelay("read", 500, "1", 1, 0)).toBeNull();
  });

  // Production, 19 Nov 2026: Jira answered 503 to 6 of 44 reads of my permissions in an hour on one site, and each
  // failed the Retiring models tab ("Couldn't load models") for about 8 minutes. A read is safe to send again.
  it("retries a read's 503 without Retry-After once, half a second to a second later", () => {
    expect(retryDelay("read", 503, null, 1, 0)).toBe(500);
    expect(retryDelay("read", 503, null, 1, 0.5)).toBe(750);
    expect(retryDelay("read", 503, null, 2, 0)).toBeNull();
    expect(retryDelay("read", 503, null, 1, 0, MAX_WAIT_MS - 400)).toBeNull();
  });

  // A page's read waits less in all than a queued event's: on a slow Jira (development, the same evening: answers
  // took up to 3.8 s) the tab's reads in a row must stay inside the resolver's 25 seconds.
  it("keeps a page's waiting inside its own smaller budget", () => {
    expect(retryDelay("read", 429, "1", 1, 0, 0, PAGE_WAIT_MS)).toBe(1000);
    expect(retryDelay("read", 429, "3", 1, 0, 0, PAGE_WAIT_MS)).toBeNull();
    expect(retryDelay("read", 503, null, 1, 0.9, 0, PAGE_WAIT_MS)).toBe(950);
    expect(retryDelay("read", 503, "2", 1, 0.9, 0, PAGE_WAIT_MS)).toBe(
      PAGE_WAIT_MS,
    );
  });

  it("retries a create only on 429", () => {
    expect(retryDelay("create", 429, "1", 1, 0)).toBe(1000);
    expect(retryDelay("create", 503, "1", 1, 0)).toBeNull();
    expect(retryDelay("create", 503, null, 1, 0)).toBeNull();
  });

  // Audit 16 Nov 2026 (D1-3): a wait of up to 30 s, three times, ran past the 25 s a resolver has (Load sample).
  it("stops after 4 attempts, and never waits past the call's budget", () => {
    expect(retryDelay("read", 429, "1", 4, 0)).toBeNull();
    expect(retryDelay("read", 429, "soon", 1, 0)).toBe(1000);
    // Jira asking for longer than the budget fails at once: the queue retries a result later, a page says so.
    expect(retryDelay("read", 429, "3600", 1, 0)).toBeNull();
    expect(retryDelay("read", 429, String(MAX_WAIT_MS / 1000), 1, 0)).toBe(
      MAX_WAIT_MS,
    );
    expect(retryDelay("read", 429, "2", 2, 0, MAX_WAIT_MS - 1000)).toBeNull();
    expect(retryDelay("read", 429, "1", 2, 0, MAX_WAIT_MS - 1000)).toBe(1000);
  });
});

describe("health notes", () => {
  it("keep the newest of each reason, at most 10", () => {
    let health = emptyHealth();
    health = withNote(health, "no-default-space", 1);
    health = withNote(health, "no-default-space", 2);
    expect(health.notes).toEqual([{ reason: "no-default-space", at: 2 }]);
    for (let i = 0; i < 15; i += 1)
      health = withNote(health, "fields-left-out", i, `f${i}`);
    expect(health.notes).toHaveLength(MAX_NOTES);
    expect(health.notes[0]).toEqual({
      reason: "fields-left-out",
      detail: "f14",
      at: 14,
    });
  });
});
