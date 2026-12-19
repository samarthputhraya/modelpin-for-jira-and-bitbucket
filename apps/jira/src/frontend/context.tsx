// The context box "Modelpin" on migration work items (docs/DESIGN_SPEC.md 3.0): the outcome, the models, the
// summary with the release deadline, and the retirement line, visible without opening the panel, then one short
// line on where the full evidence is (since 3.40.0, only when the panel names work items the box doesn't). Revision 3 (copy review, 9 Nov 2026): the lozenge keeps its width, the
// pointer is one sentence, and sample data is said last. Revision 4 (10 Nov 2026): the recorded decision, and a
// reload when the work item gets a comment or the panel records a decision. Revision 5 (11 Nov 2026): View evidence
// opens the latest check in a modal. Revision 6 (13 Nov 2026, QUALITY_REVIEW_3 section 8 item 5): Record decision
// here too, so a judge doesn't need the apps button to decide. 3.21.0 (C3, F6 and F7): who owns the switch, with where
// that comes from, and Record decision at the foot of View evidence. 3.33.0 (8 Dec 2026): Move in the box, and the
// release plan and run history in a modal, so nothing a judge needs sits only behind the apps button.

import React, { useState } from "react";
import ForgeReconciler, {
  Button,
  Inline,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  Spinner,
  Stack,
  Text,
  User,
} from "@forge/react";
import { boxPointer } from "../domain/context";
import type { DecisionForm } from "../domain/decision";
import {
  DecisionButton,
  DecisionModal,
  RecordedBrief,
  useMigration,
} from "./decision";
import { RunModal, type RunTarget } from "./run";
import {
  ContextUnavailable,
  DeadlineStrip,
  NotShown,
  Retirement,
  StatusLozenge,
  VerdictCard,
} from "./evidence";
import { History } from "./history";
import { MoveSwitch } from "./move";

