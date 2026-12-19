// The Retiring models tab (docs/DESIGN_SPEC.md 4.1) and the sample data controls (4.4), on the global page
// "Modelpin". Everything shown comes from the `resolver` function: rows are limited server-side to work items the
// viewer can browse, and loading or removing the sample is checked against Administer Jira on every call.

import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  Box,
  Button,
  DynamicTable,
  Heading,
  Inline,
  Label,
  Link,
  LinkButton,
  LoadingButton,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  SectionMessage,
  Spinner,
  Stack,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  Toggle,
  User,
  xcss,
} from "@forge/react";
import { makeInvoke, showFlag } from "@forge/bridge";
import { stoppedOutcome } from "../domain/added-copy";
import { softBreaks } from "../domain/copy";
import type { RetiringRow, RetiringView } from "../domain/retiring";
import { foldUnlisted } from "../domain/unlisted";
import type { SampleResult } from "../domain/sample";
import type { PageDefs, SampleStatus, SampleTarget } from "../shared/page";
import type { Refusal } from "../shared/setup";
import { AddedMessage, AddModel, type AddOutcome } from "./added";
import {
  liveStartNote,
  START_INTRO,
  START_OTHER,
  startModel,
  startProgress,
  startSteps,
  type StartProgress,
  type LiveStartState,
} from "../domain/start-copy";
import { DecisionTag, MonthGridView } from "./grid";
import { DateCheck } from "./datecheck";
import type { DateCheckSummary } from "../domain/datecheck-copy";
import { AskAssistant } from "./assistant";
import { LiveCheck, LiveDemoData, prefetchLive } from "./live";
import { localToday, StatusLozenge } from "./evidence";

const invoke = makeInvoke<PageDefs>();

type Problem = { title: string; body: string } | null;

const FAILED_LOAD: Problem = {
  title: "Sample didn't load",
  body: "Modelpin couldn't finish loading the sample, so some sample data may be missing. Remove sample data in Setup, then load it again.",
};

/** Opening the dialog only checks whether the sample is there, so a failure then has loaded nothing. */
const FAILED_CHECK: Problem = {
  title: "Couldn't check sample",
  body: "Modelpin couldn't tell whether the sample is already loaded, so nothing was loaded. Select Load sample again.",
};

function sampleProblem(
  result: SampleResult | Refusal,
  otherwise: Problem = FAILED_LOAD,
): Problem {
  if (result.ok) return null;
  switch (result.error) {
    case "no-space":
      return {
        title: "No space for sample",
        body: "You can't create work items in that space with that work type, so the sample can't load there. Choose another default space in Setup, then load the sample again.",
      };
    case "not-admin":
      return {
        title: "Jira admin access needed",
        body: "Only Jira admins can load or remove sample data, and Jira didn't confirm you're one, so nothing changed. Ask a Jira admin to load or remove it.",
      };
    case "not-created":
      return {
        title: "Couldn't create the work items",
        body: "Jira didn't let Modelpin create a work item in that space, so the sample didn't load and nothing was left behind. Choose another default space in Setup, step 4, then load the sample again.",
      };
    case "in-progress":
      return {
        title: "Sample is busy",
        body: "The sample is already being loaded or removed, maybe in another tab, so nothing changed. Wait a moment, then reload the page.",
      };
    case "already-loaded":
      return {
        title: "Sample already loaded",
        body: "The sample is already on this site, so nothing new was loaded. Open or remove it in Setup, step 6 Sample data.",
      };
    default:
      return otherwise;
  }
}

/**
 * Load sample: names where it goes first, then runs the steps in turn and links the [Sample] work item. Without
 * `onChangeSpace` (in Setup, where step 4 is on the same tab) the dialog says where to change the space instead of
 * offering a button that could only close it.
 */
