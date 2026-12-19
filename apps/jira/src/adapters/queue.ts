// The ingest queue (BUILD_BRIEF 7.2): only the event id is pushed; the event itself waits in KVS, because async
// events carry at most 100 KB each for consumers with a timeout over 55 seconds.

import { Queue } from "@forge/events";

export const QUEUE_KEY = "modelpin-events";

export interface QueueBody {
  [key: string]: unknown;
  eventId: string;
}

const queue = new Queue<QueueBody>({ key: QUEUE_KEY });

/**
 * One event at a time per installation: two events for the same repository must not both find no `creating:`
 * marker and create two work items (async events: without `concurrency`, processing is unbounded).
 */
export const CONCURRENCY = { key: "modelpin-apply", limit: 1 } as const;

export async function enqueue(eventId: string): Promise<void> {
  await queue.push({ body: { eventId }, concurrency: { ...CONCURRENCY } });
}
