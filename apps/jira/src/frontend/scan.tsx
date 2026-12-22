// "Scan a repository" on the Retiring models tab (domain/live.ts, "Repository scans"): a Jira admin names a public
// GitHub repository, their browser opens the pipeline's start page as for a live check, and the scan's one result
// opens [Repository scan] work items here. The stages come from what the web trigger let in and what Jira applied.

import React, { useCallback, useEffect, useState } from "react";
import {
  Button,
  DynamicTable,
  ErrorMessage,
  Heading,
  Inline,
  Label,
  Link,
  LinkButton,
  LoadingButton,
  Lozenge,
  SectionMessage,
  Stack,
  Text,
  Textfield,
} from "@forge/react";
import { makeInvoke, router, showFlag } from "@forge/bridge";
// Types only from the domain: domain/live.ts uses Node's crypto, which the page must not bundle.
import type { LiveStartResult, LiveView } from "../domain/live";
import { plural, softBreaks, stageTime } from "../domain/copy";
import type { LiveScanView } from "../domain/scan";
import type { PageDefs, SampleTarget } from "../shared/page";
import type { Refusal } from "../shared/setup";
import { Intro } from "./intro";

const invoke = makeInvoke<PageDefs>();

type Problem = { title: string; body: string } | null;

function scanProblem(
  result: LiveStartResult | Refusal,
  limit: number,
): Problem {
  if (result.ok) return null;
  switch (result.error) {
    case "invalid-repo":
      return {
        title: "Couldn't read the repository",
        body: "Modelpin couldn't read that as a GitHub repository, so nothing started. Enter it as owner/name, or paste its github.com address.",
      };
    case "demo-repo":
      return {
        title: "That's the demo repository",
        body: "The demo repository isn't scanned here, so nothing started. Run a live check above to see Modelpin on it, or name another public repository.",
      };
    case "running":
      return {
        title: "Live check or scan running",
        body: "Only one runs at a time on a site, so nothing new started. Wait for the one on this page to finish.",
      };
    case "limit":
      return {
        title: "Scan limit reached",
        body: `A site gets ${limit} repository scans a day (UTC), and this site has used them for today. Nothing started. You can scan again after 00:00 UTC.`,
      };
    case "no-space":
      return {
        title: "No space for the work items",
        body: "You can't create work items in that space with that work type, so the scan didn't start. Choose another default space or work type in Setup, step 4 Default space and work type, then try again.",
      };
    case "not-configured":
      return {
        title: "Scans aren't set up",
        body: "This installation of Modelpin for Jira isn't connected to the demo pipeline, so nothing started. To check your own repositories, run Modelpin in their pipelines (Setup, step 3 Pipeline snippets).",
      };
    case "not-admin":
      return {
        title: "Jira admin access needed",
        body: "Only Jira admins can start a repository scan, and Jira didn't confirm you're one, so nothing started. Ask a Jira admin to scan it.",
      };
    default:
      return {
        title: "Scan didn't start",
        body: "Modelpin couldn't start the scan, so nothing ran. Try again in a minute.",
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

const Step = ({
  done,
  label,
  time,
}: {
  done: boolean;
  label: string;
  time: number | null;
}) => (
  <Inline space="space.100" alignBlock="baseline" shouldWrap>
    <Lozenge appearance={done ? "success" : "default"}>
      {done ? "Done" : "Waiting"}
    </Lozenge>
    <Text weight={done ? "semibold" : "regular"}>{label}</Text>
    {/* A span: Jira gives a small paragraph after another block a 12 px top margin, which made a step with a time
        taller than one without and spaced the steps unevenly (seen at 1302 px, 15 Nov). */}
    {done && time !== null && (
      <Text size="small" as="span">
        {at(time)}
      </Text>
    )}
  </Inline>
);

/** Where the latest scan has got to, and what Modelpin found once Jira applied it. */
const ScanProgress = ({
  scan,
  runsPage,
  expectedMinutes,
  cancelling,
  onCancel,
}: {
  scan: LiveScanView;
  runsPage: string;
  expectedMinutes: number;
  cancelling: boolean;
  onCancel: () => void;
}) => {
  const [now, setNow] = useState(Date.now());
  const running = scan.stage === "waiting" || scan.stage === "received";
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  const received = scan.stage !== "waiting" && scan.scanAt !== null;
  const late = scan.stage === "waiting" && now > scan.scanDueBy;
  const runs = (
    <Inline>
      <Link href={runsPage} openNewTab>
        The demo repository's scan runs on GitHub
      </Link>
    </Inline>
  );

  return (
    <Stack space="space.150">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Text weight="semibold">{`Scan: ${scan.repo}`}</Text>
        <Link href={scan.repoUrl} openNewTab>
          The repository on GitHub
        </Link>
      </Inline>
      {running && (
        <Text>{`${clock(now - scan.requestedAt)} so far. It usually takes about ${plural(expectedMinutes, "minute")}.`}</Text>
      )}
      {scan.stage === "waiting" && !late && (
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Text size="small">
            If the start page's tab says nothing started, cancel this scan to
            start another.
          </Text>
          <LoadingButton
            appearance="subtle"
            isLoading={cancelling}
            onClick={onCancel}
          >
            Cancel this scan
          </LoadingButton>
        </Inline>
      )}
      {late && (
        <SectionMessage appearance="warning" title="No result yet">
          <Stack space="space.100">
            <Text>
              The result usually arrives within 2 minutes. If the start page's
              tab said nothing started, for example because the repository is
              private, doesn't exist or is too large, or its run failed on
              GitHub, nothing will arrive. Cancel this scan to start another.
            </Text>
            <Inline space="space.150" alignBlock="center" shouldWrap>
              <LoadingButton isLoading={cancelling} onClick={onCancel}>
                Cancel this scan
              </LoadingButton>
              <Link href={runsPage} openNewTab>
                The demo repository's scan runs on GitHub
              </Link>
            </Inline>
          </Stack>
        </SectionMessage>
      )}
      {/* Once a scan has closed, only what happened is listed: "Waiting" over "Scan cancelled" read as still going. */}
      <Stack space="space.100">
        <Step done label="Started from this site" time={scan.requestedAt} />
        {(received || scan.stage !== "expired") && (
          <Step done={received} label="Result received" time={scan.scanAt} />
        )}
        {scan.stage !== "expired" && (
          <Step
            done={scan.stage === "scanned"}
            label="Added to Jira: what Modelpin found is below"
            time={null}
          />
        )}
      </Stack>
      {scan.found && (
        <Stack space="space.150">
          <Text>{scan.found.sentence}</Text>
          {scan.found.rows.length > 0 && (
            <DynamicTable
              label={`Models Modelpin found in ${scan.repo}`}
              head={{
                cells: [
                  { key: "model", content: "Model" },
                  { key: "status", content: "Registry status" },
                  { key: "left", content: "Retires" },
                  { key: "item", content: "Work item" },
                ],
              }}
              rows={scan.found.rows.map((row) => ({
                key: row.model,
                cells: [
                  {
                    key: "model",
                    content: row.successor ? (
                      <Stack space="space.050">
                        <Text>{softBreaks(row.model)}</Text>
                        <Text size="small">{`Successor: ${row.successor}`}</Text>
                      </Stack>
                    ) : (
                      softBreaks(row.model)
                    ),
                  },
                  {
                    key: "status",
                    content: (
                      <Lozenge appearance={row.status.appearance}>
                        {row.status.text}
                      </Lozenge>
                    ),
                  },
                  {
                    key: "left",
                    content: row.retires,
                  },
                  {
                    key: "item",
                    content: row.issueKey ? (
                      <Link href={`/browse/${row.issueKey}`}>
                        {row.issueKey}
                      </Link>
                    ) : (
                      ""
                    ),
                  },
                ],
              }))}
            />
          )}
          {scan.found.more > 0 && (
            <Text size="small">{`${scan.found.more} more ${scan.found.more === 1 ? "model is" : "models are"} in the table below, Models Modelpin tracks.`}</Text>
          )}
          <Text size="small">{scan.found.source}</Text>
        </Stack>
      )}
      {scan.stage === "expired" && scan.cancelled && (
        <SectionMessage appearance="information" title="Scan cancelled">
          <Text>
            You cancelled this scan before its result arrived, so it added
            nothing. If its pipeline runs anyway, Modelpin refuses the result;
            if its run had started, the repository's name is already in the
            public run log.
          </Text>
        </SectionMessage>
      )}
      {scan.stage === "expired" && !scan.cancelled && (
        <SectionMessage
          appearance="warning"
          title={received ? "Result not added" : "No result arrived"}
        >
          <Stack space="space.100">
            <Text>
              {received
                ? "The result arrived, but Jira didn't finish adding it within 30 minutes. Reload the page: its models may already be in the table below, Models Modelpin tracks."
                : "Nothing arrived within 30 minutes, so this scan added nothing. The start page may have refused it (its tab says why), or its run failed: check the runs on GitHub."}
            </Text>
            {!received && runs}
          </Stack>
        </SectionMessage>
      )}
    </Stack>
  );
};

/**
 * "Scan a repository" for Jira admins on an installation with live checks set up. `view` and `refresh` are the live
 * check's: one request runs at a time per site, of either kind.
 */
export const RepoScan = ({
  view,
  target,
  checkRunning,
  refresh,
}: {
  view: LiveView;
  target: SampleTarget | null;
  checkRunning: boolean;
  refresh: () => Promise<SampleTarget | null | undefined>;
}) => {
  const [repo, setRepo] = useState("");
  // Bumped when a scan starts from a name the field doesn't show (a suggestion), so the field remounts showing it:
  // it is uncontrolled, and a refusal would otherwise leave it showing other text than the one Scan repository sends.
  const [fieldKey, setFieldKey] = useState(0);
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState<Problem>(null);
  const [openUrl, setOpenUrl] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const scan = view.scan;
  const running = scan?.stage === "waiting" || scan?.stage === "received";
  const left = Math.max(0, view.scanLimit - view.scansToday);
  const startPage =
    scan?.stage === "waiting" ? (view.openUrl ?? openUrl) : null;

  const start = useCallback(
    async (name: string) => {
      if (!target) return;
      setStarting(true);
      setProblem(null);
      // The field comes back with this name once the scan is over.
      if (name !== repo) setFieldKey((k) => k + 1);
      setRepo(name);
      try {
        // The default space as it is now: one saved in Setup, step 4, after this tab loaded (Rulebook, forum 104747
        // post 3, 15 Dec 2026). A failed read keeps the one shown.
        const read = await refresh();
        const where = read === undefined ? target : read;
        if (!where) return;
        const result = await invoke("startScan", {
          repo: name,
          projectKey: where.projectKey,
          issueTypeId: where.issueTypeId,
        });
        if (!result.ok) {
          setProblem(scanProblem(result, view.scanLimit));
          await refresh();
          return;
        }
        setOpenUrl(result.openUrl);
        await refresh();
        try {
          // Jira asks before it opens a page outside Atlassian.
          await router.open(result.openUrl);
          showFlag({
            id: `modelpin-scan-${Date.now()}`,
            type: "info",
            title: "Start page opened",
            description:
              "Its tab says whether the scan started. The stages below update when the result arrives.",
            isAutoDismiss: true,
          });
        } catch {
          setProblem({
            title: "The start page didn't open",
            body: "The scan only runs once its start page opens, so nothing has run yet. Select Open the start page below.",
          });
        }
      } catch {
        setProblem(scanProblem({ ok: false, error: "failed" }, view.scanLimit));
      } finally {
        setStarting(false);
      }
    },
    [target, refresh, view.scanLimit, repo],
  );

  const cancel = useCallback(async () => {
    setCancelling(true);
    try {
      await invoke("cancelLive");
    } catch {
      // The refresh below shows whether it closed.
    } finally {
      setCancelling(false);
    }
    await refresh();
  }, [refresh]);

  const blocked = running || checkRunning;

  return (
    <Stack space="space.150">
      <Stack space="space.100">
        <Heading as="h2" size="small">
          Repository scan
        </Heading>
        <Intro
          lead="Finds the model IDs in a public GitHub repository and opens a [Repository scan] work item for each that retires within 90 days."
          more={`The dates come from Modelpin's registry. No model is called, so a scan tests no replacement. A retired model gets a work item too, up to 5 per scan${target ? `, in ${target.projectName} (${target.issueTypeName})` : ""}.`}
        />
      </Stack>
      {!running && (
        <Stack space="space.100">
          <Stack space="space.050">
            <Label labelFor="modelpin-scan-repo">
              Public GitHub repository
            </Label>
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Textfield
                key={fieldKey}
                id="modelpin-scan-repo"
                name="modelpin-scan-repo"
                placeholder="owner/name or https://github.com/owner/name"
                // Uncontrolled: the field keeps its own text and onChange only reports it. With `value` set, typing
                // loses characters on the round trip through UI Kit (decision.tsx, seen live 10 Nov; and here, 14 Nov).
                defaultValue={repo}
                maxLength={300}
                width={420}
                isDisabled={starting}
                isInvalid={problem?.title === "Couldn't read the repository"}
                onChange={(event) => {
                  setRepo(String(event.target.value ?? ""));
                  // A corrected name shouldn't sit under the last name's error.
                  if (problem?.title === "Couldn't read the repository")
                    setProblem(null);
                }}
              />
              <LoadingButton
                isLoading={starting}
                isDisabled={blocked || left === 0 || !target || !repo.trim()}
                onClick={() => void start(repo)}
              >
                Scan repository
              </LoadingButton>
            </Inline>
            {problem?.title === "Couldn't read the repository" && (
              <ErrorMessage>{problem.body}</ErrorMessage>
            )}
          </Stack>
          {view.scanSuggestions.length > 0 && (
            <Inline space="space.050" alignBlock="center" shouldWrap>
              <Text size="small">
                No repository to hand? Scan a public LLM app:
              </Text>
              {view.scanSuggestions.map((name) => (
                <Button
                  key={name}
                  appearance="subtle"
                  spacing="compact"
                  isDisabled={blocked || left === 0 || !target || starting}
                  onClick={() => void start(name)}
                >
                  {name}
                </Button>
              ))}
            </Inline>
          )}
          <Text size="small">
            {checkRunning
              ? "A live check is running. You can scan a repository once it finishes."
              : left === 0
                ? `This site has used its ${view.scanLimit} scans for today (UTC). You can scan again after 00:00 UTC.`
                : `About ${plural(view.scanExpectedMinutes, "minute")}. ${left} of ${view.scanLimit} scans left on this site; the count starts again at 00:00 UTC. Your browser takes the repository's name, with a sealed address for the results, to Modelpin's public pipeline; the name shows in its public run log. Jira asks before it opens the start page: select Continue.`}
          </Text>
        </Stack>
      )}
      {/* "The start page didn't open" goes once the scan stops waiting, as in the live check (Jzee, 14 Dec 2026). */}
      {problem &&
        problem.title !== "Couldn't read the repository" &&
        !(problem.title === "The start page didn't open" && !startPage) && (
          <SectionMessage appearance="warning" title={problem.title}>
            <Text>{problem.body}</Text>
          </SectionMessage>
        )}
      {startPage && (
        <Inline>
          <LinkButton
            href={startPage}
            target="_blank"
            onClick={() => {
              if (problem?.title === "The start page didn't open")
                setProblem(null);
            }}
          >
            Open the start page
          </LinkButton>
        </Inline>
      )}
      {scan && (
        <ScanProgress
          scan={scan}
          runsPage={view.scanRunsPage}
          expectedMinutes={view.scanExpectedMinutes}
          cancelling={cancelling}
          onCancel={() => void cancel()}
        />
      )}
    </Stack>
  );
};