export const LoadSample = ({
  onLoaded,
  onChangeSpace,
  primary = true,
}: {
  onLoaded: (issueKey: string | null) => void;
  onChangeSpace?: () => void;
  primary?: boolean;
}) => {
  const [confirm, setConfirm] = useState<SampleTarget | "none" | null>(null);
  const [opening, setOpening] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem>(null);
  // A second click can land before the button re-renders as loading; the server's claim stops it too.
  const loading = useRef(false);

  const open = useCallback(async () => {
    setOpening(true);
    setProblem(null);
    try {
      const result = await invoke("getSample");
      if (!result.ok)
        setProblem(sampleProblem(result as Refusal, FAILED_CHECK));
      else if (result.status.loaded) onLoaded(result.status.issueKey);
      else setConfirm(result.target ?? "none");
    } catch {
      setProblem(FAILED_CHECK);
    } finally {
      setOpening(false);
    }
  }, [onLoaded]);

  const load = useCallback(
    async (target: SampleTarget) => {
      if (loading.current) return;
      loading.current = true;
      setProblem(null);
      try {
        let result: SampleResult | Refusal = { ok: false, error: "failed" };
        // The resolver says how many steps there are, so the page never runs short of a changed loader.
        let total = 5;
        for (let step = 1; step <= total; step += 1) {
          setProgress(`Loading sample (${step} of ${total})`);
          result = await invoke("loadSample", {
            step,
            projectKey: target.projectKey,
            issueTypeId: target.issueTypeId,
          });
          if (!result.ok) break;
          total = result.total;
        }
        setProgress(null);
        if (result.ok) {
          setConfirm(null);
          const open = result.issueKey
            ? `Open ${result.issueKey}, then select View evidence in the Model migration box on the right.`
            : "Open the [Sample] work item, then select View evidence in the Model migration box on the right.";
          // Jira can refuse the releases (for example where the space has releases turned off): the sample still
          // loads, with its example plan, and says Move isn't offered.
          showFlag({
            id: `modelpin-sample-${Date.now()}`,
            type: result.plan === "example" ? "warning" : "success",
            title: "Sample loaded",
            description:
              result.plan === "example"
                ? `Jira didn't let Modelpin set up the sample's releases in ${target.projectKey}, so the sample uses an example release plan and Move isn't offered. ${open}`
                : open,
            // A warning stays until it's dismissed; Setup, step 6 also keeps saying it.
            isAutoDismiss: result.plan !== "example",
          });
          onLoaded(result.issueKey);
        } else setProblem(sampleProblem(result));
      } catch {
        setProgress(null);
        setProblem(FAILED_LOAD);
      } finally {
        loading.current = false;
      }
    },
    [onLoaded],
  );

  return (
    <Stack space="space.100">
      <Inline>
        <LoadingButton
          appearance={primary ? "primary" : "default"}
          isLoading={opening}
          onClick={() => void open()}
        >
          Load sample
        </LoadingButton>
      </Inline>
      {problem && !confirm && (
        <SectionMessage appearance="error" title={problem.title}>
          <Text>{problem.body}</Text>
        </SectionMessage>
      )}
      <ModalTransition>
        {confirm && (
          <Modal onClose={() => !progress && setConfirm(null)}>
            <ModalHeader>
              <ModalTitle>
                {confirm === "none"
                  ? "No space for sample"
                  : "Load sample data?"}
              </ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Stack space="space.150">
                {confirm === "none" ? (
                  <Text>
                    Modelpin found no space where you can create work items, so
                    the sample can't load. Create a space or get permission to
                    create work items in one, then load the sample again.
                  </Text>
                ) : (
                  <>
                    <Text>
                      {`Modelpin adds sample results and creates 2 ${confirm.issueTypeName} work items in ${confirm.projectName} (${confirm.projectKey}), each starting with [Sample]. If Jira allows, it also creates 2 releases there, [Sample] v2.3 and [Sample] v2.4, so you can try Move. If the space's Releases feature is off, Modelpin turns it on first. Remove all of this any time in Setup, step 6 Sample data. That also turns Releases off again if Modelpin turned it on and no release is left.`}
                    </Text>
                    <Text>
                      The results are real Modelpin runs recorded for a demo
                      support bot; the releases and the switch work item are
                      examples.
                    </Text>
                    {!onChangeSpace && (
                      <Text>
                        To use another space, cancel and change the default
                        space in step 4.
                      </Text>
                    )}
                  </>
                )}
                {progress && (
                  <Inline space="space.100" alignBlock="center">
                    <Spinner size="small" label={progress} />
                    <Text>{progress}</Text>
                  </Inline>
                )}
                {problem && (
                  <SectionMessage appearance="error" title={problem.title}>
                    <Text>{problem.body}</Text>
                  </SectionMessage>
                )}
              </Stack>
            </ModalBody>
            <ModalFooter>
              {confirm !== "none" && onChangeSpace && (
                <Button
                  appearance="subtle"
                  isDisabled={!!progress}
                  onClick={() => {
                    setConfirm(null);
                    onChangeSpace?.();
                  }}
                >
                  Change space
                </Button>
              )}
              <Button
                appearance="subtle"
                isDisabled={!!progress}
                onClick={() => setConfirm(null)}
              >
                Cancel
              </Button>
              {confirm !== "none" && (
                <LoadingButton
                  appearance="primary"
                  isLoading={!!progress}
                  onClick={() => void load(confirm)}
                >
                  Load sample
                </LoadingButton>
              )}
            </ModalFooter>
          </Modal>
        )}
      </ModalTransition>
    </Stack>
  );
};

/**
 * Setup's "Sample data" step: load it, open it, or remove it. `sampleVersion` changes whenever either tab loads or
 * removes the sample, and `onChanged` reports this step's own changes, so both tabs stay current without a reload.
 */
