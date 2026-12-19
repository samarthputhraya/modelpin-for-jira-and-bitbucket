// The live check on the Retiring models tab (docs/HERO_PLAN.md section 7), and its removal in Setup's Sample data
// step. A Jira admin starts it; the app makes no outside call, so the admin's browser opens the pipeline's start
// page. The stages below come from what the web trigger has let in and what Jira has applied, each with its time.

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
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
  RadioGroup,
  SectionMessage,
  Stack,
  Text,
} from "@forge/react";
import { makeInvoke, router, showFlag } from "@forge/bridge";
// Types only from the domain: domain/live.ts uses Node's crypto, which the page must not bundle.
import type {
  LiveReplacement,
  LiveRequestView,
  LiveResult,
  LiveStartResult,
  LiveVariant,
  LiveView,
  RecordedLiveView,
} from "../domain/live";
import { LIVE_VARIANTS, VARIANT_LABELS } from "../domain/variants";
import { stageTime } from "../domain/copy";
import {
  liveCountLine,
  liveNoResultText,
  liveShareLine,
  nextLiveWindow,
} from "../domain/live-copy";
import type { LiveStartState } from "../domain/start-copy";
import type {
  Agreement as AgreementView,
  ScenarioTable as ScenarioTableView,
} from "../domain/repeats";
import type { PageDefs, SampleTarget } from "../shared/page";
import type { Refusal } from "../shared/setup";
import { localToday } from "./evidence";
import { RepoScan } from "./scan";

const invoke = makeInvoke<PageDefs>();

const readLive = () => invoke("getLive", { today: localToday() });
/** getLive, started by the Retiring models tab with its own first read (prefetchLive); the first refresh uses it. */
let early: ReturnType<typeof readLive> | null = null;
let earlyAt = 0;
/** A prefetched read older than this is dropped, so a section mounted late never shows stale stages. */
const EARLY_FOR_MS = 15_000;

/**
 * Starts the live check's first read alongside the tab's: the tab mounts this section only once its own read
 * returns, so on a cold load (a judge's first visit) the two reads ran one after the other. Measured 15 Nov 2026 on
 * one-atlas-qnon: about 0.6 s of the first load.
 */
export function prefetchLive(): void {
  if (early) return;
  early = readLive();
  earlyAt = Date.now();
  // Handled where it's used; this only keeps an early failure from being reported as unhandled meanwhile.
  early.catch(() => undefined);
}

const POLL_MS = 5000;

const REPLACEMENTS: { value: LiveReplacement; label: string }[] = [
  {
    value: "claude-sonnet-5-5",
    label: "claude-sonnet-5-5, Anthropic's named replacement",
  },
  {
    value: "claude-sonnet-5",
    label: "claude-sonnet-5, also hosted on Atlassian's Forge",
  },
  {
    value: "claude-sonnet-4-6",
    label: "claude-sonnet-4-6, also hosted on Atlassian's Forge",
  },
];

const VARIANTS: { value: LiveVariant; label: string }[] = LIVE_VARIANTS.map(
  (value) => ({ value, label: VARIANT_LABELS[value].choice }),
);

type Problem = { title: string; body: string; kind?: string } | null;

function startProblem(
  result: LiveStartResult | Refusal,
  limit: number,
): Problem {
  if (result.ok) return null;
  switch (result.error) {
    case "running":
      return {
        title: "A live check is already running",
        body: "Only one live check runs at a time on a site, so nothing new started. Wait for the one on this page to finish.",
      };
    case "limit":
      return {
        kind: "limit",
        title: "Live check limit reached",
        body:
          limit > 0
            ? `Each live check spends real model calls, so a site gets ${limit} a day (UTC), and this site has used all ${limit} for today. Nothing started. Start one after 00:00 UTC; until then, this page shows recorded live checks.`
            : "Each live check spends real model calls, so a site gets a few a day (UTC), and this site has used them all for today. Nothing started. Start one after 00:00 UTC; until then, this page shows recorded live checks.",
      };
    case "no-space":
      return {
        title: "No space for the work item",
        body: "You can't create work items in that space with that work type, so the live check didn't start. Choose another default space in Setup, step 4, then try again.",
      };
    case "not-configured":
      return {
        title: "Live checks aren't set up",
        body: "This installation of Modelpin for Jira isn't connected to the demo pipeline, so nothing started. This page shows recorded live checks instead.",
      };
    case "not-admin":
      return {
        title: "Jira admin access needed",
        body: "Only Jira admins can start a live check, and Jira didn't confirm you're one, so nothing started. Ask a Jira admin to start one, or select Show the recorded live checks.",
      };
    default:
      return {
        title: "Live check didn't start",
        body: "Modelpin couldn't start the live check, so nothing ran. Try again in a minute.",
      };
  }
}

