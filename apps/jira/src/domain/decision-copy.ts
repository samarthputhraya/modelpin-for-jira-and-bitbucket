// What the decision control says before a decision (frontend/decision.tsx). Pure and bundled with the panel, so it
// imports only types from decision.ts (which reaches Node's crypto through keys.ts and live.ts).

import type { DecisionForm } from "./decision";

/**
 * The panel's line while nothing is recorded: it names only the options the form offers. From the retirement day on
 * there is no pin (decision.ts, decisionOptions), so it says "Go or No-go" then (C3, U1).
 */
export function decisionPrompt(options: DecisionForm["options"]): string {
  return options.some((o) => o.value === "pin")
    ? "No decision recorded yet. Read the evidence below, then record Go, No-go or Pin."
    : "No decision recorded yet. Read the evidence below, then record Go or No-go.";
}