export const SampleData = ({
  sampleVersion,
  onChanged,
}: {
  sampleVersion: number;
  onChanged: () => void;
}) => {
  const [status, setStatus] = useState<SampleStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  // A failed removal keeps the dialog open, so its message shows inside it; a partial one closes it and warns below.
  const [removeError, setRemoveError] = useState(false);
  const [problem, setProblem] = useState<Problem>(null);

  const refresh = useCallback(async () => {
    try {
      const result = await invoke("getSample");
      if (result.ok) {
        setStatus(result.status);
        setFailed(false);
      } else setFailed(true);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh, sampleVersion]);

  const remove = useCallback(async () => {
    setRemoving(true);
    setRemoveError(false);
    setProblem(null);
    try {
      const first = await invoke("removeSample", { step: 1 });
      // Already removed, for example in another tab: nothing is left to remove, so this tab just catches up.
      if (!first.ok && first.error === "not-loaded") {
        setConfirmRemove(false);
        onChanged();
        return;
      }
      if (!first.ok) throw new Error("remove step 1");
      const second = await invoke("removeSample", { step: 2 });
      if (!second.ok) throw new Error("remove step 2");
      setConfirmRemove(false);
      const kept = first.kept ?? [];
      const keptReleases = first.keptReleases ?? [];
      const leftOn = first.releasesLeftOn
        ? ` Jira didn't let Modelpin turn Releases off again in ${first.releasesLeftOn}; turn them off in the space's Space settings, Features, if you want.`
        : "";
      if (kept.length > 0)
        setProblem({
          title: "Some work items stayed",
          body: `Modelpin didn't delete ${kept.join(" and ")}: Jira refused, or someone changed ${kept.length === 1 ? "it" : "them"} (a new subtask or summary), so ${kept.length === 1 ? "it's" : "they're"} still there. Check ${kept.length === 1 ? "it" : "them"} and delete by hand if you want.${keptReleases.length > 0 ? ` The ${keptReleases.length === 1 ? "release" : "releases"} ${keptReleases.join(" and ")} stayed too.` : ""} The rest of the sample is removed.${leftOn}`,
        });
      else if (keptReleases.length > 0)
        setProblem({
          title:
            keptReleases.length === 1
              ? "A sample release stayed"
              : "Both sample releases stayed",
          body: `Modelpin didn't delete ${keptReleases.join(" and ")}: other work items use ${keptReleases.length === 1 ? "it" : "them"}, someone renamed ${keptReleases.length === 1 ? "it" : "them"} or edited the description, or Jira refused. Find ${keptReleases.length === 1 ? "it" : "them"} in the space's releases and delete by hand if you want; the rest of the sample is removed.`,
        });
      else if (leftOn)
        setProblem({
          title: "Releases stayed on",
          body: `Modelpin removed the sample.${leftOn}`,
        });
      else
        showFlag({
          id: `modelpin-sample-removed-${Date.now()}`,
          type: "success",
          title: "Sample data removed",
          description:
            "Modelpin deleted the sample results, the [Sample] work items and any [Sample] releases the sample created.",
          isAutoDismiss: true,
        });
      onChanged();
    } catch {
      setRemoveError(true);
    } finally {
      setRemoving(false);
    }
  }, [onChanged]);

  if (failed)
    return (
      <SectionMessage appearance="error" title="Couldn't load sample status">
        <Text>
          Modelpin couldn't tell whether the sample is loaded, so you can't load
          or remove it here. Reload the page.
        </Text>
      </SectionMessage>
    );
  if (!status) return <Spinner label="Loading sample status" delay={1000} />;
  return (
    <Stack space="space.150">
      <Text>
        Adds two [Sample] work items, one with two real checks recorded for a
        demo support bot, and, if Jira allows, two [Sample] releases to try
        Move on.
      </Text>
      {status.loaded ? (
        <Stack space="space.050">
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Text>Sample data is loaded.</Text>
            {status.issueKey && (
              <Link
                href={`/browse/${status.issueKey}`}
              >{`Open ${status.issueKey}`}</Link>
            )}
          </Inline>
          {status.plan === "example" && (
            <Text size="small">
              It uses an example release plan, so Move isn't offered. To try
              Move, remove the sample and load it into another space.
            </Text>
          )}
        </Stack>
      ) : status.partial ? (
        <Text>
          A sample load stopped partway, so the sample is incomplete. Select
          Remove sample data, then load the sample again.
        </Text>
      ) : (
        <LoadSample primary={false} onLoaded={onChanged} />
      )}
      {(status.loaded || status.partial) && (
        <Inline>
          <Button
            appearance="default"
            onClick={() => {
              setRemoveError(false);
              setConfirmRemove(true);
            }}
          >
            Remove sample data
          </Button>
        </Inline>
      )}
      {problem && (
        <SectionMessage appearance="warning" title={problem.title}>
          <Text>{problem.body}</Text>
        </SectionMessage>
      )}
      <LiveDemoData onChanged={onChanged} />
      <ModalTransition>
        {confirmRemove && (
          <Modal onClose={() => !removing && setConfirmRemove(false)}>
            <ModalHeader>
              <ModalTitle>Remove sample data?</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Stack space="space.150">
                <Text>
                  This deletes the sample results, the two [Sample] work items
                  and the [Sample] releases the sample created, unless other
                  work items use them. Your own results, work items and releases
                  stay.
                </Text>
                {removeError && (
                  <SectionMessage
                    appearance="error"
                    title="Sample not fully removed"
                  >
                    <Text>
                      Modelpin couldn't finish removing the sample, so some of
                      it may still be here. Select Remove sample data again.
                    </Text>
                  </SectionMessage>
                )}
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button
                appearance="subtle"
                isDisabled={removing}
                onClick={() => setConfirmRemove(false)}
              >
                Cancel
              </Button>
              <LoadingButton
                appearance="danger"
                isLoading={removing}
                onClick={() => void remove()}
              >
                Remove sample data
              </LoadingButton>
            </ModalFooter>
          </Modal>
        )}
      </ModalTransition>
    </Stack>
  );
};

const ModelCell = ({ row }: { row: RetiringRow }) => (
  <Stack space="space.050">
    <Text weight="semibold">{softBreaks(row.model)}</Text>
    <Inline space="space.050" alignBlock="center" shouldWrap>
      <Lozenge appearance={row.status.appearance}>{row.status.text}</Lozenge>
      {/* Where a row comes from is a grey tag, so it never reads as a check's status (audit 21 Nov, E-05). */}
      {row.sample && <Lozenge>Sample</Lozenge>}
      {row.origin === "live" && <Lozenge>Live demo</Lozenge>}
      {row.origin === "scan" && <Lozenge>Repository scan</Lozenge>}
    </Inline>
    {row.successor && <Text size="small">{`Successor: ${row.successor}`}</Text>}
  </Stack>
);

const RetiresCell = ({ row }: { row: RetiringRow }) => (
  <Stack space="space.050">
    <Text>{row.retires ?? row.left}</Text>
    {row.retires && <Text size="small">{row.left}</Text>}
    {row.retiresNote && <Text size="small">{row.retiresNote}</Text>}
    {row.vendorPage && (
      <Link href={row.vendorPage.href} openNewTab>
        {row.vendorPage.text}
      </Link>
    )}
  </Stack>
);

const OwnerCell = ({ row }: { row: RetiringRow }) =>
  row.owner ? (
    <Stack space="space.050">
      <User accountId={row.owner.accountId} />
      <Text size="small">{row.owner.source}</Text>
    </Stack>
  ) : (
    <Text>{row.ownerNote ?? "No component or space lead found"}</Text>
  );

/** Release risk is inferred, so the release always comes with the releases it was read from. */
const MustShipCell = ({ row }: { row: RetiringRow }) => (
  <Stack space="space.050">
    <Text>{row.mustShip}</Text>
    {row.mustShipSource && <Text size="small">{row.mustShipSource}</Text>}
    {row.late && (
      <Stack space="space.050">
        <Inline>
          <Lozenge appearance="removed">Planned after retirement</Lozenge>
        </Inline>
        <Text size="small">{row.late.text}</Text>
        <Text size="small">{row.late.source}</Text>
      </Stack>
    )}
  </Stack>
);

const WorkItemCell = ({ row }: { row: RetiringRow }) =>
  row.workItem ? (
    <Stack space="space.050">
      <Link href={`/browse/${row.workItem}`}>{row.workItem}</Link>
      <StatusLozenge status={row.outcome} />
      {row.decision && <DecisionTag decision={row.decision} />}
    </Stack>
  ) : (
    <Text>No work item yet</Text>
  );

/** An added model's row offers Stop tracking to an admin (overnight 19 Nov 2026: one couldn't be removed). */
const RepositoryCell = ({
  row,
  onStop,
  stopping,
}: {
  row: RetiringRow;
  onStop: ((row: RetiringRow) => void) | null;
  stopping: boolean;
}) =>
  row.addedSpace && onStop && !row.resolved ? (
    <Stack space="space.050">
      <Text>{softBreaks(row.repository)}</Text>
      <Inline>
        <Button
          appearance="subtle"
          spacing="compact"
          isDisabled={stopping}
          onClick={() => onStop(row)}
        >
          Stop tracking
        </Button>
      </Inline>
    </Stack>
  ) : (
    softBreaks(row.repository)
  );

// Column widths in percent, so a long model ID can't squeeze "Must ship in" to one word a line or push Owner and
// Work item off the right edge on a laptop (seen at 1188-1298 px, Gate 2, 14 Nov 2026).
const Table = ({
  rows,
  onStop,
  stopping,
}: {
  rows: RetiringRow[];
  onStop: ((row: RetiringRow) => void) | null;
  stopping: boolean;
}) => (
  <DynamicTable
    label="Models Modelpin tracks"
    head={{
      cells: [
        { key: "model", content: "Model", width: 25 },
        { key: "repo", content: "Repository", width: 14 },
        { key: "retires", content: "Retires", width: 17 },
        { key: "ship", content: "Must ship in", width: 16 },
        { key: "owner", content: "Owner", width: 14 },
        { key: "item", content: "Work item", width: 14 },
      ],
    }}
    rows={rows.map((row) => ({
      key: `${row.model}|${row.repository}|${row.addedSpace ?? ""}|${row.workItem ?? ""}|${row.sample}`,
      cells: [
        { key: "model", content: <ModelCell row={row} /> },
        {
          key: "repo",
          content: (
            <RepositoryCell row={row} onStop={onStop} stopping={stopping} />
          ),
        },
        { key: "retires", content: <RetiresCell row={row} /> },
        { key: "ship", content: <MustShipCell row={row} /> },
        { key: "owner", content: <OwnerCell row={row} /> },
        { key: "item", content: <WorkItemCell row={row} /> },
      ],
    }))}
  />
);

/**
 * The empty tab's first screen for a Jira admin (3.22.0; C3, F3): three ways in, numbered, each with its button. The
 * live check's button opens the Live check section's own dialog (enabled once that section says it can start one),
 * Add gpt-4o adds the first suggestion under Add a model, and Load sample is the sample's own button.
 */
const StartHere = ({
  liveState,
  onRunLive,
  onAdded,
  onSampleLoaded,
  onChangeSpace,
  progress = null,
}: {
  liveState: LiveStartState;
  onRunLive: () => void;
  onAdded: (answer: { outcome: AddOutcome; typed: string }) => void;
  onSampleLoaded: (issueKey: string | null) => void;
  onChangeSpace: () => void;
  /** Once the tab tracks something: which steps are done (start-copy.ts, startProgress). Null on the empty tab. */
  progress?: StartProgress | null;
}) => {
  const [adding, setAdding] = useState(false);
  // Set at once, so a second click before the button re-renders as loading doesn't add twice (as in AddModel).
  const busy = useRef(false);
  const add = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setAdding(true);
    const typed = startModel(localToday()).id;
    try {
      const outcome = await invoke("addModel", {
        model: typed,
        today: localToday(),
      });
      onAdded({ outcome, typed });
    } catch {
      onAdded({ outcome: { ok: false, error: "failed" }, typed });
    } finally {
      busy.current = false;
      setAdding(false);
    }
  }, [onAdded]);
  const [live, track, sample] = startSteps(localToday());
  const note = liveStartNote(liveState);
  const buttons = [
    <Button
      key="live"
      appearance={progress ? "default" : "primary"}
      isDisabled={liveState !== "ready"}
      onClick={onRunLive}
    >
      Run a live check
    </Button>,
    <LoadingButton key="add" isLoading={adding} onClick={() => void add()}>
      {`Add ${startModel(localToday()).id}`}
    </LoadingButton>,
    <LoadSample
      key="sample"
      onLoaded={onSampleLoaded}
      onChangeSpace={onChangeSpace}
      primary={false}
    />,
  ];
  // Once something is tracked, the steps stay as a short list under the grid: a done step shows its work item, a
  // step still to do keeps its button (3.23.0).
  if (progress) {
    const done = [progress.live, progress.track, progress.sample];
    return (
      <Stack space="space.100">
        <Heading as="h3" size="xsmall">
          Your first three steps
        </Heading>
        {[live, track, sample].map((step, i) => (
          <Inline
            key={step.title}
            space="space.100"
            alignBlock="center"
            shouldWrap
          >
            <Text>{step.title}</Text>
            {done[i]!.done ? (
              <Inline space="space.050" alignBlock="center">
                <Lozenge appearance="success">Done</Lozenge>
                {done[i]!.key && (
                  <Link href={`/browse/${done[i]!.key}`}>{done[i]!.key}</Link>
                )}
              </Inline>
            ) : (
              buttons[i]
            )}
          </Inline>
        ))}
        {!progress.live.done && note && <Text size="small">{note}</Text>}
      </Stack>
    );
  }
  return (
    <Stack space="space.200">
      <Stack space="space.050">
        <Heading as="h2" size="small">
          No models tracked yet
        </Heading>
        <Text>{START_INTRO}</Text>
      </Stack>
      {/* Three cards side by side, one primary button among them (design pass, 6 Dec 2026, C5). */}
      <Inline space="space.200" alignBlock="stretch">
        {[live, track, sample].map((step, i) => (
          <Box key={step.title} xcss={startCardStyle}>
            <Stack space="space.100">
              <Heading as="h3" size="xsmall">
                {step.title}
              </Heading>
              <Text size="small">{step.body}</Text>
              <Inline>{buttons[i]}</Inline>
              {i === 0 && note && <Text size="small">{note}</Text>}
            </Stack>
          </Box>
        ))}
      </Inline>
      <Text size="small">{START_OTHER}</Text>
    </Stack>
  );
};

