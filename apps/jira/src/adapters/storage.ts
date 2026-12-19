// App storage through @forge/kvs (BUILD_BRIEF 7.5). The only place App B touches KVS for the ingest path.

import { ForgeKvsAPIError, kvs, WhereConditions } from "@forge/kvs";
import type { ModelpinEvent } from "@modelpin/contract";
import type { Health } from "../domain/health";
import { keys } from "../domain/keys";

export const NONCE_TTL = { unit: "MINUTES", value: 15 } as const;

export interface AppConfig {
  defaultProjectKey?: string;
  defaultIssueTypeId?: string;
}

export async function readSecret(): Promise<string | null> {
  const value = await kvs.getSecret<string>(keys.ingestSecret);
  return typeof value === "string" && value.length > 0 ? value : null;
}

export async function readConfig(): Promise<AppConfig> {
  const value = await kvs.get<AppConfig>(keys.config);
  return value && typeof value === "object" ? value : {};
}

/** One key read under the `repo-map:` prefix: true as soon as any repository is mapped. */
export async function anyRepoMapped(): Promise<boolean> {
  const page = await kvs
    .query()
    .where("key", WhereConditions.beginsWith(keys.repoMapPrefix))
    .limit(1)
    .getMany();
  return page.results.length > 0;
}

export async function isRepoMapped(repoKey: string): Promise<boolean> {
  return (await kvs.get(keys.repoMap(repoKey))) !== undefined;
}

/** S1 (DECISIONS, 8 Nov 2026): a second write with FAIL_IF_EXISTS throws ForgeKvsAPIError, code KEY_CONFLICT. */
export function isKeyConflict(error: unknown): boolean {
  return error instanceof ForgeKvsAPIError && error.code === "KEY_CONFLICT";
}

const ADD_CLAIM_TTL = { unit: "MINUTES", value: 1 } as const;

/** Holds a migration while a Jira admin adds its model (domain/added.ts); false when another add holds it. */
export async function claimAdd(migrationId: string): Promise<boolean> {
  try {
    await kvs.set(keys.addClaim(migrationId), 1, {
      ttl: ADD_CLAIM_TTL,
      keyPolicy: "FAIL_IF_EXISTS",
    });
    return true;
  } catch (error) {
    if (isKeyConflict(error)) return false;
    throw error;
  }
}

export async function releaseAdd(migrationId: string): Promise<void> {
  await kvs.delete(keys.addClaim(migrationId));
}

export async function claimNonce(
  eventId: string,
): Promise<"claimed" | "exists"> {
  try {
    await kvs.set(keys.nonce(eventId), 1, {
      ttl: NONCE_TTL,
      keyPolicy: "FAIL_IF_EXISTS",
    });
    return "claimed";
  } catch (error) {
    if (isKeyConflict(error)) return "exists";
    throw error;
  }
}

export async function releaseNonce(eventId: string): Promise<void> {
  await kvs.delete(keys.nonce(eventId));
}

/** The event waits here for the consumer, which deletes it. The queue gives up after 24 hours, so a 3-day TTL
 *  removes an event (it can hold model outputs) that was never consumed (red team, 11 Nov 2026; TTL options
 *  checked in the KVS reference with the forge MCP the same night). */
export async function storeEvent(event: ModelpinEvent): Promise<void> {
  await kvs.set(keys.event(event.event_id), event, {
    ttl: { unit: "DAYS", value: 3 },
  });
}

export async function readEvent(eventId: string): Promise<unknown> {
  return kvs.get(keys.event(eventId));
}

export async function readHealth(): Promise<unknown> {
  return kvs.get(keys.health);
}

export async function writeHealth(health: Health): Promise<void> {
  await kvs.set(keys.health, health);
}
