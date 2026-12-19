// Entry point of the `context-status` function: the lozenge Jira shows beside the closed Model migration box
// (jira:issueContext dynamicProperties), so its state reads without opening it. Every read is as the viewer
// (domain/lookup.ts): a work item they can't browse, or a call with no user, gets no lozenge, and Jira shows the box
// without one.

import { panelPorts } from "../adapters/panel";
import { contextStatus } from "../domain/panel";

interface StatusPayload {
  extension?: { issue?: { key?: unknown } };
}

export async function handler(payload: unknown): Promise<object> {
  try {
    const key = (payload as StatusPayload | null)?.extension?.issue?.key;
    const status = await contextStatus(panelPorts, key);
    return status
      ? {
          status: {
            type: "lozenge",
            value: { label: status.text, type: status.appearance },
          },
        }
      : {};
  } catch (error) {
    // The error's class only: messages can carry request details.
    console.log(
      JSON.stringify({
        op: "context-status",
        outcome: "failed",
        error: error instanceof Error ? error.constructor.name : typeof error,
      }),
    );
    return {};
  }
}