/** One of the empty tab's three first steps: three equal columns (flexGrow with no base width), bordered like Setup's
 *  steps (page.tsx, stepStyle). */
const startCardStyle = xcss({
  flexGrow: 1,
  width: "0px",
  padding: "space.200",
  borderColor: "color.border",
  borderWidth: "border.width",
  borderStyle: "solid",
  borderRadius: "radius.medium",
});

/** The page's tabs, in order (design pass, 10 Dec 2026). Setup's index is the page's too (page.tsx). */
export const TAB = { retiring: 0, live: 1, all: 2, setup: 3 } as const;

/** A tab panel is a flex item: without these it grows to its widest child (a snippet), and the page scrolls sideways. */
const panelStyle = xcss({
  width: "100%",
  maxWidth: "100%",
  minWidth: "0px",
  paddingBlockStart: "space.200",
});

/**
 * The page's four tabs, one job each (design pass, 10 Dec 2026; the 10 Dec review: "the admin page is mostly
 * paragraphs", one primary action per state): Retiring models (the grid, its one primary action, Add a model and the
 * sample), Live check and scan, All models (the table) and Setup. Until 3.33.0 the first three were one long page.
 * One component holds the state they share, so a live check's work item, an added model or the sample shows on the
 * others at once; every panel stays mounted, so a running live check keeps polling while another tab is open.
 */
