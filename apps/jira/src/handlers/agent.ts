// Entry points of the Rovo agent's four actions (manifest `action` modules; QUALITY_REVIEW_2 section 7). Thin wiring
// over the domain: every read and write runs as the user who asked, through the same functions the panel and the
// Retiring models tab use, so the agent can see and do exactly what that user can on screen.
//
// The work item comes from the key the user typed or from the chat's context; either way `findMigration` checks, as
// the user, that they can browse it (domain/lookup.ts), so a typed key grants nothing (Forge: "never rely on values
// passed as inputs to perform critical checks"). Logs carry the action and outcome only.

import api, { route } from "@forge/api";
import { decisionPorts, movePorts, panelPorts } from "../adapters/panel";
import { retiringPorts } from "../adapters/sample";
import { MODEL_ID } from "../domain/added";
import {
  decisionAnswer,
  evidenceAnswer,
  modelIdAnswer,
  moveAnswer,
  retiringAnswer,
  workItemFrom,
  type Names,
} from "../domain/agent";
import { isDecision, recordDecision } from "../domain/decision";
import { liveRunAgreement } from "../domain/live";
import { moveSwitch } from "../domain/move";
import { loadPanel, loadRun, type RunView } from "../domain/panel";
import { registryModel } from "../domain/registry";
import { loadRetiring, type RetiringView } from "../domain/retiring";

const ACCOUNT_ID = /^[A-Za-z0-9:_-]{1,128}$/;

/** Display names for the account ids an answer mentions, read as the user; null where one can't be read. */
export async function namesFor(
  ids: (string | null | undefined)[],
): Promise<Names> {
  const unique = [
    ...new Set(ids.filter((id): id is string => !!id && ACCOUNT_ID.test(id))),
  ].slice(0, 20);
  const found = new Map<string, string>();
  await Promise.all(
    unique.map(async (id) => {
      try {
        const res = await api
          .asUser()
          .requestJira(route`/rest/api/3/user?accountId=${id}`, {
            headers: { Accept: "application/json" },
          });
        if (!res.ok) return;
        const body = (await res.json()) as { displayName?: unknown };
        if (typeof body.displayName === "string")
          found.set(id, body.displayName);
      } catch {
        // A name that can't be read is left out; the answer says "the owner shown in the panel".
      }
    }),
  );
  return (id) => found.get(id) ?? null;
}

function log(action: string, outcome: string): void {
  console.log(JSON.stringify({ op: "agent", action, outcome }));
}

const NEEDS_AUTHENTICATION = "NEEDS_AUTHENTICATION_ERR";

function rethrowConsent(error: unknown): void {
  if ((error as { name?: unknown } | null)?.name === NEEDS_AUTHENTICATION)
    throw error;
}

/**
 * The site's own URL, for work item addresses in answers (an agent in an MCP client has no Jira page to link from).
 * GET /rest/api/3/serverInfo needs no scope (forge MCP, 6 Dec 2026); its displayUrl is the address people browse when
 * the site has a custom domain, else baseUrl. Null when it can't be read: the answer then names the key only.
 */
