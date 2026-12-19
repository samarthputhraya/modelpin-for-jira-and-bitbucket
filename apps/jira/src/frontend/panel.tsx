// The work item panel "Model migration" (docs/DESIGN_SPEC.md 3.1 to 3.8): the outcome, the release deadline, the
// decision control (frontend/decision.tsx), the context block, the evidence (frontend/check.tsx) and the run
// history, whose View results opens an earlier check in a modal (frontend/run.tsx). It reloads when
// the work item gets a comment, so a new check or decision shows without reloading the page.

import React, { useState } from "react";
import ForgeReconciler, {
  Inline,
  ModalTransition,
  Spinner,
  Stack,
  Text,
} from "@forge/react";
import { Finding, Scenarios } from "./check";
import { DecisionSection, useMigration } from "./decision";
import { RunModal, type RunTarget } from "./run";
import { History } from "./history";
import { AskAssistant } from "./assistant";
import { MoveSwitch } from "./move";
import {
  ContextBlock,
  ContextUnavailable,
  day,
  DeadlineStrip,
  NotShown,
  Retirement,
  LiveNote,
  SampleNote,
  StatusLozenge,
  VerdictCard,
} from "./evidence";

/** The starter question the assistant opens with, from this panel. */
const ASK =
  "What did Modelpin find on this work item, and what should we do next?";

const Panel = () => {
  // The panel reloads itself after a decision, so it doesn't also listen for its own decision event.
  const [result, load] = useMigration(false);
  // A check opened from Run history or Candidates tested; the panel itself keeps showing the latest.
  const [opened, setOpened] = useState<RunTarget | null>(null);

  // A spinner alone for about 15 s on a first load read as "is it broken?" (Jzee, forum 103885 post 61, 14 Dec 2026).
  if (!result)
    return (
      <Inline space="space.100" alignBlock="center">
        <Spinner size="small" label="Loading Modelpin results" />
        <Text>Loading this work item's evidence…</Text>
      </Inline>
    );
  if (!result.ok) return <NotShown result={result} where="this panel" />;
  const view = result.view;
  const check = view.check;
  return (
    <Stack space="space.250">
      <SampleNote sample={view.sample} />
      <LiveNote live={view.live} />
      {/* The verdict, the finding and what wasn't measured as one card; then by when and who acts; then the
          decision; the full table last. */}
      <VerdictCard status={view.status}>
        <Stack space="space.100">
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <StatusLozenge status={view.status} />
            {check && (
              <Text weight="semibold">{`${check.fromModel} → ${check.toModel}`}</Text>
            )}
          </Inline>
          {check && (
            <Text size="small">
              {[
                check.prompt,
                check.scope,
                check.checkedAt ? `Checked ${day(check.checkedAt)}` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          )}
          <Text>{view.headline}</Text>
        </Stack>
        {check && <Finding check={check} />}
      </VerdictCard>
      <ContextUnavailable view={view} />
      {(view.retirement || view.deadline) && (
        <Stack space="space.100">
          {view.retirement && <Retirement line={view.retirement} />}
          {view.deadline && (
            <DeadlineStrip
              due={view.deadline}
              moveAction={(move) => <MoveSwitch move={move} onMoved={load} />}
            />
          )}
        </Stack>
      )}
      {view.context && <ContextBlock rows={view.context} />}
      <DecisionSection decision={view.decision} onChanged={load} />
      <AskAssistant prompt={ASK} />
      {check && <Scenarios check={check} />}
      <History view={view} onView={setOpened} />
      <AskAssistant part="note" prompt={ASK} />
      <ModalTransition>
        {opened && <RunModal target={opened} onClose={() => setOpened(null)} />}
      </ModalTransition>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <Panel />
  </React.StrictMode>,
);
