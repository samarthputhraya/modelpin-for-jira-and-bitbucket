// Entry point of the `resolver` function behind the global page "Modelpin" (BUILD_BRIEF 7.6). Thin: it wires the
// Forge ports into domain/setup.ts, where every action checks Administer Jira first, into domain/retiring.ts (any
// user; rows limited to work items they can browse) and into domain/sample.ts (Jira admins only, checked here).
//
// No call throws to the page: the Forge backend guide says a throwing resolver leaves the module on its loading
// state, so failures come back as { ok: false, error: "failed" } and the page shows its error copy. The one
// exception is Forge's own "grant access" error for asUser(), which must propagate so Jira can prompt the user.

import { makeResolver } from "@forge/resolver";
import * as entities from "../adapters/entities";
import * as jira from "../adapters/jira";
import {
  claimAdd,
  readHealth,
  releaseAdd,
  writeHealth,
} from "../adapters/storage";
import {
  liveCancelPorts,
  liveRemovePorts,
  liveStartPorts,
  loadLiveView,
} from "../adapters/live";
import { appOwnerId, panelPorts } from "../adapters/panel";
import { retiringPorts, samplePorts } from "../adapters/sample";
import { setupPorts } from "../adapters/setup";
import {
  cancelLive,
  removeLiveStep,
  startLive,
  startScan,
} from "../domain/live";
import { addModel, stopTracking } from "../domain/added";
import { dateCheckPorts, readLastDateCheck } from "../adapters/datecheck";
import { runDateCheck } from "../domain/datecheck";
import { planWatchPorts } from "../adapters/planwatch";
import { watchPlans } from "../domain/planwatch";
import { dateCheckSummary } from "../domain/datecheck-copy";
import { asHealth, withNote } from "../domain/health";
import { viewerOffset, viewerToday } from "../domain/panel";
import { loadRetiring } from "../domain/retiring";
import {
  chooseSampleTarget,
  loadSampleStep,
  removeSampleStep,
  sampleStatus,
} from "../domain/sample";
import { makeSetup } from "../domain/setup";
import type { PageDefs } from "../shared/page";
import type { Refusal } from "../shared/setup";

const setup = makeSetup(setupPorts);

const NEEDS_AUTHENTICATION = "NEEDS_AUTHENTICATION_ERR";

async function guarded<T>(
  action: string,
  run: () => Promise<T>,
): Promise<T | Refusal> {
  try {
    return await run();
  } catch (error) {
    if ((error as { name?: unknown } | null)?.name === NEEDS_AUTHENTICATION)
      throw error;
    // The action and the error's class only: messages can carry request details.
    console.log(
      JSON.stringify({
        op: "setup",
        action,
        outcome: "failed",
        error: error instanceof Error ? error.constructor.name : typeof error,
      }),
    );
    return { ok: false, error: "failed" };
  }
}

const NOT_ADMIN: Refusal = { ok: false, error: "not-admin" };

/** Where the sample's and a live check's work items go: Setup's default, else the first space the admin can use. */
function defaultTarget() {
  return chooseSampleTarget({
    defaults: async () => {
      const c = await setupPorts.readConfig();
      return c.defaultProjectKey && c.defaultIssueTypeId
        ? {
            projectKey: c.defaultProjectKey,
            projectName: c.defaultProjectName ?? c.defaultProjectKey,
            issueTypeId: c.defaultIssueTypeId,
            issueTypeName: c.defaultIssueTypeName ?? "Task",
          }
        : null;
    },
    projects: async () => (await setupPorts.projects()).projects,
    workTypes: (key) => setupPorts.workTypes(key),
  });
}

/** Runs a sample action only for a Jira admin; the check is server-side on every call. */
async function asAdmin<T>(run: () => Promise<T>): Promise<T | Refusal> {
  return (await setupPorts.isAdmin()) ? run() : NOT_ADMIN;
}

