// The contract between the work item modules (src/frontend/panel.tsx, src/frontend/context.tsx) and their
// resolver (src/handlers/panel.ts). Types only. The work item comes from the module's context, never a payload.

import type { DecisionInput, DecisionResult } from "../domain/decision";
import type { MoveInput, MoveResult } from "../domain/move";
import type { PanelResult, RunResult } from "../domain/panel";

export type PanelDefs = {
  /** `today`: the viewer's date (yyyy-mm-dd), so days left follow their calendar; checked server-side. */
  getMigration: (args: { today?: string }) => PanelResult;
  /** One check from Run history or Candidates tested, by its run key; only a run of this work item's migration. */
  getRun: (args: { runKey?: string }) => RunResult;
  /** Records a go, no-go or pin on the run in `runKey`, posted as the user's comment (design spec 3.6). */
  recordDecision: (args: DecisionInput) => DecisionResult;
  /** Moves a late switch work item's fix version to `to`, the last release before retirement, as the user. */
  moveSwitch: (args: MoveInput) => MoveResult;
};