async function siteUrl(): Promise<string | null> {
  try {
    const res = await api.asUser().requestJira(route`/rest/api/3/serverInfo`, {
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return null;
    const body = (await res.json()) as {
      baseUrl?: unknown;
      displayUrl?: unknown;
    };
    const url =
      typeof body.displayUrl === "string" && body.displayUrl
        ? body.displayUrl
        : body.baseUrl;
    return typeof url === "string" ? url : null;
  } catch (error) {
    rethrowConsent(error);
    return null;
  }
}

const FAILED = {
  message:
    "Modelpin couldn't answer just now. Try again in a moment, or open the Model migration panel.",
};

/** list-retiring-models */
export async function listRetiring(
  payload: unknown,
): Promise<Record<string, unknown>> {
  try {
    const raw = (payload as { withinDays?: unknown } | null)?.withinDays;
    const withinDays =
      typeof raw === "number" &&
      Number.isInteger(raw) &&
      raw >= 0 &&
      raw <= 3650
        ? raw
        : null;
    const today = new Date().toISOString().slice(0, 10);
    // The next step follows a recorded decision, as on the page (C3, F1).
    const [view, site] = await Promise.all([
      loadRetiring(
        { ...retiringPorts, decision: panelPorts.decisionRecord },
        false,
        today,
      ),
      siteUrl(),
    ]);
    const names = await namesFor(view.rows.map((r) => r.owner?.accountId));
    log("list", "ok");
    return retiringAnswer(view, withinDays, names, site);
  } catch (error) {
    rethrowConsent(error);
    log("list", "failed");
    return FAILED;
  }
}

/** check-model-id (MCP only): one model ID, from the registry, and this site's work items for it. */
export async function checkModelId(
  payload: unknown,
): Promise<Record<string, unknown>> {
  try {
    const raw = (payload as { modelId?: unknown } | null)?.modelId;
    const typed = typeof raw === "string" ? raw.trim() : "";
    if (!MODEL_ID.test(typed)) {
      log("check-model", "invalid");
      return {
        message:
          "That isn't a model ID as vendors write them: letters, digits and . _ : / @ -, with no spaces, for example gpt-4o.",
      };
    }
    const today = new Date().toISOString().slice(0, 10);
    // What the site tracks is read as the user; if that read fails, the registry's answer still stands.
    const [view, site] = await Promise.all([
      loadRetiring(
        { ...retiringPorts, decision: panelPorts.decisionRecord },
        false,
        today,
      ).catch((error: unknown): RetiringView | null => {
        rethrowConsent(error);
        return null;
      }),
      siteUrl(),
    ]);
    const names = await namesFor(
      (view?.rows ?? []).map((r) => r.owner?.accountId),
    );
    log("check-model", "ok");
    return modelIdAnswer(
      typed,
      registryModel(typed, Date.parse(`${today}T12:00:00Z`)),
      view,
      names,
      site,
    );
  } catch (error) {
    rethrowConsent(error);
    log("check-model", "failed");
    return FAILED;
  }
}

/** get-migration-evidence */
export async function getEvidence(
  payload: unknown,
): Promise<Record<string, unknown>> {
  try {
    const issueKey = workItemFrom(payload);
    const [result, site] = await Promise.all([
      issueKey
        ? loadPanel(panelPorts, issueKey)
        : ({ ok: false, error: "invalid" } as const),
      issueKey ? siteUrl() : null,
    ]);
    const names = await namesFor(
      result.ok
        ? [
            result.view.context?.find((r) => r.label === "Owner")?.user,
            result.view.decision?.recorded?.by,
          ]
        : [],
    );
    // The panel hides the check once Modelpin stops tracking a migration; the agent still answers from the latest.
    let latestRun: RunView | null = null;
    if (result.ok && !result.view.check) {
      const latest = result.view.runs.find((r) => r.latest && r.viewable);
      // Extra context only: a failed read leaves it out instead of failing the whole answer.
      const run = latest
        ? await loadRun(panelPorts, issueKey, latest.runKey).catch(() => null)
        : null;
      latestRun = run?.ok ? run.run : null;
    }
    // The live demo's latest check beside its repeat checks ("N of M checks agree"), as the page shows it.
    let repeat = null;
    if (result.ok && result.view.live && result.view.check) {
      const latest = result.view.runs.find((r) => r.latest);
      // Extra context only, like latestRun: a failed read leaves it out.
      const record = latest
        ? await panelPorts.runRecord(latest.runKey).catch(() => null)
        : null;
      repeat = record ? liveRunAgreement(record) : null;
    }
    log("evidence", result.ok ? "ok" : result.error);
    return evidenceAnswer(issueKey, result, names, latestRun, repeat, site);
  } catch (error) {
    rethrowConsent(error);
    log("evidence", "failed");
    return FAILED;
  }
}

/** record-migration-decision (CREATE: Rovo asks the user to confirm before it runs). */
export async function recordDecisionAction(
  payload: unknown,
): Promise<Record<string, unknown>> {
  try {
    const p = (payload ?? {}) as { decision?: unknown; reason?: unknown };
    const issueKey = workItemFrom(payload);
    if (!issueKey) return decisionAnswer(null, { ok: false, error: "invalid" });
    const decision =
      typeof p.decision === "string" ? p.decision.trim().toLowerCase() : "";
    if (!isDecision(decision))
      return decisionAnswer(issueKey, { ok: false, error: "invalid" });
    // The run decided on is the one the panel shows now, so a newer check is never decided on unseen.
    const panel = await loadPanel(panelPorts, issueKey);
    const form = panel.ok ? panel.view.decision?.form : null;
    if (!panel.ok) {
      log("decision", panel.error);
      return decisionAnswer(issueKey, {
        ok: false,
        error: panel.error === "failed" ? "failed" : "no-access",
      });
    }
    if (!form) {
      log("decision", "no-form");
      return decisionAnswer(issueKey, { ok: false, error: "no-form" });
    }
    // A go on a check that wasn't clean is never recorded from chat: the agent's inputs come from a model that also
    // reads CI text, so the panel, which shows the warning, is the only place for it (security review, 10 Nov 2026).
    const result = await recordDecision(decisionPorts, issueKey, {
      decision,
      reason: typeof p.reason === "string" ? p.reason : "",
      runKey: form.runKey,
      acknowledged: false,
    });
    log(
      "decision",
      result.ok ? (result.already ? "already" : "recorded") : result.error,
    );
    return decisionAnswer(issueKey, result);
  } catch (error) {
    rethrowConsent(error);
    log("decision", "failed");
    return FAILED;
  }
}

/** move-switch-work (UPDATE: Rovo asks the user to confirm before it runs). */
export async function moveSwitchAction(
  payload: unknown,
): Promise<Record<string, unknown>> {
  try {
    const issueKey = workItemFrom(payload);
    if (!issueKey) return moveAnswer(null, null, null);
    const panel = await loadPanel(panelPorts, issueKey);
    if (!panel.ok) {
      log("move", panel.error);
      return {
        moved: false,
        message: "I can't find a Modelpin migration on this work item.",
      };
    }
    const offer = panel.view.deadline?.late.find((l) => l.move)?.move ?? null;
    // A sample with the example plan has nothing to move into, so the answer says why, not that nothing is late. A
    // sample whose load created its releases in the space moves like real data, and says so when nothing is late.
    if (
      panel.view.sample &&
      !offer &&
      panel.view.deadline?.plan === "example"
    ) {
      log("move", "sample");
      return moveAnswer(
        issueKey,
        { issueKey, from: "", to: "" },
        { ok: false, error: "sample" },
      );
    }
    if (!offer) {
      log("move", "no-offer");
      return moveAnswer(issueKey, null, null);
    }
    const result = await moveSwitch(movePorts, issueKey, {
      issueKey: offer.issueKey,
      to: offer.to,
    });
    log(
      "move",
      result.ok ? (result.already ? "already" : "moved") : result.error,
    );
    return moveAnswer(issueKey, offer, result);
  } catch (error) {
    rethrowConsent(error);
    log("move", "failed");
    return FAILED;
  }
}