export const RetiringTabs = ({
  tab,
  onTab,
  setup,
  onOpenSetup,
  sampleVersion,
  onSampleChanged,
}: {
  tab: number;
  onTab: (index: number) => void;
  /** The Setup tab's content (page.tsx). */
  setup: React.ReactNode;
  onOpenSetup: () => void;
  sampleVersion: number;
  onSampleChanged: () => void;
}) => {
  const [result, setResult] = useState<{
    view: RetiringView;
    isAdmin: boolean;
    sample: SampleStatus;
    dateCheck: DateCheckSummary | null;
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const [showResolved, setShowResolved] = useState(false);
  const [showUnlisted, setShowUnlisted] = useState(false);
  const [opened, setOpened] = useState<string | null>(null);
  // The empty tab's three ways in (StartHere): its Run a live check opens the Live check and scan tab and the live
  // check's own dialog, and its Add gpt-4o answers at the top of the tab, where the grid then appears.
  const [liveOpen, setLiveOpen] = useState(0);
  const [liveState, setLiveState] = useState<LiveStartState>("loading");
  const [quickAdded, setQuickAdded] = useState<{
    outcome: AddOutcome;
    typed: string;
  } | null>(null);

  const load = useCallback(async (resolved: boolean) => {
    try {
      const answer = await invoke("getRetiring", {
        today: localToday(),
        // So a decision's day in the grid is the viewer's, as the work item's box shows it.
        utcOffset: new Date().getTimezoneOffset(),
        showResolved: resolved,
      });
      if (answer.ok) {
        setResult({
          view: answer.view,
          isAdmin: answer.isAdmin,
          sample: answer.sample,
          dateCheck: answer.dateCheck ?? null,
        });
        setFailed(false);
        return answer;
      }
      setFailed(true);
    } catch {
      setFailed(true);
    }
    return null;
  }, []);

  // The list's rows come from a stored query that can lag a write by some seconds, while the sample's own record
  // doesn't: right after Load sample or Remove sample data the grid could keep its old rows (Golden Set's author,
  // 7 Dec 2026: "None in these months" for about 10 s after "Sample loaded"). So after either, the tab reads again
  // until the rows agree with that record, every 1.5 s, at most 8 times, and says it's updating meanwhile.
  const [settling, setSettling] = useState<"loaded" | "removed" | null>(null);
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async (tries: number) => {
      const answer = await load(showResolved);
      if (stopped) return;
      const agrees =
        !answer ||
        answer.sample.loaded ===
          answer.view.rows.some((row: RetiringRow) => row.sample);
      if (sampleVersion === 0 || agrees || tries >= 8) {
        setSettling(null);
        return;
      }
      setSettling(answer.sample.loaded ? "loaded" : "removed");
      timer = setTimeout(() => void read(tries + 1), 1500);
    };
    void read(1);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [load, showResolved, sampleVersion]);
  // The live check's first read starts now too, not once this tab's read has returned (LiveCheck mounts after it).
  useEffect(() => prefetchLive(), []);

  const loaded = useCallback(
    (issueKey: string | null) => {
      setOpened(issueKey);
      onSampleChanged();
    },
    [onSampleChanged],
  );
  // A live check's work item and evidence change the table as they arrive.
  const liveChanged = useCallback(() => {
    void load(showResolved);
  }, [load, showResolved]);
  const runLive = useCallback(() => {
    onTab(TAB.live);
    setLiveOpen((n) => n + 1);
  }, [onTab]);

  // Stop tracking an added model: one request at a time, then the table reloads under its message.
  const [stopped, setStopped] = useState<ReturnType<
    typeof stoppedOutcome
  > | null>(null);
  const [stopping, setStopping] = useState(false);
  const stopBusy = useRef(false);
  const stop = useCallback(
    async (row: RetiringRow) => {
      if (stopBusy.current || !row.addedSpace) return;
      stopBusy.current = true;
      setStopping(true);
      try {
        const answer = await invoke("stopTracking", {
          model: row.model,
          space: row.addedSpace,
        });
        setStopped(stoppedOutcome(answer));
        if (answer.ok) void load(showResolved);
      } catch {
        setStopped(stoppedOutcome({ ok: false, error: "failed" }));
      } finally {
        stopBusy.current = false;
        setStopping(false);
      }
    },
    [load, showResolved],
  );

  const panels = ((): [React.ReactNode, React.ReactNode, React.ReactNode] => {
    // Only a failed first read replaces the tabs' content: a failed reload keeps what's shown, so a running live
    // check and its polling stay mounted (audit 16 Nov 2026, D4-4), and the next reload that works clears the warning.
    if (failed && !result) {
      const problem = (
        <SectionMessage appearance="error" title="Couldn't load models">
          <Text>
            Modelpin couldn't load its results, so this list can't show the
            models or their retirement dates. Reload the page. If it keeps
            happening, tell a Jira admin.
          </Text>
        </SectionMessage>
      );
      return [problem, problem, problem];
    }
    if (!result) {
      const wait = <Spinner label="Loading retiring models" delay={1000} />;
      return [wait, wait, wait];
    }
    const { view, isAdmin } = result;
    const empty = view.rows.length === 0 && view.hiddenResolved === 0;
    // The three steps, once one or two are done, under the grid (3.23.0).
    const progress = isAdmin ? startProgress(view.rows, result.sample) : null;
    const onQuickAdded = (answer: { outcome: AddOutcome; typed: string }) => {
      setQuickAdded(answer);
      if (answer.outcome.ok) liveChanged();
    };
    const folded = foldUnlisted(view.rows, showUnlisted);

    // Only while the sample is still loaded: after Remove sample data in Setup the link would point at nothing.
    const openSample = opened && result.sample.loaded && (
      <SectionMessage appearance="success" title="Sample loaded">
        <Stack space="space.100">
          <Text>{`Open ${opened}, then select View evidence in the Model migration box on the right.`}</Text>
          <Inline>
            <LinkButton appearance="primary" href={`/browse/${opened}`}>
              {`Open ${opened}`}
            </LinkButton>
          </Inline>
        </Stack>
      </SectionMessage>
    );

    const retiring = (
      <Stack space="space.400">
        {openSample}
        {settling && (
          <Text size="small">
            {settling === "loaded"
              ? "Adding the sample to this list. It takes a few seconds."
              : "Removing the sample from this list. It takes a few seconds."}
          </Text>
        )}
        {quickAdded && (
          <AddedMessage outcome={quickAdded.outcome} typed={quickAdded.typed} />
        )}
        {failed && (
          <SectionMessage
            appearance="warning"
            title="Couldn't refresh the models"
          >
            <Text>
              Modelpin couldn't load the latest results, so this list may be out
              of date. Reload the page to try again.
            </Text>
          </SectionMessage>
        )}
        {/* Release B (C-03, layout A): with a dated model, the first screen is the grid of months, whose sentence
        replaces the summary. */}
        {view.grid ? (
          <Stack space="space.200">
            <MonthGridView grid={view.grid} />
            {/* C3, F4: on a new space the grid shows no release; the sample, below, shows a switch planned against
            two, with Move. */}
            {isAdmin && !result.sample.loaded && view.grid.releaseHint && (
              <Inline space="space.100" alignBlock="center" shouldWrap>
                <Text size="small">{view.grid.releaseHint}</Text>
                <LoadSample
                  onLoaded={loaded}
                  onChangeSpace={onOpenSetup}
                  primary={false}
                />
              </Inline>
            )}
            {/* Release C (C-06): the dates are checked every day, and an admin can check them now. */}
            <DateCheck
              last={result.dateCheck}
              isAdmin={isAdmin}
              onChecked={liveChanged}
            />
          </Stack>
        ) : empty && isAdmin ? (
          // A first-time admin's first screen: three ways in, each with its button (3.22.0).
          <StartHere
            liveState={liveState}
            onRunLive={runLive}
            onAdded={onQuickAdded}
            onSampleLoaded={loaded}
            onChangeSpace={onOpenSetup}
          />
        ) : empty ? (
          <Heading as="h2" size="small">
            No models tracked yet
          </Heading>
        ) : (
          view.summary && <Text>{view.summary}</Text>
        )}
        {progress && (
          <StartHere
            liveState={liveState}
            onRunLive={runLive}
            onAdded={onQuickAdded}
            onSampleLoaded={loaded}
            onChangeSpace={onOpenSetup}
            progress={progress}
          />
        )}
        {empty && !isAdmin && (
          <Text>
            No pipeline has sent results yet. Ask a Jira admin to run a live
            check, load sample data or connect a pipeline.
          </Text>
        )}
        {/* Release B (C-02): a model the team calls, tracked by its date with no pipeline (domain/added.ts). It
        stays on this tab, under the grid it adds a row to. */}
        {isAdmin && (
          <AddModel
            onAdded={() => {
              // A stop message on All models would contradict a model that's listed again, and the empty tab's
              // answer at the top is out of date.
              setStopped(null);
              setQuickAdded(null);
              liveChanged();
            }}
          />
        )}
        {isAdmin && !result.sample.loaded && (
          <Stack space="space.100">
            <Heading as="h2" size="small">
              Sample: one model switch, from retirement date to decision
            </Heading>
            <Text>
              Recorded Modelpin results for a demo repository, with two [Sample]
              work items and example releases to explore. Nothing runs.
            </Text>
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <LoadSample
                onLoaded={loaded}
                onChangeSpace={onOpenSetup}
                primary={false}
              />
              {empty && <Button onClick={onOpenSetup}>Set up CI</Button>}
            </Inline>
          </Stack>
        )}
      </Stack>
    );

    const live = isAdmin ? (
      <LiveCheck
        onChanged={liveChanged}
        sampleLoaded={result.sample.loaded}
        openRequest={liveOpen}
        onStartable={setLiveState}
        onChangeSpace={onOpenSetup}
        // Its own tab now, so its Run a live check is always the tab's one primary action.
        primary
      />
    ) : (
      <Text>
        Only Jira admins can run a live check or scan a repository. Their
        results show on the Retiring models tab.
      </Text>
    );

    const all = empty ? (
      <Text>
        No models tracked yet. Run a live check, add a model or load the sample
        to see them here.
      </Text>
    ) : (
      <Stack space="space.200">
        {/* The table's own section: its heading comes before the controls that act on it (review, item 5). */}
        <Heading as="h2" size="small">
          Models Modelpin tracks
        </Heading>
        {stopped && (
          <SectionMessage appearance={stopped.appearance} title={stopped.title}>
            <Text>{stopped.body}</Text>
          </SectionMessage>
        )}
        <AskAssistant prompt="Which models retire in the next 6 months, and who has to act?" />
        {result.sample.loaded && (
          <Text size="small">
            {isAdmin
              ? "Rows marked Sample come from the sample data. Remove it any time in Setup, step 6 Sample data."
              : "Rows marked Sample come from sample data a Jira admin loaded."}
          </Text>
        )}
        <Inline space="space.100" alignBlock="center">
          <Toggle
            id="modelpin-show-resolved"
            isChecked={showResolved}
            onChange={() => setShowResolved(!showResolved)}
          />
          {/* "Resolved" would read as Jira's Resolution field, so the toggle uses the lozenge's words (panel.ts). The
          count sits inside the label: a small Text after it would pick up Jira's paragraph margin. */}
          <Label labelFor="modelpin-show-resolved">
            {view.hiddenResolved > 0
              ? `Show models no longer used or tracked (${view.hiddenResolved} hidden)`
              : "Show models no longer used or tracked"}
          </Label>
        </Inline>
        {(folded.hidden > 0 || showUnlisted) && (
          <Inline space="space.100" alignBlock="center">
            <Toggle
              id="modelpin-show-unlisted"
              isChecked={showUnlisted}
              onChange={() => setShowUnlisted(!showUnlisted)}
            />
            <Label labelFor="modelpin-show-unlisted">
              {folded.hidden > 0
                ? `Show models not in Modelpin's registry (${folded.hidden} hidden)`
                : "Show models not in Modelpin's registry"}
            </Label>
          </Inline>
        )}
        {view.capped && (
          <Text size="small">
            Showing the 200 most recently updated models. Older ones may be
            missing from this list.
          </Text>
        )}
        {folded.rows.length > 0 ? (
          <Table
            rows={folded.rows}
            onStop={isAdmin ? (row) => void stop(row) : null}
            stopping={stopping}
          />
        ) : folded.hidden > 0 ? (
          <Text>
            {folded.hidden === 1
              ? "The only model here isn't in Modelpin's registry, so it's hidden: Modelpin can't say when it retires. Turn on Show models not in Modelpin's registry to see it."
              : `None of the ${folded.hidden} models here is in Modelpin's registry, so all are hidden: Modelpin can't say when they retire. Turn on Show models not in Modelpin's registry to see them.`}
          </Text>
        ) : (
          <Text>
            {view.hiddenResolved === 1
              ? "The only model here is no longer used or tracked, so it's hidden. Turn on Show models no longer used or tracked to see it."
              : `Every model here is no longer used or tracked, so all ${view.hiddenResolved} are hidden. Turn on Show models no longer used or tracked to see them.`}
          </Text>
        )}
      </Stack>
    );
    return [retiring, live, all];
  })();

  return (
    <Tabs id="modelpin-tabs" selected={tab} onChange={(index) => onTab(index)}>
      <TabList>
        <Tab>Retiring models</Tab>
        <Tab>Live check and scan</Tab>
        <Tab>All models</Tab>
        <Tab>Setup</Tab>
      </TabList>
      {[...panels, setup].map((content, i) => (
        <TabPanel key={i}>
          <Box xcss={panelStyle}>{content}</Box>
        </TabPanel>
      ))}
    </Tabs>
  );
};
