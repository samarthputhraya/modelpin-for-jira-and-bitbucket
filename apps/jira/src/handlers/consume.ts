// Entry point of the `modelpin-consumer` consumer (function `consume`, up to 900 s; BUILD_BRIEF 7.2).
// Thin: it wires Forge storage and Jira into domain/consume.ts and domain/apply.ts.

import {
  InvocationError,
  InvocationErrorCode,
  type AsyncEvent,
} from "@forge/events";
import { kvs } from "@forge/kvs";
import * as entities from "../adapters/entities";
import * as jira from "../adapters/jira";
import { appOwnerId } from "../adapters/panel";
import type { QueueBody } from "../adapters/queue";
import {
  readConfig,
  readEvent,
  readHealth,
  writeHealth,
} from "../adapters/storage";
import { RetryLater, type Target } from "../domain/apply";
import { consume } from "../domain/consume";
import { asHealth, withNote } from "../domain/health";
import { keys } from "../domain/keys";
import { isLiveRepo, isLiveRequest } from "../domain/live";

/** Processed markers expire after a week: redelivery happens within the queue's retention window. */
const PROCESSED_TTL = { unit: "DAYS", value: 7 } as const;

interface RepoMapping {
  projectKey?: string;
  issueTypeId?: string;
}

async function target(repoKey: string): Promise<Target | null> {
  // A live demo's work item goes where the admin who started it chose (domain/live.ts).
  if (isLiveRepo(repoKey)) {
    const request = await kvs.get(keys.liveRequest);
    return isLiveRequest(request) ? request.target : null;
  }
  const config = await readConfig();
  const mapping = await kvs.get<RepoMapping>(keys.repoMap(repoKey));
  const projectKey = mapping?.projectKey ?? config.defaultProjectKey;
  const issueTypeId = mapping?.issueTypeId ?? config.defaultIssueTypeId;
  return projectKey && issueTypeId ? { projectKey, issueTypeId } : null;
}

const log = (entry: Record<string, unknown>) =>
  console.log(JSON.stringify(entry));

/** A planned wait (Jira's search catching up) asks the platform to redeliver after a set delay, instead of
 *  throwing; any other error still throws and is retried with backoff for up to 24 hours. */
const SEARCH_SETTLE_RETRY_SECONDS = 120;

export async function handler(
  event: AsyncEvent<QueueBody>,
): Promise<void | InvocationError> {
  try {
    await consume(
      {
        readEvent,
        isProcessed: async (id) =>
          (await kvs.get(keys.processed(id))) !== undefined,
        markProcessed: async (id) =>
          kvs.set(keys.processed(id), 1, { ttl: PROCESSED_TTL }),
        deleteEvent: async (id) => kvs.delete(keys.event(id)),
        log,
        apply: {
          ...entities,
          target,
          scanTarget: async (eventId) => {
            const value = await kvs.get<Partial<Target>>(
              keys.scanEvent(eventId),
            );
            return typeof value?.projectKey === "string" &&
              typeof value.issueTypeId === "string"
              ? { projectKey: value.projectKey, issueTypeId: value.issueTypeId }
              : null;
          },
          note: async (reason, detail) => {
            try {
              await writeHealth(
                withNote(
                  asHealth(await readHealth()),
                  reason,
                  Date.now(),
                  detail,
                ),
              );
            } catch {
              // Health is best effort.
            }
          },
          settable: jira.settable,
          owner: appOwnerId,
          createIssue: jira.createIssue,
          fillDates: jira.fillDates,
          setOutcomeLine: jira.setOutcomeLine,
          findCreatedIssue: jira.findCreatedIssue,
          addComment: jira.addComment,
          findComment: jira.findComment,
          projectsOf: jira.projectsOf,
          linkedKeys: jira.linkedKeys,
          hasLinkType: jira.hasLinkType,
          link: jira.link,
          nowMs: () => Date.now(),
          log,
        },
      },
      event.body,
    );
  } catch (error) {
    if (!(error instanceof RetryLater)) throw error;
    log({ op: "consume", outcome: "retry-later", reason: error.message });
    return new InvocationError({
      retryAfter: SEARCH_SETTLE_RETRY_SECONDS,
      retryReason: InvocationErrorCode.FUNCTION_RETRY_REQUEST,
    });
  }
}
