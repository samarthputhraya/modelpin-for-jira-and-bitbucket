// The release watch's product trigger (manifest: trigger release-watch; domain/planwatch.ts). Runs with no user when a
// release in any space is created, changed, released, unreleased or deleted (the app's own changes left out), and
// logs counts only: never a release's name, a model ID or a work item's content.

import { planWatchPorts } from "../adapters/planwatch";
import { watchPlans, type ReleaseEvent } from "../domain/planwatch";

const KINDS: Record<string, ReleaseEvent["kind"]> = {
  "avi:jira:created:version": "created",
  "avi:jira:updated:version": "updated",
  "avi:jira:released:version": "released",
  "avi:jira:unreleased:version": "unreleased",
  "avi:jira:deleted:version": "deleted",
};

export async function onRelease(event: {
  eventType?: unknown;
  selfGenerated?: unknown;
  version?: { projectId?: unknown; name?: unknown };
}): Promise<void> {
  const kind =
    typeof event?.eventType === "string" ? KINDS[event.eventType] : undefined;
  // A string in the events reference's examples; the REST API gives a number, so either is taken.
  const raw = event?.version?.projectId;
  const projectId =
    typeof raw === "number" && Number.isInteger(raw) ? String(raw) : raw;
  // The manifest leaves out the app's own changes; this keeps a missed filter from posting on them.
  if (!kind || typeof projectId !== "string" || event.selfGenerated === true)
    return;
  try {
    const answer = await watchPlans(
      planWatchPorts,
      {
        projectId,
        version: {
          name:
            typeof event.version?.name === "string"
              ? event.version.name.slice(0, 255)
              : undefined,
        },
        kind,
      },
      new Date().toISOString().slice(0, 10),
    );
    console.log(
      JSON.stringify({
        op: "release-watch",
        kind,
        commented: answer.commented.length,
        recorded: answer.recorded,
        space: answer.space,
        considered: answer.considered,
        unread: answer.unread,
        more: answer.more,
        projectIdType: typeof event.version?.projectId,
      }),
    );
  } catch (error) {
    console.log(
      JSON.stringify({
        op: "release-watch",
        kind,
        outcome: error instanceof Error ? error.name : "error",
      }),
    );
  }
}