const Context = () => {
  const [result, load] = useMigration(true);
  // The latest check opens here in a modal, so the evidence is one click from the box (design review, 11 Nov
  // 2026): the panel needs the apps button, which a first-time reader may not find.
  const [opened, setOpened] = useState<RunTarget | null>(null);
  // The form opened from View evidence's footer, captured as the DecisionButton does: a reload never changes its run.
  const [deciding, setDeciding] = useState<DecisionForm | null>(null);
  // The release plan and run history, which only the panel showed (8 Dec 2026 review: the panel sits behind
  // the apps button; Jira shows it by default only where an admin chose "Show for all work items").
  const [planOpen, setPlanOpen] = useState(false);

  // A spinner alone for about 15 s on a first load read as "is it broken?" (Jzee, forum 103885 post 61, 14 Dec 2026).
  if (!result)
    return (
      <Inline space="space.100" alignBlock="center">
        <Spinner size="small" label="Loading Modelpin results" />
        <Text>Loading this work item's evidence…</Text>
      </Inline>
    );
  if (!result.ok) return <NotShown result={result} where="this box" />;
  const view = result.view;
  const latest = view.runs.find((r) => r.latest && r.viewable) ?? null;
  // Who has to act, with where Modelpin got it (context.ts: component lead, else space lead), as the panel shows it.
  const owner = view.context?.find((row) => row.label === "Owner") ?? null;
  // What the panel names that the box doesn't, and where it is (domain/context.ts); nothing when it names nothing more.
  const pointer = boxPointer(view.context);
  // Record decision under the evidence only for the check the form decides on.
  const form = view.decision?.form ?? null;
  const decide =
    form && opened && form.runKey === opened.runKey
      ? {
          label: view.decision?.recorded
            ? "Record a new decision"
            : "Record decision",
          onSelect: () => {
            setOpened(null);
            setDeciding(form);
          },
        }
      : null;
  return (
    <Stack space="space.150">
      <VerdictCard status={view.status}>
        <StatusLozenge status={view.status} />
        {view.check && (
          <Stack space="space.025">
            {/* One model ID a line: the box is about 300 px wide, and a pair on one line broke the second ID at a
                hyphen (review, 6 Dec 2026). */}
            {/* Spans: two paragraphs in a row got a paragraph's gap between them. */}
            <Text
              weight="semibold"
              as="span"
            >{`${view.check.fromModel} →`}</Text>
            <Text weight="semibold" as="span">
              {view.check.toModel}
            </Text>
            {/* A live demo work item holds checks of every prompt: say which one this result is (Gate 3, 15 Nov). */}
            {view.check.prompt && (
              <Text size="small" color="color.text.subtle">
                {view.check.prompt}
              </Text>
            )}
          </Stack>
        )}
        <Text>{view.summary}</Text>
        {/* What the check didn't measure, always beside its verdict (design pass, 6 Dec 2026, item 8). */}
        {view.check?.notMeasuredBrief && (
          <Text size="small">
            {latest
              ? `${view.check.notMeasuredBrief} Select View evidence to see why.`
              : view.check.notMeasuredBrief}
          </Text>
        )}
      </VerdictCard>
      {view.decision?.recorded && (
        <RecordedBrief recorded={view.decision.recorded} />
      )}
      {/* The next step, then both of a reader's next clicks, before the dates and the owner: the box sits below
          Details on a 1440 x 810 screen, so the buttons must be in its first view (design pass, 6 Dec 2026). */}
      {view.decisionStep && <Text weight="semibold">{view.decisionStep}</Text>}
      {view.decision?.unavailable && view.decision.form && (
        <Text size="small">
          Modelpin couldn't load the recorded decision, so this box can't show
          whether one was made. Reload the work item before you record one.
        </Text>
      )}
      {(latest || view.decision?.form) && (
        <Inline space="space.100" shouldWrap>
          {latest && (
            <Button
              appearance="primary"
              onClick={() =>
                setOpened({ runKey: latest.runKey, at: latest.at })
              }
            >
              View evidence
            </Button>
          )}
          <DecisionButton decision={view.decision} onChanged={load} />
        </Inline>
      )}
      {view.retirement && <Retirement line={view.retirement} />}
      {/* Move here too: the late switch is said in the summary above, so the fix sits in the box's first view. */}
      {view.deadline?.late.map(
        (late) =>
          late.move && (
            <MoveSwitch key={late.body} move={late.move} onMoved={load} />
          ),
      )}
      {(view.deadline || view.runs.length > 0) && (
        <Inline>
          <Button onClick={() => setPlanOpen(true)}>
            {view.deadline && view.runs.length > 0
              ? "Release plan and run history"
              : view.deadline
                ? "Release plan"
                : "Run history"}
          </Button>
        </Inline>
      )}
      {owner?.user ? (
        <Stack space="space.025">
          {/* The source beside the name, as the page's grid shows it: on a line of its own it sat a line's height
              below the avatar (review, 6 Dec 2026). */}
          <Inline space="space.075" alignBlock="center" shouldWrap>
            <Text as="span">Owner:</Text>
            <User accountId={owner.user} />
            {owner.source && (
              <Text size="small" as="span">{`(${owner.source})`}</Text>
            )}
          </Inline>
        </Stack>
      ) : (
        owner?.empty && <Text size="small">{owner.empty}</Text>
      )}
      <ContextUnavailable view={view} />
      {pointer && <Text size="small">{pointer}</Text>}
      {view.sample && (
        <Text size="small">
          Sample data: the evidence comes from real runs recorded earlier, not
          from your repository.
        </Text>
      )}
      {view.live && (
        <Text size="small">
          Live demo: a check of a demo support bot, run in a public pipeline
          from this site, not of your own code.
        </Text>
      )}
      <ModalTransition>
        {opened && (
          <RunModal
            target={opened}
            onClose={() => setOpened(null)}
            decide={decide}
          />
        )}
      </ModalTransition>
      <ModalTransition>
        {planOpen && (
          <Modal onClose={() => setPlanOpen(false)} width="x-large">
            <ModalHeader>
              <ModalTitle>
                {view.deadline && view.runs.length > 0
                  ? "Release plan and run history"
                  : view.deadline
                    ? "Release plan"
                    : "Run history"}
              </ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Stack space="space.250">
                {view.retirement && <Retirement line={view.retirement} />}
                {/* Move stays in the box, so no dialog opens over this one. */}
                {view.deadline && (
                  <DeadlineStrip
                    due={view.deadline}
                    moveAction={(move) => (
                      <Text size="small">{`To move ${move.issueKey}, close this dialog and select Move ${move.issueKey} to ${move.to}, above the button that opened it.`}</Text>
                    )}
                  />
                )}
                <History
                  view={view}
                  latestShown={false}
                  onView={(target) => {
                    setPlanOpen(false);
                    setOpened(target);
                  }}
                />
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button appearance="primary" onClick={() => setPlanOpen(false)}>
                Close
              </Button>
            </ModalFooter>
          </Modal>
        )}
      </ModalTransition>
      <ModalTransition>
        {deciding && (
          <DecisionModal
            form={deciding}
            onClose={() => setDeciding(null)}
            onChanged={load}
          />
        )}
      </ModalTransition>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <Context />
  </React.StrictMode>,
);