function logged<T extends { ok: boolean }>(action: string, result: T): T {
  const error = (result as { error?: unknown }).error;
  console.log(
    JSON.stringify({
      op: "sample",
      action,
      outcome: result.ok ? "ok" : String(error),
    }),
  );
  return result;
}

export const handler = makeResolver<PageDefs>({
  getRetiring: ({ payload }) =>
    guarded("getRetiring", async () => {
      const today = viewerToday(Date.now(), payload?.today);
      // One admin check for the whole read: the list asks too, and each read is one more chance of a 503 (production,
      // 19 Nov 2026).
      const admin = setupPorts.isAdmin();
      const [view, isAdmin, status, dateCheck] = await Promise.all([
        loadRetiring(
          // The grid's next step follows a recorded decision (C3, F1): one KVS read per row with a check.
          {
            ...retiringPorts,
            isAdmin: () => admin,
            decision: panelPorts.decisionRecord,
          },
          payload?.showResolved === true,
          today,
          viewerOffset(payload?.utcOffset),
        ),
        admin,
        sampleStatus(samplePorts),
        // Only when it can be read: a failed read leaves the line out rather than the tab.
        readLastDateCheck().catch(() => null),
        // Release C (C-13): the plans as the app sees them on the UTC day, recorded so a release changed after this
        // has one to compare with. Best effort, alongside the tab's own reads.
        watchPlans(
          planWatchPorts,
          null,
          new Date().toISOString().slice(0, 10),
          { seedOnly: true },
        ).catch(() => undefined),
      ]);
      // The sample work item's key goes only to admins: others may not be able to browse that space (BUILD_BRIEF 7.6).
      return {
        ok: true as const,
        view,
        isAdmin,
        sample: isAdmin ? status : { ...status, issueKey: null },
        // Counts only: the record's work item keys stay out of every user's read (BUILD_BRIEF 7.6).
        dateCheck: dateCheckSummary(dateCheck),
      };
    }),
  getSample: () =>
    guarded("getSample", () =>
      asAdmin(async () => {
        // Where to load is worked out only when there's nothing loaded: removing needs no target, and a failed space
        // lookup mustn't stop a removal (defect audit, 10 Nov 2026).
        const status = await sampleStatus(samplePorts);
        if (status.loaded || status.partial)
          return { ok: true as const, status, target: null };
        return { ok: true as const, status, target: await defaultTarget() };
      }),
    ),
  loadSample: ({ payload }) =>
    guarded("loadSample", () =>
      asAdmin(async () =>
        logged(
          "load",
          await loadSampleStep(samplePorts, payload?.step, {
            projectKey: payload?.projectKey,
            issueTypeId: payload?.issueTypeId,
          }),
        ),
      ),
    ),
  removeSample: ({ payload }) =>
    guarded("removeSample", () =>
      asAdmin(async () =>
        logged("remove", await removeSampleStep(samplePorts, payload?.step)),
      ),
    ),
  getLive: ({ payload }) =>
    guarded("getLive", () =>
      asAdmin(async () => {
        const view = await loadLiveView(
          viewerToday(Date.now(), payload?.today),
        );
        // A running check keeps its own space; a space is chosen only when a new one could start, so the page's
        // 5-second polls while a check runs don't search for one each time (Gate 2 app review, 12 Nov 2026).
        const stage = view.request?.stage;
        const target =
          view.configured && stage !== "waiting" && stage !== "scanned"
            ? await defaultTarget()
            : null;
        return { ok: true as const, view, target };
      }),
    ),
  startLive: ({ payload }) =>
    guarded("startLive", () =>
      asAdmin(async () => {
        const result = await startLive(liveStartPorts, payload);
        console.log(
          JSON.stringify({
            op: "live",
            action: "start",
            outcome: result.ok ? "ok" : result.error,
          }),
        );
        return result;
      }),
    ),
  startScan: ({ payload }) =>
    guarded("startScan", () =>
      asAdmin(async () => {
        const result = await startScan(liveStartPorts, payload);
        // The outcome only: the repository's name is the admin's input, so it stays out of the logs.
        console.log(
          JSON.stringify({
            op: "live",
            action: "scan",
            outcome: result.ok ? "ok" : result.error,
          }),
        );
        return result;
      }),
    ),
  removeLive: ({ payload }) =>
    guarded("removeLive", () =>
      asAdmin(async () => {
        const result = await removeLiveStep(liveRemovePorts, payload?.step);
        console.log(
          JSON.stringify({
            op: "live",
            action: "remove",
            outcome: result.ok ? "ok" : result.error,
          }),
        );
        return result;
      }),
    ),
  addModel: ({ payload }) =>
    guarded("addModel", () =>
      asAdmin(async () => {
        const result = await addModel(
          {
            getMigration: entities.getMigration,
            putMigration: entities.putMigration,
            getMarker: entities.getMarker,
            setMarker: entities.setMarker,
            deleteMarker: entities.deleteMarker,
            findCreatedIssue: jira.findCreatedIssue,
            settable: jira.settable,
            owner: appOwnerId,
            createIssue: jira.createIssue,
            // The space comes from defaultTarget; a repository's mapping never applies to an added model.
            target: async () => null,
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
            defaultTarget,
            claimAdd,
            releaseAdd,
            workItemGone: jira.workItemGone,
            nowMs: () => Date.now(),
          },
          payload,
        );
        // The outcome only: the model ID is the admin's input.
        console.log(
          JSON.stringify({
            op: "added",
            action: "add",
            outcome: result.ok ? result.status : result.error,
          }),
        );
        return result;
      }),
    ),
  // Release C (C-06): the daily date check, run now by a Jira admin. A few reminders a run, so it ends well within
  // Jira's 25 seconds; the rest wait for the next run, and the answer says how many.
  checkDates: ({ payload }) =>
    guarded("checkDates", () =>
      asAdmin(async () => {
        const run = await runDateCheck(dateCheckPorts(), {
          by: "hand",
          today: viewerToday(Date.now(), payload?.today),
          limit: 6,
        });
        console.log(
          JSON.stringify({
            op: "date-check",
            by: "hand",
            checked: run.checked,
            reminded: run.reminded.length,
            opened: run.opened.length,
            failed: run.failed,
            more: run.more,
          }),
        );
        return { ok: true as const, run };
      }),
    ),
  stopTracking: ({ payload }) =>
    guarded("stopTracking", () =>
      asAdmin(async () => {
        const result = await stopTracking(
          {
            getMigration: entities.getMigration,
            putMigration: entities.putMigration,
            claimAdd,
            releaseAdd,
            nowMs: () => Date.now(),
          },
          payload,
        );
        // The outcome only: the model ID is the admin's input.
        console.log(
          JSON.stringify({
            op: "added",
            action: "stop",
            outcome: result.ok ? "ok" : result.error,
          }),
        );
        return result;
      }),
    ),
  cancelLive: () =>
    guarded("cancelLive", () =>
      asAdmin(async () => {
        const result = await cancelLive(liveCancelPorts);
        console.log(
          JSON.stringify({
            op: "live",
            action: "cancel",
            outcome: result.ok ? "ok" : result.error,
          }),
        );
        return result;
      }),
    ),
  getSetup: () => guarded("getSetup", () => setup.getSetup()),
  revealUrl: () => guarded("revealUrl", () => setup.revealUrl()),
  createSecret: () => guarded("createSecret", () => setup.createSecret()),
  rotateSecret: () => guarded("rotateSecret", () => setup.rotateSecret()),
  listProjects: () => guarded("listProjects", () => setup.listProjects()),
  listWorkTypes: ({ payload }) =>
    guarded("listWorkTypes", () => setup.listWorkTypes(payload)),
  saveDefaults: ({ payload }) =>
    guarded("saveDefaults", () => setup.saveDefaults(payload)),
  saveMapping: ({ payload }) =>
    guarded("saveMapping", () => setup.saveMapping(payload)),
  removeMapping: ({ payload }) =>
    guarded("removeMapping", () => setup.removeMapping(payload)),
});
