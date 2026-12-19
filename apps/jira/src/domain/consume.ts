// The queue consumer's logic (BUILD_BRIEF 7.2): load the stored event, skip it if already processed, apply it,
// mark it processed, delete it. An error is thrown, not swallowed, so the platform redelivers the event; every
// step of `applyEvent` is idempotent for exactly that reason.

import { validateEvent, type ModelpinEvent } from "@modelpin/contract";
import { applyEvent, RetryLater, type ApplyPorts } from "./apply";

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export interface ConsumePorts {
  readEvent(eventId: string): Promise<unknown>;
  isProcessed(eventId: string): Promise<boolean>;
  markProcessed(eventId: string): Promise<void>;
  deleteEvent(eventId: string): Promise<void>;
  apply: ApplyPorts;
  log(entry: Record<string, unknown>): void;
}

export type ConsumeOutcome =
  | "bad-queue-body"
  | "already-processed"
  | "missing-event"
  | "invalid-event"
  | "applied";

export async function consume(
  ports: ConsumePorts,
  body: unknown,
): Promise<ConsumeOutcome> {
  const eventId = (body as { eventId?: unknown } | null)?.eventId;
  if (typeof eventId !== "string" || !UUID.test(eventId)) {
    ports.log({ op: "consume", outcome: "bad-queue-body" });
    return "bad-queue-body";
  }
  if (await ports.isProcessed(eventId)) {
    // A relay retry that arrived after the first copy was applied stored the event again: drop that copy too.
    await ports.deleteEvent(eventId);
    ports.log({ op: "consume", eventId, outcome: "already-processed" });
    return "already-processed";
  }
  const stored = await ports.readEvent(eventId);
  if (stored === undefined) {
    ports.log({ op: "consume", eventId, outcome: "missing-event" });
    return "missing-event";
  }
  const valid = validateEvent(stored);
  if (!valid.ok) {
    // Stored only after validation, so this means the stored copy changed: drop it rather than retry forever.
    ports.log({ op: "consume", eventId, outcome: "invalid-event" });
    await ports.deleteEvent(eventId);
    return "invalid-event";
  }
  const event: ModelpinEvent = valid.event;
  try {
    await applyEvent(ports.apply, event);
  } catch (error) {
    // Health says so before the platform redelivers; without this the page shows the result as accepted only.
    // A planned wait for Jira's search isn't a failure, so it isn't reported as one.
    if (!(error instanceof RetryLater)) await ports.apply.note("apply-failed");
    throw error;
  }
  await ports.markProcessed(eventId);
  await ports.deleteEvent(eventId);
  return "applied";
}
