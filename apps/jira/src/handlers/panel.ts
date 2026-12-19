// Entry point of the `panel` function: the resolver of the work item panel "Model migration" and the context box
// "Modelpin". Thin wiring over domain/panel.ts and domain/decision.ts. Like the Setup resolver, nothing throws to
// the page except Forge's own "grant access" error.
//
// The closed box's lozenge comes from its own function, handlers/status.ts, which reads as the viewer like this one.

import { makeResolver } from "@forge/resolver";
import { decisionPorts, movePorts, panelPorts } from "../adapters/panel";
import { recordDecision } from "../domain/decision";
import { moveSwitch } from "../domain/move";
import { loadPanel, loadRun } from "../domain/panel";
import type { PanelDefs } from "../shared/panel";

const NEEDS_AUTHENTICATION = "NEEDS_AUTHENTICATION_ERR";

function failed(action: string, error: unknown): void {
  if ((error as { name?: unknown } | null)?.name === NEEDS_AUTHENTICATION)
    throw error;
  // The action and the error's class only: messages can carry request details, and a reason is user content.
  console.log(
    JSON.stringify({
      op: "panel",
      action,
      outcome: "failed",
      error: error instanceof Error ? error.constructor.name : typeof error,
    }),
  );
}

export const handler = makeResolver<PanelDefs>({
  async getMigration({ context, payload }) {
    try {
      return await loadPanel(
        panelPorts,
        context?.extension?.issue?.key,
        payload?.today,
      );
    } catch (error) {
      failed("getMigration", error);
      return { ok: false, error: "failed" };
    }
  },
  async getRun({ context, payload }) {
    try {
      return await loadRun(
        panelPorts,
        context?.extension?.issue?.key,
        payload?.runKey,
      );
    } catch (error) {
      failed("getRun", error);
      return { ok: false, error: "failed" };
    }
  },
  async recordDecision({ context, payload }) {
    try {
      const result = await recordDecision(
        decisionPorts,
        context?.extension?.issue?.key,
        payload,
      );
      console.log(
        JSON.stringify({
          op: "decision",
          outcome: result.ok
            ? result.already
              ? "already"
              : "recorded"
            : result.error,
          ...(result.ok ? { decision: result.decision } : {}),
        }),
      );
      return result;
    } catch (error) {
      failed("recordDecision", error);
      return { ok: false, error: "failed" };
    }
  },
  async moveSwitch({ context, payload }) {
    try {
      const result = await moveSwitch(
        movePorts,
        context?.extension?.issue?.key,
        payload,
      );
      // The outcome only: no work item keys or version names in logs.
      console.log(
        JSON.stringify({
          op: "move",
          outcome: result.ok
            ? result.already
              ? "already"
              : "moved"
            : result.error,
        }),
      );
      return result;
    } catch (error) {
      failed("moveSwitch", error);
      return { ok: false, error: "failed" };
    }
  },
});