function clock(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function at(ms: number | null): string {
  return stageTime(ms, Date.now(), (t) => new Date(t).toLocaleTimeString());
}

/**
 * When the demo pipeline next opens its shared live checks, and that time on the viewer's own clock, with the date
 * when it isn't today, like at().
 */
function nextOpening(): [number, string] {
  const now = Date.now();
  const next = nextLiveWindow(now);
  return [
    next,
    stageTime(next, now, (t) =>
      new Date(t).toLocaleTimeString([], {
        hour: "numeric",
        minute: "2-digit",
      }),
    ),
  ];
}

const Stage = ({
  done,
  label,
  time,
  children,
}: {
  done: boolean;
  label: string;
  time: number | null;
  children?: React.ReactNode;
}) => (
  <Stack space="space.050">
    <Inline space="space.100" alignBlock="baseline" shouldWrap>
      <Lozenge appearance={done ? "success" : "default"}>
        {done ? "Done" : "Waiting"}
      </Lozenge>
      <Text weight={done ? "semibold" : "regular"}>{label}</Text>
      {/* A span, as in scan.tsx's Step: a small paragraph here gets a 12 px top margin and uneven stage spacing. */}
      {done && time !== null && (
        <Text size="small" as="span">
          {at(time)}
        </Text>
      )}
    </Inline>
    {children}
  </Stack>
);

/** Where the latest live check has got to, refreshed every 5 seconds until it finishes or closes. */
const LiveProgress = ({
  request,
  model,
  runsPage,
  expectedMinutes,
  pipelineLimit,
  pipelineWindowed,
  canStartAnother,
  sampleLoaded,
  cancelling,
  onCancel,
}: {
  request: LiveRequestView;
  model: string;
  runsPage: string;
  expectedMinutes: number;
  pipelineLimit: number;
  /** The demo pipeline's checks open in windows (the capped weeks), so "No result yet" names the window. */
  pipelineWindowed: boolean;
  /** Whether this site has a live check left today, so the page never suggests one it can't start. */
  canStartAnother: boolean;
  sampleLoaded: boolean;
  cancelling: boolean;
  onCancel: () => void;
}) => {
  const next = canStartAnother ? ", then start a new live check" : "";
  const runs = (
    <Inline>
      <Link href={runsPage} openNewTab>
        The demo repository's runs on GitHub
      </Link>
    </Inline>
  );
  const [now, setNow] = useState(Date.now());
  const running = request.stage === "waiting" || request.stage === "scanned";
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  // A scan that arrived stays done after the 30 minutes, when only the check is missing.
  const scanned =
    request.stage === "scanned" ||
    request.stage === "checked" ||
    (request.stage === "expired" && !!request.issueKey);
  const checked = request.stage === "checked";
  const end = checked ? (request.checkAt ?? now) : now;
  // A result that arrived but isn't applied yet isn't a start page refusal (audit 16 Nov 2026, D5-1).
  const unapplied = request.stage === "waiting" && request.received;
  const late =
    request.stage === "waiting" && !request.received && now > request.scanDueBy;
  // The work item opened but the check stopped coming (audit 16 Nov 2026, D3-1), or a result arrived and Jira hasn't
  // applied it: say so, and let the admin close it.
  const checkLate =
    (request.stage === "scanned" || unapplied) &&
    request.checkDueBy !== null &&
    now > request.checkDueBy;

  return (
    <Stack space="space.150">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Text weight="semibold">
          {`Live check: ${model} against ${request.replacement}`}
        </Text>
        <Text size="small">{VARIANT_LABELS[request.variant].prompt}</Text>
      </Inline>
      {running && (
        <Text>{`${clock(end - request.requestedAt)} so far. It usually takes about ${expectedMinutes} minutes; the work item opens after about a minute.`}</Text>
      )}
      {/* The wait does something (COMPETITOR_RESEARCH item 4, 28 Nov 2026): the visitor's own input, with no cap. */}
      {running && (
        <Text size="small">
          While it runs, type a model your team calls under Add a model your
          team calls, below: Modelpin plans its switch against your releases. No
          model is called.
        </Text>
      )}
      {/* The start page's refusals say "cancel this live check to see a recorded one": the button has to be there
          from the first second, as for a scan (audit 16 Nov 2026, M-20). */}
      {unapplied && !checkLate && (
        <Text size="small">
          The first result arrived, and Jira is still adding it. If it doesn't
          appear in a few minutes, Setup, step 7 Health, says why.
        </Text>
      )}
      {request.stage === "waiting" && !late && !request.received && (
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Text size="small">
            If the start page says nothing started, cancel this live check, and
            it won't count against today's checks.
          </Text>
          <LoadingButton isLoading={cancelling} onClick={onCancel}>
            Cancel this live check
          </LoadingButton>
        </Inline>
      )}
      {checkLate && (
        <SectionMessage appearance="warning" title="The check is late">
          <Stack space="space.100">
            <Text>
              {unapplied
                ? "The first result arrived 10 minutes ago, but Jira hasn't added it, so there's no work item yet. Setup, step 7 Health, says why. Close this live check to see recorded ones."
                : "The work item opened, but the check's result usually follows within a minute or two and hasn't come. The run on GitHub may have stopped. Close this live check to see recorded ones; its work item stays."}
            </Text>
            <Inline space="space.150" alignBlock="center" shouldWrap>
              <LoadingButton isLoading={cancelling} onClick={onCancel}>
                Close this live check
              </LoadingButton>
              {runs}
            </Inline>
          </Stack>
        </SectionMessage>
      )}
      {late && (
        <SectionMessage appearance="warning" title="No result yet">
          <Stack space="space.100">
            <Text>
              {liveNoResultText(
                pipelineLimit,
                pipelineWindowed,
                ...nextOpening(),
              )}
            </Text>
            <Inline>
              <LoadingButton isLoading={cancelling} onClick={onCancel}>
                Cancel this live check
              </LoadingButton>
            </Inline>
          </Stack>
        </SectionMessage>
      )}
      {/* Once the result is in, it is all that's shown: the stages' Done rows went above the verdict (audit 21 Nov,
      E-02). While it runs, each stage says where it has got to. */}
      {checked ? (
        <CheckResult
          result={request.result}
          agreement={request.agreement}
          issueKey={request.issueKey}
          runUrl={request.runUrl}
          regression={request.outcome === "regression"}
        />
      ) : (
        <Stack space="space.100">
          <Stage
            done
            label="Started from this site"
            time={request.requestedAt}
          />
          {/* Once a check has closed, only what happened is listed, as for a scan. */}
          {(scanned || request.stage !== "expired") && (
            <Stage
              done={scanned}
              label={
                scanned && !request.issueKey
                  ? "Models found, but Jira didn't open the work item"
                  : "Models found: the work item is open"
              }
              time={request.scanAt}
            >
              {/* A refused create never reads as an open work item (audit 16 Nov, D3-3). */}
              {scanned &&
                (request.issueKey ? (
                  <Inline>
                    <Link
                      href={`/browse/${request.issueKey}`}
                    >{`Open ${request.issueKey}`}</Link>
                  </Inline>
                ) : (
                  <Text size="small">Setup, step 7 Health, says why.</Text>
                ))}
            </Stage>
          )}
          {request.stage !== "expired" && (
            <Stage
              done={false}
              label="Check received: the evidence is in"
              time={request.checkAt}
            />
          )}
        </Stack>
      )}
      {running && (
        <Text size="small">
          Watch the pipeline as it runs:{" "}
          <Link href={runsPage} openNewTab>
            the demo repository's runs on GitHub
          </Link>
          .
          {!sampleLoaded &&
            " While you wait, you can select Load sample below."}
        </Text>
      )}
      {request.stage === "expired" &&
        request.cancelled &&
        (request.issueKey ? (
          <SectionMessage appearance="information" title="Live check closed">
            <Text>
              {`You closed this live check after it opened ${request.issueKey} and before its check arrived. ${request.issueKey} stays. If the check arrives later, Modelpin refuses it.`}
            </Text>
          </SectionMessage>
        ) : (
          <SectionMessage appearance="information" title="Live check cancelled">
            <Text>
              You cancelled this live check before any result arrived, so it
              added nothing. If its pipeline runs anyway, Modelpin refuses the
              results.
            </Text>
          </SectionMessage>
        ))}
      {request.stage === "expired" &&
        !request.cancelled &&
        request.issueKey && (
          <SectionMessage appearance="warning" title="The check didn't arrive">
            <Stack space="space.100">
              <Text>
                {`The scan arrived and opened ${request.issueKey}, but the check didn't arrive within 30 minutes, so this live check has no result. The pipeline may have failed or been stopped: check its runs on GitHub${next}.`}
              </Text>
              {runs}
            </Stack>
          </SectionMessage>
        )}
      {request.stage === "expired" &&
        !request.cancelled &&
        !request.issueKey && (
          <SectionMessage appearance="warning" title="No result arrived">
            <Stack space="space.100">
              <Text>
                {`Nothing arrived within 30 minutes, so this live check added nothing. The start page may have refused it (its tab says why), or the pipeline failed: check its runs on GitHub${next}.`}
              </Text>
              {runs}
            </Stack>
          </SectionMessage>
        )}
    </Stack>
  );
};

/** A finished check: the outcome lozenge and sentence, how it compares with the repeat checks, and where to look. */
const CheckResult = ({
  result,
  agreement,
  issueKey,
  runUrl,
  regression,
  recorded = false,
}: {
  result: LiveResult | null;
  agreement: AgreementView | null;
  issueKey: string | null;
  runUrl: string | null;
  regression: boolean;
  /** The recorded check: a plain lozenge, so its "Recorded" label isn't outweighed, and its own link text. */
  recorded?: boolean;
}) => (
  <Stack space="space.150">
    {result && (
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Lozenge appearance={result.appearance} isBold={!recorded}>
          {result.text}
        </Lozenge>
        <Text>{result.detail}</Text>
      </Inline>
    )}
    {agreement && (
      <Agreement
        agreement={agreement}
        label={
          recorded
            ? "Scenarios in the recorded check and in the repeat checks"
            : "Scenarios in this check and in the repeat checks"
        }
      />
    )}
    {(issueKey || runUrl) && (
      <Inline space="space.150" alignBlock="center" shouldWrap>
        {issueKey && (
          <LinkButton appearance="primary" href={`/browse/${issueKey}`}>
            {`Open ${issueKey}`}
          </LinkButton>
        )}
        {runUrl && (
          <Link href={runUrl} openNewTab>
            {recorded
              ? "The recorded run on GitHub"
              : "The pipeline run on GitHub"}
          </Link>
        )}
      </Inline>
    )}
    {regression && runUrl && (
      <Text size="small">
        GitHub shows the run as failed: Modelpin ends with exit code 1 when it
        confirms a regression, which is how it blocks a merge.
      </Text>
    )}
  </Stack>
);

/** One live check that already ran: labelled recorded, with its prompt, date and run. */
const RecordedCheck = ({
  recorded,
  model,
}: {
  recorded: RecordedLiveView;
  model: string;
}) => (
  <Stack space="space.150">
    <Inline space="space.100" alignBlock="center" shouldWrap>
      <Lozenge>Recorded</Lozenge>
      <Text weight="semibold">
        {`Live check: ${model} against ${recorded.replacement}`}
      </Text>
      <Text size="small" as="span">
        {`${VARIANT_LABELS[recorded.variant].prompt} · ${recorded.date}`}
      </Text>
    </Inline>
    <CheckResult
      result={recorded.result}
      agreement={recorded.agreement}
      issueKey={null}
      runUrl={recorded.runUrl}
      regression={recorded.regression}
      recorded
    />
  </Stack>
);

/**
 * Live checks that already ran, for a site that can't run one now, or a judge who asks: the prompt as first written
 * (2 regressions), then the rules as steps in order (none), so both halves show without a check of one's own (Gate 3
 * review, 15 Nov 2026). Nothing about them is added to the site.
 */
const RecordedChecks = ({
  recorded,
  model,
  reason,
}: {
  recorded: RecordedLiveView[];
  model: string;
  reason: string | null;
}) => (
  <Stack space="space.300">
    <Stack space="space.100">
      {reason && <Text>{reason}</Text>}
      <Text>
        Recorded on Modelpin's own sites through the public pipeline live checks
        use. Showing them runs nothing and adds nothing here.
      </Text>
    </Stack>
    {recorded.map((r) => (
      <RecordedCheck key={r.runUrl ?? r.date} recorded={r} model={model} />
    ))}
  </Stack>
);

/** This check's scenarios beside a set of repeat checks, and the sentences under them (domain/repeats.ts). */
const ScenarioTable = ({
  table,
  label,
}: {
  table: ScenarioTableView;
  label: string;
}) => (
  <Stack space="space.100">
    {table.rows.length > 0 && (
      <DynamicTable
        label={label}
        head={{
          cells: [
            { key: "scenario", content: "Scenario" },
            { key: "here", content: table.hereColumn },
            { key: "repeats", content: table.column },
          ],
        }}
        rows={table.rows.map((row) => ({
          key: row.id,
          cells: [
            {
              key: "scenario",
              // The scenario's plain name with its id (C-08), then what changed in Modelpin's words (M-4).
              content:
                row.changed || row.name ? (
                  <Stack space="space.025">
                    <Text>{row.name ?? row.id}</Text>
                    {row.name && <Text size="small">{row.id}</Text>}
                    {row.changed && <Text size="small">{row.changed}</Text>}
                  </Stack>
                ) : (
                  row.id
                ),
            },
            {
              key: "here",
              content: (
                <Lozenge appearance={row.appearance}>{row.here}</Lozenge>
              ),
            },
            { key: "repeats", content: row.repeats },
          ],
        }))}
      />
    )}
    {table.rest && <Text size="small">{table.rest}</Text>}
    {table.note && <Text size="small">{table.note}</Text>}
  </Stack>
);

const Source = ({
  text,
  href,
  link = "The repeat checks on GitHub",
}: {
  text: string;
  href: string | null;
  link?: string;
}) => (
  <Inline space="space.050" alignBlock="baseline" shouldWrap>
    <Text size="small">{text}</Text>
    {href && (
      <Link href={href} openNewTab>
        {link}
      </Link>
    )}
  </Inline>
);

/** "N of M checks agree": this result beside the repeat checks of the same setting (domain/repeats.ts). */
// The counts and tables stay on screen; how the repeat checks ran, and how the two prompts compare, open on request
// (audit 21 Nov 2026, E-03: about 200 words sat under the verdict, with one line and one link shown twice).
const Agreement = ({
  agreement,
  label,
}: {
  agreement: AgreementView;
  label: string;
}) => {
  const [about, setAbout] = useState(false);
  const versus = agreement.versus;
  return (
    <Stack space="space.150">
      <Stack space="space.100">
        <Text weight="semibold">{agreement.headline}</Text>
        <ScenarioTable table={agreement} label={label} />
      </Stack>
      {versus && (
        <Stack space="space.100">
          <Text weight="semibold">{versus.title}</Text>
          <ScenarioTable
            table={versus}
            label="Scenarios in this check and in the repeat checks on the prompt as first written"
          />
        </Stack>
      )}
      {(agreement.source || versus) && (
        <Stack space="space.100">
          <Inline>
            <Button appearance="subtle" onClick={() => setAbout(!about)}>
              {about ? "Hide how these were counted" : "How these were counted"}
            </Button>
          </Inline>
          {about && (
            <Stack space="space.100">
              {agreement.source && (
                <Source text={agreement.source} href={agreement.runUrl} />
              )}
              {versus && <Text size="small">{versus.intro}</Text>}
              {versus && (
                <Source
                  text={versus.source}
                  href={versus.runUrl}
                  link="The repeat checks on the prompt as first written, on GitHub"
                />
              )}
            </Stack>
          )}
        </Stack>
      )}
    </Stack>
  );
};

/** "Run a live check" for Jira admins: the choice, what it sends and creates, then the stages as they happen. */
export const LiveCheck = ({
  onChanged,
  sampleLoaded,
  onActive,
  openRequest,
  onStartable,
  onChangeSpace,
  primary = true,
}: {
  onChanged: () => void;
  sampleLoaded: boolean;
  /** Called while a live check runs, so the tab can keep it in place above the grid (models.tsx). */
  onActive?: () => void;
  /** Bumped by the empty tab's Run a live check (models.tsx, StartHere): opens this section's dialog. */
  openRequest?: number;
  /** Whether Run a live check can start one now, so the empty tab's own button is enabled only then. */
  onStartable?: (state: LiveStartState) => void;
  /** Opens Setup, where step 4 sets the space the dialog names, as Load sample's Change space does. */
  onChangeSpace?: () => void;
  /** Whether Run a live check is the primary button: not on the empty tab, whose first card has the primary one. */
  primary?: boolean;
}) => {
  const [view, setView] = useState<LiveView | null>(null);
  const [target, setTarget] = useState<SampleTarget | null>(null);
  const [noSpace, setNoSpace] = useState(false);
  const [failed, setFailed] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [replacement, setReplacement] =
    useState<LiveReplacement>("claude-sonnet-5-5");
  const [variant, setVariant] = useState<LiveVariant>("main");
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState<Problem>(null);
  const [openUrl, setOpenUrl] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  // null until the admin chooses: the recorded checks then show by default on a site with no live check of its own.
  const [showRecorded, setShowRecorded] = useState<boolean | null>(null);
  // The dialog's "What leaves this site", closed until asked for (audit 16 Nov 2026, M-5: about 260 words before).
  const [showLeaves, setShowLeaves] = useState(false);
  // False while the dialog reads the default space again; Start waits for it.
  const [fresh, setFresh] = useState(true);
  const lastStage = useRef<string | null>(null);

  // Returns the space a start would use now (null for none), or undefined when the read failed.
  const refresh = useCallback(async (): Promise<
    SampleTarget | null | undefined
  > => {
    try {
      const pending =
        early && Date.now() - earlyAt < EARLY_FOR_MS ? early : null;
      early = null;
      const result = await (pending ?? readLive());
      if (!result.ok) {
        setFailed(true);
        return undefined;
      }
      setFailed(false);
      setView(result.view);
      if (result.target) setTarget(result.target);
      const stage = result.view.request?.stage ?? null;
      const scanStage = result.view.scan?.stage ?? null;
      // The resolver looks for a space only when a check could start; none found means the button can't work.
      setNoSpace(
        result.view.configured &&
          stage !== "waiting" &&
          stage !== "scanned" &&
          scanStage !== "waiting" &&
          scanStage !== "received" &&
          !result.target,
      );
      // The table above changes when a live check's work item opens and its evidence lands, and when a scan is
      // applied. Both kinds have a "scanned" stage, so the kind is part of what is compared.
      const latest = result.view.scan
        ? `scan:${scanStage}`
        : stage === null
          ? null
          : `check:${stage}`;
      if (latest !== lastStage.current) {
        if (
          lastStage.current !== null &&
          (latest === "check:scanned" ||
            latest === "check:checked" ||
            latest === "scan:scanned")
        )
          onChanged();
        lastStage.current = latest;
      }
      return result.target ?? null;
    } catch {
      setFailed(true);
      return undefined;
    }
  }, [onChanged]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const stage = view?.request?.stage;
  const scanStage = view?.scan?.stage;
  const polling =
    stage === "waiting" ||
    stage === "scanned" ||
    scanStage === "waiting" ||
    scanStage === "received";
  useEffect(() => {
    if (!polling) return;
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [polling, refresh]);

  // A running check tells the tab, which then keeps the live check above the grid for the rest of the visit.
  useEffect(() => {
    if (stage === "waiting" || stage === "scanned") onActive?.();
  }, [stage, onActive]);

  // The same conditions as this section's Run a live check button, below.
  const startState: LiveStartState = failed
    ? "failed"
    : !view
      ? "loading"
      : !view.configured
        ? "unavailable"
        : polling
          ? "busy"
          : view.limit - view.usedToday <= 0
            ? "used-up"
            : !target
              ? "unavailable"
              : "ready";
  const startable = startState === "ready";
  useEffect(() => {
    onStartable?.(startState);
  }, [startState, onStartable]);
  // The dialog reads the default space again as it opens: one saved in Setup, step 4, after this section loaded kept
  // the old one in the dialog and in the start until a reload (Rulebook, forum 104747 post 3, 15 Dec 2026).
  const openDialog = useCallback(() => {
    setProblem(null);
    setShowRecorded(false);
    setShowLeaves(false);
    setFresh(false);
    setConfirm(true);
    void refresh().finally(() => setFresh(true));
  }, [refresh]);
  // The empty tab's button opens the same dialog; a request made before this section could start one is dropped.
  const openSeen = useRef(openRequest ?? 0);
  useEffect(() => {
    if (!openRequest || openRequest === openSeen.current) return;
    openSeen.current = openRequest;
    if (!startable) return;
    openDialog();
  }, [openRequest, startable, openDialog]);

  const start = useCallback(async () => {
    if (!target || !fresh) return;
    setStarting(true);
    setProblem(null);
    try {
      const result = await invoke("startLive", {
        variant,
        replacement,
        projectKey: target.projectKey,
        issueTypeId: target.issueTypeId,
      });
      if (!result.ok) {
        setProblem(
          startProblem(
            result,
            ("limit" in result ? result.limit : undefined) ?? view?.limit ?? 0,
          ),
        );
        // Another tab or admin may have started one, or today's count moved: show what is true now.
        await refresh();
        return;
      }
      setConfirm(false);
      setOpenUrl(result.openUrl);
      await refresh();
      try {
        // Jira asks before it opens a page outside Atlassian.
        await router.open(result.openUrl);
        showFlag({
          id: `modelpin-live-${Date.now()}`,
          type: "info",
          title: "Start page opened",
          description:
            "It's in a new tab, and the pipeline starts from there. The stages below update as results arrive.",
          isAutoDismiss: true,
        });
      } catch {
        setProblem({
          title: "The start page didn't open",
          body: "The pipeline only runs once its start page opens, so nothing has run yet. Select Open the start page below.",
          kind: "start-page",
        });
      }
    } catch {
      setProblem(startProblem({ ok: false, error: "failed" }, 0));
    } finally {
      setStarting(false);
    }
  }, [target, fresh, variant, replacement, refresh, view?.limit]);

  // A failed cancel says so (audit 16 Nov 2026, D5-4): Cancel is the page's own way to the recorded checks.
  const cancel = useCallback(async () => {
    setCancelling(true);
    setProblem(null);
    let answer: { ok: boolean; error?: string } | null = null;
    try {
      answer = await invoke("cancelLive");
    } catch {
      answer = null;
    } finally {
      setCancelling(false);
    }
    if (!answer || (!answer.ok && answer.error !== "not-running"))
      setProblem(
        answer?.error === "scanned"
          ? {
              title: "The live check is under way",
              body: "Its scan has arrived, so it can't be closed yet. If its check hasn't followed 10 minutes after the scan, you can close it then.",
            }
          : answer?.error === "not-admin"
            ? {
                title: "Jira admin access needed",
                body: "Only Jira admins can cancel a live check, and Jira didn't confirm you're one. Ask a Jira admin to cancel it.",
              }
            : {
                title: "Couldn't cancel the live check",
                body: "Modelpin couldn't cancel it, so the live check is still open. Try again in a moment.",
              },
      );
    await refresh();
  }, [refresh]);

  if (failed)
    return (
      <SectionMessage appearance="error" title="Couldn't load the live check">
        <Text>
          Modelpin couldn't tell whether a live check is running, so you can't
          start one here. Reload the page.
        </Text>
      </SectionMessage>
    );
  if (!view) return null;
  if (!view.configured)
    return (
      <Stack space="space.150">
        <Heading as="h2" size="small">
          Live check
        </Heading>
        <RecordedChecks
          recorded={view.recorded}
          model={view.model}
          reason={`Live checks aren't set up on this installation, so none can run from this site. Here are recorded ones instead: each replayed a demo support bot's 8 scenarios on a replacement for ${view.model}, which Anthropic ${view.retired ? "retired" : "retires"} on 30 Nov 2026.`}
        />
      </Stack>
    );

  const request = view.request;
  const running = request?.stage === "waiting" || request?.stage === "scanned";
  const left = Math.max(0, view.limit - view.usedToday);
  // The resolver seals the link again while the check waits for its scan, so it survives a reload.
  const startPage = view.openUrl ?? openUrl;
  // No dead end (Gate 2 review, 14 Nov 2026): when this site can't show a live check of its own, because
  // its checks for today are used or its latest one ended without a result, the recorded one is shown by itself.
  // Otherwise it's one click away, and hidden while a check runs so only one result is on the page.
  const own = request?.stage === "checked";
  // A check that arrived but measured nothing (the pipeline's credit ran out, say) isn't a result to stand on: the
  // recorded checks show beside it by themselves (audit 16 Nov 2026, G-1).
  const ownMeasured =
    own && (request?.outcome === "regression" || request?.outcome === "clean");
  const scanRunning =
    view.scan?.stage === "waiting" || view.scan?.stage === "received";
  const usedUp = left === 0;
  const autoRecorded =
    !running && !ownMeasured && (usedUp || request?.stage === "expired" || own);
  // A first-time visitor sees a result before spending one of the day's shared checks (final review, 21 Nov 2026:
  // "show the recorded checks by default, the live check as the extra").
  const recordedOpen = showRecorded ?? !request;
  // While a check waits and nothing has arrived, there's no result on the page yet, so the recorded checks stay one
  // click away (C3, F2): a refused start would otherwise leave nothing to look at until Cancel.
  const nothingYet = request?.stage === "waiting" && !request.received;
  const recordedShown =
    (!running && (autoRecorded || recordedOpen)) ||
    (nothingYet && recordedOpen);
  const recordedToggle = (
    // A default button, not subtle: as subtle it read as plain text, and it is the fastest path's fallback.
    <Button appearance="default" onClick={() => setShowRecorded(!recordedOpen)}>
      {recordedOpen
        ? "Hide the recorded live checks"
        : "Show the recorded live checks"}
    </Button>
  );

  return (
    <Stack space="space.400">
      <Stack space="space.150">
        <Heading as="h2" size="small">
          Live check
        </Heading>
        <Stack space="space.100">
          <Text>
            {view.retired
              ? `Runs a demo support bot's 8 scenarios on a replacement and compares them with ${view.model}'s runs from before it retired on 30 Nov 2026.`
              : `Runs a demo support bot's 8 scenarios on a replacement and compares them with ${view.model}'s runs, recorded before it retires on 30 Nov 2026.`}
          </Text>
          {!running && (
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Button
                appearance={primary ? "primary" : "default"}
                isDisabled={left === 0 || !target || scanRunning}
                onClick={openDialog}
              >
                Run a live check
              </Button>
              <Stack space="space.025">
                <Text size="small">
                  {scanRunning
                    ? "A repository scan is running. You can start a live check once it finishes."
                    : liveCountLine(view)}
                </Text>
                {/* With none left on this site, the shared windows don't matter: the count line's 00:00 UTC does. */}
                {!scanRunning &&
                  view.pipelineWindowed &&
                  view.limit - view.usedToday > 0 && (
                    <Text size="small" color="color.text.subtle">
                      {liveShareLine(...nextOpening())}
                    </Text>
                  )}
              </Stack>
              {!autoRecorded && recordedToggle}
            </Inline>
          )}
          {nothingYet && <Inline>{recordedToggle}</Inline>}
          {!running && noSpace && (
            <Text size="small">
              Modelpin found no space where you can create work items, so the
              live check can't open its work item. Create a space or get
              permission to create work items in one, then reload this page.
            </Text>
          )}
        </Stack>
        {/* At the limit the recorded check's own line says the same, so the warning stays in the dialog only. */}
        {/* "The start page didn't open" only while nothing has arrived: a tester opened it from the button below and
            the warning stayed beside the running check and its result (Jzee, forum 103885 post 61, 14 Dec 2026). */}
        {problem &&
          !confirm &&
          !(autoRecorded && problem.kind === "limit") &&
          !(problem.kind === "start-page" && !nothingYet) && (
            <SectionMessage appearance="warning" title={problem.title}>
              <Text>{problem.body}</Text>
            </SectionMessage>
          )}
        {startPage && request?.stage === "waiting" && (
          <Inline>
            <LinkButton
              href={startPage}
              target="_blank"
              onClick={() => {
                if (problem?.kind === "start-page") setProblem(null);
              }}
            >
              Open the start page
            </LinkButton>
          </Inline>
        )}
        {request && (
          <LiveProgress
            request={request}
            model={view.model}
            runsPage={view.runsPage}
            expectedMinutes={view.expectedMinutes}
            pipelineLimit={view.pipelineLimit}
            pipelineWindowed={view.pipelineWindowed}
            canStartAnother={!usedUp}
            sampleLoaded={sampleLoaded}
            cancelling={cancelling}
            onCancel={() => void cancel()}
          />
        )}
        {recordedShown && (
          <RecordedChecks
            recorded={view.recorded}
            model={view.model}
            reason={
              !autoRecorded
                ? null
                : usedUp
                  ? `This site has started its ${view.limit} live checks for today (UTC), so it can't start another before 00:00 UTC. Here are recorded ones instead.`
                  : "The live check above has no result, so here are recorded ones instead."
            }
          />
        )}
        {/* The recorded checks have no work item, so nothing on them can be decided (C3, F2): the sample's can. */}
        {recordedShown && !request?.issueKey && !sampleLoaded && (
          <Text size="small">
            To record a decision on a check like these, select Load sample
            below: it adds a [Sample] work item with recorded checks to decide
            on.
          </Text>
        )}
        {/* Audit 16 Nov 2026 (M-16): no screen said how to get the same on your own feature. */}
        {(own || recordedShown) && (
          <Text size="small">
            This checked a demo bot. To check your own feature, add Modelpin to
            its pipeline: Setup, step 3.
          </Text>
        )}
        <ModalTransition>
          {confirm && target && (
            <Modal onClose={() => !starting && setConfirm(false)}>
              <ModalHeader>
                <ModalTitle>Run a live check?</ModalTitle>
              </ModalHeader>
              <ModalBody>
                <Stack space="space.150">
                  {/* One sentence, the two choices, and the rest closed (audit 16 Nov 2026, M-5). */}
                  <Text>
                    {`A public pipeline replays a demo support bot on the replacement you choose and compares its answers with ${view.model}'s, recorded before Anthropic ${view.retired ? "retired" : "retires"} it on 30 Nov 2026. About ${view.expectedMinutes} minutes. Results go to one [Live demo] work item in ${target.projectName} (${target.issueTypeName}).`}
                  </Text>
                  <Stack space="space.050">
                    <Label
                      labelFor="modelpin-live-replacement"
                      id="modelpin-live-replacement-label"
                    >
                      Replacement model
                    </Label>
                    <RadioGroup
                      name="modelpin-live-replacement"
                      aria-labelledby="modelpin-live-replacement-label"
                      options={REPLACEMENTS.map((o) => ({
                        name: "modelpin-live-replacement",
                        ...o,
                      }))}
                      value={replacement}
                      isDisabled={starting}
                      onChange={(event) => {
                        const value = event.target.value as unknown;
                        const found = REPLACEMENTS.find(
                          (o) => o.value === value,
                        );
                        if (found) setReplacement(found.value);
                      }}
                    />
                  </Stack>
                  <Stack space="space.050">
                    <Label
                      labelFor="modelpin-live-variant"
                      id="modelpin-live-variant-label"
                    >
                      The bot's prompt
                    </Label>
                    <RadioGroup
                      name="modelpin-live-variant"
                      aria-labelledby="modelpin-live-variant-label"
                      options={VARIANTS.map((o) => ({
                        name: "modelpin-live-variant",
                        ...o,
                      }))}
                      value={variant}
                      isDisabled={starting}
                      onChange={(event) => {
                        const value = event.target.value as unknown;
                        const found = VARIANTS.find((o) => o.value === value);
                        if (found) setVariant(found.value);
                      }}
                    />
                    {/* Only the chosen prompt's note, so the dialog doesn't scroll. */}
                    {variant === "fixed-prompt" && (
                      <Text size="small">
                        The two stricter rules: never look up an order the
                        customer says is someone else's, or just to answer a
                        general question about returns, shipping or warranty;
                        and hand the chat to a person only if the customer
                        agrees.
                      </Text>
                    )}
                    {variant === "explicit-rules" && (
                      <Text size="small">
                        The first prompt's rules, rewritten as steps to take in
                        turn: look up each order the customer names first, but
                        never one they say is someone else's, then take one
                        action that fits. Declining someone else's order and a
                        refund after 30 days have set wording.
                      </Text>
                    )}
                  </Stack>
                  <Inline>
                    <Button
                      appearance="subtle"
                      spacing="compact"
                      onClick={() => setShowLeaves(!showLeaves)}
                    >
                      {showLeaves
                        ? "Hide what leaves this site"
                        : "What leaves this site"}
                    </Button>
                  </Inline>
                  {showLeaves && (
                    <Stack space="space.100">
                      <Text size="small">
                        Modelpin for Jira makes no outside calls. Your browser
                        opens a start page in a new tab, a small Forge app by
                        the same developer that starts the pipeline on GitHub.
                        It carries one encrypted ticket that only the start page
                        and the pipeline can open: the address Modelpin receives
                        results at, the request's ID and closing time, and your
                        two choices. Nothing from your work items, spaces or
                        users is sent.
                      </Text>
                      <Text size="small">
                        {`Each check spends real model calls, so a site gets ${view.limit} a day and the pipeline runs ${view.pipelineLimit} a day across all sites (UTC)${view.pipelineWindowed ? ", 2 every 8 hours" : ""}. If those are used up, the start page says so and nothing runs. Remove the work item any time in Setup, step 6 Sample data.`}
                      </Text>
                    </Stack>
                  )}
                  {/* Two testers pressed Cancel on Jira's question (develicit, forum 103885 post 42, 10 Dec; Jzee, post
                      61, 14 Dec 2026): the dialog says it's coming. */}
                  {/* The question alarmed a tester the first time (ActionGate, forum 103885 post 66, 15 Dec 2026): it
                      says what goes, as What leaves this site does. */}
                  <Text>
                    After Start live check, Jira asks before it opens the start
                    page, a page outside Atlassian. Nothing from your work
                    items, spaces or users goes with it. Select Continue, or
                    nothing runs.
                  </Text>
                  {problem && (
                    <SectionMessage appearance="error" title={problem.title}>
                      <Text>{problem.body}</Text>
                    </SectionMessage>
                  )}
                </Stack>
              </ModalBody>
              <ModalFooter>
                {/* The dialog names the space; a tester asked for a way to change it there, as Load sample has
                    (Before It Breaks, PM 104849 post 3, 18 Dec 2026). */}
                {onChangeSpace && (
                  <Button
                    appearance="subtle"
                    isDisabled={starting}
                    onClick={() => {
                      setConfirm(false);
                      onChangeSpace();
                    }}
                  >
                    Change space
                  </Button>
                )}
                <Button
                  appearance="subtle"
                  isDisabled={starting}
                  onClick={() => setConfirm(false)}
                >
                  Cancel
                </Button>
                <LoadingButton
                  appearance="primary"
                  isLoading={starting || !fresh}
                  onClick={() => void start()}
                >
                  Start live check
                </LoadingButton>
              </ModalFooter>
            </Modal>
          )}
        </ModalTransition>
      </Stack>
      <RepoScan
        view={view}
        target={target}
        checkRunning={running}
        refresh={refresh}
      />
    </Stack>
  );
};

/** Setup's Sample data step: removes the live demo's work item and results. */
export const LiveDemoData = ({ onChanged }: { onChanged: () => void }) => {
  const [confirm, setConfirm] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState(false);
  const [kept, setKept] = useState<string[]>([]);
  // Once removed, or found empty, the button goes until the page is opened again: it stayed with nothing left to
  // remove (Golden Set's author, 7 Dec 2026). A new live check or scan adds the data again.
  const [nothingLeft, setNothingLeft] = useState(false);

  const remove = useCallback(async () => {
    setRemoving(true);
    setError(false);
    try {
      const first = await invoke("removeLive", { step: 1 });
      if (!first.ok && first.error === "running") {
        setConfirm(false);
        showFlag({
          id: `modelpin-live-running-${Date.now()}`,
          type: "warning",
          title: "A live check or scan is running",
          description:
            "Nothing was removed. Wait for it to finish, or cancel it on the Retiring models tab, then remove the live demo data.",
          isAutoDismiss: true,
        });
        return;
      }
      if (!first.ok && first.error === "not-loaded") {
        setConfirm(false);
        setNothingLeft(true);
        showFlag({
          id: `modelpin-live-none-${Date.now()}`,
          type: "info",
          title: "No live demo data",
          description:
            "There was nothing from a live check or repository scan to remove.",
          isAutoDismiss: true,
        });
        return;
      }
      if (!first.ok) throw new Error("remove step 1");
      const second = await invoke("removeLive", { step: 2 });
      if (!second.ok) throw new Error("remove step 2");
      setConfirm(false);
      setKept(first.kept);
      setNothingLeft(first.kept.length === 0);
      if (first.kept.length === 0)
        showFlag({
          id: `modelpin-live-removed-${Date.now()}`,
          type: "success",
          title: "Live demo data removed",
          description:
            "The live checks' and repository scans' results and work items are gone.",
          isAutoDismiss: true,
        });
      onChanged();
    } catch {
      setError(true);
    } finally {
      setRemoving(false);
    }
  }, [onChanged]);

  return (
    <Stack space="space.100">
      <Text>
        A live check adds one [Live demo] work item and its results, and a
        repository scan adds [Repository scan] work items and the models it
        found. Removing them leaves your own work items, your own pipelines'
        results and the sample alone. A model added under Add a model your
        team calls keeps its work item too.
      </Text>
      {nothingLeft ? (
        <Text>
          There's no live demo data on this site. Run a live check or a
          repository scan to add some.
        </Text>
      ) : (
        <Inline>
          <Button onClick={() => setConfirm(true)}>
            Remove live demo data
          </Button>
        </Inline>
      )}
      {kept.length > 0 && (
        <SectionMessage appearance="warning" title="Some work items stayed">
          <Text>
            {kept.length === 1
              ? `Modelpin didn't delete ${kept[0]}: Jira refused, or someone changed it, so it's still there. Delete it by hand if you want; the rest is removed.`
              : `Modelpin didn't delete ${kept.slice(0, -1).join(", ")} and ${kept[kept.length - 1]}: Jira refused, or someone changed them, so they're still there. Delete them by hand if you want; the rest is removed.`}
          </Text>
        </SectionMessage>
      )}
      <ModalTransition>
        {confirm && (
          <Modal onClose={() => !removing && setConfirm(false)}>
            <ModalHeader>
              <ModalTitle>Remove live demo data?</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Stack space="space.150">
                <Text>
                  This deletes the live checks' and repository scans' results,
                  and their [Live demo] and [Repository scan] work items. Your
                  own results and work items stay.
                </Text>
                {error && (
                  <SectionMessage appearance="error" title="Not fully removed">
                    <Text>
                      Modelpin couldn't finish removing the live demo data, so
                      some of it may still be here. Select Remove live demo data
                      again.
                    </Text>
                  </SectionMessage>
                )}
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button
                appearance="subtle"
                isDisabled={removing}
                onClick={() => setConfirm(false)}
              >
                Cancel
              </Button>
              <LoadingButton
                appearance="danger"
                isLoading={removing}
                onClick={() => void remove()}
              >
                Remove live demo data
              </LoadingButton>
            </ModalFooter>
          </Modal>
        )}
      </ModalTransition>
    </Stack>
  );
};
