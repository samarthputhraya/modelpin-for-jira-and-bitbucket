// A check opened from Run history or Candidates tested (docs/DESIGN_SPEC.md 3.5, 3.7). It opens in a modal over the
// panel, so the panel keeps showing the latest check; the modal says which check it is and whether it's the latest.
// Its example opens in the same modal, with a way back to the check, rather than in a second modal on top.

import React, { useEffect, useState } from "react";
import {
  Button,
  Inline,
  Link,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  SectionMessage,
  Spinner,
  Stack,
  Text,
} from "@forge/react";
import { makeInvoke } from "@forge/bridge";
import { runNotice } from "../domain/history";
import type { RunResult, RunView, ScenarioRow } from "../domain/panel";
import type { PanelDefs } from "../shared/panel";
import { ExampleBody, Finding, Scenarios } from "./check";
import {
  day,
  LiveNote,
  SampleNote,
  StatusLozenge,
  VerdictCard,
} from "./evidence";

const invoke = makeInvoke<PanelDefs>();

/** The row that was selected: its run key, and its date for the title while the check loads. */
export interface RunTarget {
  runKey: string;
  at: number;
}

const Notice = ({ run }: { run: RunView }) => {
  const notice = runNotice(run, day(run.at), run.check.prompt);
  return (
    <SectionMessage appearance="information" title={notice.title}>
      <Text>{notice.body}</Text>
    </SectionMessage>
  );
};

const Origin = ({ run }: { run: RunView }) => {
  const links = [run.pullRequest, run.build].filter(
    (l): l is { text: string; href: string | null } => l !== null,
  );
  if (links.length === 0) return null;
  return (
    <Inline space="space.100" alignBlock="baseline" shouldWrap>
      {links.map((l) =>
        l.href ? (
          <Link key={l.text} href={l.href} openNewTab>
            {l.text}
          </Link>
        ) : (
          <Text key={l.text}>{l.text}</Text>
        ),
      )}
    </Inline>
  );
};

/** The check in the panel's order: what it is, the finding and Not measured, then the full table. */
const Evidence = ({
  run,
  onExample,
}: {
  run: RunView;
  onExample: (row: ScenarioRow) => void;
}) => (
  <Stack space="space.250">
    <VerdictCard status={run.status}>
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <StatusLozenge status={run.status} />
          <Text weight="semibold">{`${run.check.fromModel} → ${run.check.toModel}`}</Text>
        </Inline>
        <Text size="small">
          {[run.check.prompt, run.check.scope, `Checked ${day(run.at)}`]
            .filter(Boolean)
            .join(" · ")}
        </Text>
        <Origin run={run} />
        <Text>{run.headline}</Text>
      </Stack>
      <Finding check={run.check} />
    </VerdictCard>
    <Scenarios check={run.check} onExample={onExample} />
  </Stack>
);

const NotShown = ({
  error,
}: {
  error: Exclude<RunResult, { ok: true }>["error"];
}) => {
  if (error === "no-access")
    return (
      <Text>
        You can't view this work item, so Modelpin can't show anything here. Ask
        a space admin for access if you need it.
      </Text>
    );
  if (error === "not-found")
    return (
      <SectionMessage appearance="warning" title="Results not available">
        <Text>
          Modelpin doesn't have this check's results, so they can't be shown.
          Reload the work item to see the current run history.
        </Text>
      </SectionMessage>
    );
  return (
    <SectionMessage appearance="error" title="Couldn't load this check">
      <Text>
        Modelpin couldn't load this check's results, so they can't be shown.
        Select Close, then open this check again. If it keeps happening, tell a
        Jira admin.
      </Text>
    </SectionMessage>
  );
};

export const RunModal = ({
  target,
  onClose,
  decide = null,
}: {
  target: RunTarget;
  onClose: () => void;
  /** The context box's Record decision (C3, F7), offered once the latest check's evidence is on screen. */
  decide?: { label: string; onSelect: () => void } | null;
}) => {
  const [result, setResult] = useState<RunResult | null>(null);
  const [example, setExample] = useState<ScenarioRow | null>(null);
  useEffect(() => {
    let live = true;
    invoke("getRun", { runKey: target.runKey })
      .then((next) => {
        if (live) setResult(next);
      })
      .catch(() => {
        if (live) setResult({ ok: false, error: "failed" });
      });
    return () => {
      live = false;
    };
  }, [target.runKey]);
  const run = result?.ok ? result.run : null;
  return (
    <Modal onClose={onClose} width="x-large">
      <ModalHeader>
        <ModalTitle>
          {example ? `Example: ${example.id}` : `Check of ${day(target.at)}`}
        </ModalTitle>
      </ModalHeader>
      <ModalBody>
        {!result ? (
          <Spinner label="Loading this check" />
        ) : !run ? (
          <NotShown
            error={(result as Exclude<RunResult, { ok: true }>).error}
          />
        ) : (
          <Stack space="space.250">
            <SampleNote sample={run.sample} releases={false} />
            <LiveNote live={run.live} />
            {/* The latest check needs no notice: the title, the verdict and its line already say which check it is
                (design review, 11 Nov 2026; audit 21 Nov, E-06). An earlier check, or one no longer tracked, keeps it. */}
            {(!run.latest || run.stoppedTracking) && <Notice run={run} />}
            {example ? (
              <ExampleBody row={example} check={run.check} />
            ) : (
              <Evidence run={run} onExample={setExample} />
            )}
          </Stack>
        )}
      </ModalBody>
      <ModalFooter>
        {example && (
          <Button onClick={() => setExample(null)}>Back to the check</Button>
        )}
        {/* Only on the check itself, once it has loaded: nobody decides on evidence that isn't on screen. */}
        {decide && run && !example ? (
          <>
            <Button appearance="subtle" onClick={onClose}>
              Close
            </Button>
            <Button appearance="primary" onClick={decide.onSelect}>
              {decide.label}
            </Button>
          </>
        ) : (
          <Button appearance="primary" onClick={onClose}>
            Close
          </Button>
        )}
      </ModalFooter>
    </Modal>
  );
};
