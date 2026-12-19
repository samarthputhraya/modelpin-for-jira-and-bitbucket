// Entry points of the two Jira Automation actions (manifest `automation:actionProvider`). Automation invokes them as
// the user tied to the action's connection, so every Jira read runs asUser through the same ports the panel and the
// Retiring models tab use (Forge: "Automation will always invoke your action as a particular user associated with the
// connection in action configuration. Therefore, you should always use asUser()"). App data comes from app storage.
//
// Automation needs the declared outputs on success and `{ errors: [{ message }] }` on failure: a thrown error shows
// only a generic message in the audit log. Logs carry the action and outcome only.

import { panelPorts } from "../adapters/panel";
import { retiringPorts } from "../adapters/sample";
import { namesFor } from "./agent";
import { workItemFrom } from "../domain/agent";
import {
  CONSENT_MESSAGE,
  FAILED_MESSAGE,
  NO_KEY_MESSAGE,
  daysFrom,
  evidenceOutputs,
  failure,
  retiringOutputs,
  type AutomationFailure,
  type EvidenceOutputs,
  type RetiringOutputs,
} from "../domain/automation";
import { loadPanel, loadRun, type RunView } from "../domain/panel";
import { loadRetiring } from "../domain/retiring";

function log(action: string, outcome: string): void {
  console.log(JSON.stringify({ op: "automation", action, outcome }));
}

function isConsentError(error: unknown): boolean {
  return (
    (error as { name?: unknown } | null)?.name === "NEEDS_AUTHENTICATION_ERR"
  );
}

/** auto-list-retiring */
export async function listRetiring(
  payload: unknown,
): Promise<RetiringOutputs | AutomationFailure> {
  try {
    const withinDays = daysFrom(
      (payload as { withinDays?: unknown } | null)?.withinDays,
    );
    const today = new Date().toISOString().slice(0, 10);
    // The next step follows a recorded decision, as on the page (C3, F1).
    const view = await loadRetiring(
      { ...retiringPorts, decision: panelPorts.decisionRecord },
      false,
      today,
    );
    const names = await namesFor(view.rows.map((r) => r.owner?.accountId));
    log("list", "ok");
    return retiringOutputs(view, withinDays, names);
  } catch (error) {
    const consent = isConsentError(error);
    log("list", consent ? "consent" : "failed");
    return failure(consent ? CONSENT_MESSAGE : FAILED_MESSAGE);
  }
}

/** auto-get-evidence */
export async function getEvidence(
  payload: unknown,
): Promise<EvidenceOutputs | AutomationFailure> {
  try {
    const issueKey = workItemFrom(payload);
    if (!issueKey) {
      log("evidence", "invalid");
      return failure(NO_KEY_MESSAGE);
    }
    const result = await loadPanel(panelPorts, issueKey);
    // A failed read stops the rule rather than answering found: false, which a rule could take as "no migration".
    if (!result.ok && result.error === "failed") {
      log("evidence", "failed");
      return failure(FAILED_MESSAGE);
    }
    const names = await namesFor(
      result.ok
        ? [
            result.view.context?.find((r) => r.label === "Owner")?.user,
            result.view.decision?.recorded?.by,
          ]
        : [],
    );
    let latestRun: RunView | null = null;
    if (result.ok && !result.view.check) {
      const latest = result.view.runs.find((r) => r.latest && r.viewable);
      // Extra context only: a failed read leaves it out instead of failing the whole answer.
      const run = latest
        ? await loadRun(panelPorts, issueKey, latest.runKey).catch(() => null)
        : null;
      latestRun = run?.ok ? run.run : null;
    }
    log("evidence", result.ok ? "ok" : result.error);
    return evidenceOutputs(issueKey, result, names, latestRun);
  } catch (error) {
    const consent = isConsentError(error);
    log("evidence", consent ? "consent" : "failed");
    return failure(consent ? CONSENT_MESSAGE : FAILED_MESSAGE);
  }
}
