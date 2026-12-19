// The global page "Modelpin" (BUILD_BRIEF 7.6, docs/DESIGN_SPEC.md 4.1 and 4.3): the Retiring models tab first (where a
// judge lands, with Load sample in its empty state), then Setup. Every value here comes from the `resolver` function,
// which checks access on each call; the page itself decides nothing about access.

import React, { useCallback, useEffect, useRef, useState } from "react";
import ForgeReconciler, {
  Box,
  Button,
  Code,
  CodeBlock,
  DynamicTable,
  ErrorMessage,
  Heading,
  HelperMessage,
  Inline,
  Label,
  Link,
  LoadingButton,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Text,
  Textfield,
  xcss,
} from "@forge/react";
import { makeInvoke, showFlag } from "@forge/bridge";
import {
  BITBUCKET_SNIPPET,
  GITHUB_SNIPPET,
  modelFileLine,
} from "../domain/snippets";
import { spaceAfterLoad, workTypeAfterLoad } from "../domain/worktype";
import type {
  AdminSetup,
  Defaults,
  FieldId,
  HealthView,
  ProjectOption,
  Refusal,
  RepositoryRow,
  SetupDefs,
  SetupView,
  WorkTypeOption,
} from "../shared/setup";
import { RetiringTabs, SampleData, TAB } from "./models";

const invoke = makeInvoke<SetupDefs>();

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const pad = (n: number) => String(n).padStart(2, "0");

/** "9 Nov 2026 at 11:38" in the viewer's time zone (DESIGN_SPEC 8: dates as "1 Apr 2027"). */
function when(ms: number): string {
  const d = new Date(ms);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()} at ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const lowerFirst = (text: string) =>
  text.charAt(0).toLowerCase() + text.slice(1);

function leftOutCopy(field: FieldId, type: string, space: string): string {
  const where = `the create screen for ${type} in ${space}`;
  if (field === "duedate")
    return `Due date isn't on ${where}, so new work items won't get one. A space admin can add the field to change this.`;
  if (field === "labels")
    return `Labels isn't on ${where}, so new work items won't get any. A space admin can add the field to change this.`;
  return `Assignee isn't on ${where}, so new work items won't get one. A space admin can add the field to change this.`;
}

const stepStyle = xcss({
  padding: "space.200",
  borderColor: "color.border",
  borderWidth: "border.width",
  borderStyle: "solid",
  borderRadius: "radius.small",
});

interface Option {
  label: string;
  value: string;
}

const Step = ({
  n,
  title,
  children,
}: {
  n: number;
  title: string;
  children: React.ReactNode;
}) => (
  <Box xcss={stepStyle}>
    <Stack space="space.150">
      <Heading as="h2" size="small">{`${n}. ${title}`}</Heading>
      {children}
    </Stack>
  </Box>
);

const Failed = ({ title, body }: { title: string; body: string }) => (
  <SectionMessage appearance="error" title={title}>
    <Text>{body}</Text>
  </SectionMessage>
);

/** Shown whenever the resolver says the caller isn't a Jira admin (for example rights removed mid-session). */
const NotAdmin = () => (
  <Failed
    title="Jira admin access needed"
    body="Only Jira admins can change Modelpin setup, and Jira didn't confirm you're one, so nothing changed. Reload the page."
  />
);

const isNotAdmin = (result: { ok: boolean } | Refusal) =>
  !result.ok && (result as Refusal).error === "not-admin";

// ---- 1. Web trigger URL -------------------------------------------------------------------------------------

const UrlStep = () => {
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<"failed" | "not-admin" | null>(null);
  const show = useCallback(async () => {
    setBusy(true);
    setProblem(null);
    try {
      const result = await invoke("revealUrl");
      if (result.ok) setUrl(result.url);
      else setProblem(isNotAdmin(result) ? "not-admin" : "failed");
    } catch {
      setProblem("failed");
    } finally {
      setBusy(false);
    }
  }, []);
  return (
    <Step n={1} title="Web trigger URL">
      <Text>Your pipeline sends results to this address. Keep it private.</Text>
      {url ? (
        <Stack space="space.100">
          <Label labelFor="modelpin-url">Web trigger URL</Label>
          <Textfield id="modelpin-url" value={url} isReadOnly isMonospaced />
          <HelperMessage>
            Select the address and copy it into your pipeline as
            MODELPIN_WEBHOOK_URL: a secured variable in Bitbucket, a secret in
            GitHub.
          </HelperMessage>
          <Inline>
            <Button onClick={() => setUrl(null)}>Hide URL</Button>
          </Inline>
        </Stack>
      ) : (
        <Inline>
          <LoadingButton isLoading={busy} onClick={show}>
            Show URL
          </LoadingButton>
        </Inline>
      )}
      {problem === "not-admin" && <NotAdmin />}
      {problem === "failed" && (
        <Failed
          title="Couldn't show the URL"
          body="Modelpin couldn't get its web trigger URL. Pipelines that already use it aren't affected. Select Show URL to try again."
        />
      )}
    </Step>
  );
};

// ---- 2. Signing secret --------------------------------------------------------------------------------------

type SecretMode = "createSecret" | "rotateSecret";

const SecretStep = ({
  secret,
  onChanged,
}: {
  secret: AdminSetup["secret"];
  onChanged: () => void;
}) => {
  const [shown, setShown] = useState<{
    value: string;
    mode: SecretMode;
  } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<
    "create" | "rotate" | "exists" | "not-admin" | null
  >(null);

  const make = useCallback(
    async (mode: SecretMode) => {
      setBusy(true);
      setProblem(null);
      try {
        const result = await invoke(mode);
        if (result.ok) setShown({ value: result.secret, mode });
        else if (result.error === "exists") {
          setProblem("exists");
          onChanged();
        } else
          setProblem(
            result.error === "not-admin"
              ? "not-admin"
              : mode === "createSecret"
                ? "create"
                : "rotate",
          );
      } catch {
        setProblem(mode === "createSecret" ? "create" : "rotate");
      } finally {
        setBusy(false);
        setConfirming(false);
      }
    },
    [onChanged],
  );

  return (
    <Step n={2} title="Signing secret">
      <Text>
        Modelpin for Jira accepts a result only when your pipeline signs it with
        this secret.
      </Text>
      {shown ? (
        <SectionMessage appearance="warning" title="Copy the secret now">
          <Stack space="space.100">
            <Text>You won't see it again.</Text>
            <Label labelFor="modelpin-secret">Signing secret</Label>
            <Textfield
              id="modelpin-secret"
              value={shown.value}
              isReadOnly
              isMonospaced
            />
            <HelperMessage>
              {shown.mode === "createSecret"
                ? "Select the secret and copy it into your pipeline as MODELPIN_WEBHOOK_SECRET: a secured variable in Bitbucket, a secret in GitHub."
                : "Select the secret and copy it into MODELPIN_WEBHOOK_SECRET in each pipeline now. Until you do, Modelpin rejects their results."}
            </HelperMessage>
            <Inline>
              <Button
                appearance="primary"
                onClick={() => {
                  setShown(null);
                  onChanged();
                }}
              >
                Hide secret
              </Button>
            </Inline>
          </Stack>
        </SectionMessage>
      ) : secret.exists ? (
        <Stack space="space.100">
          <Text>
            {secret.createdAt
              ? `The current signing secret was created on ${when(secret.createdAt)}. Modelpin can't show it again. If you've lost it, rotate it.`
              : "A signing secret exists. Modelpin can't show it again. If you've lost it, rotate it."}
          </Text>
          <Inline>
            <Button onClick={() => setConfirming(true)}>Rotate secret</Button>
          </Inline>
        </Stack>
      ) : (
        <Inline>
          <LoadingButton
            appearance="primary"
            isLoading={busy}
            onClick={() => make("createSecret")}
          >
            Create secret
          </LoadingButton>
        </Inline>
      )}
      {problem === "not-admin" && <NotAdmin />}
      {problem === "exists" && (
        <SectionMessage appearance="information" title="Secret already created">
          <Text>
            Another Jira admin created the signing secret first, so Modelpin
            didn't make a new one. Ask them for it, or rotate it.
          </Text>
        </SectionMessage>
      )}
      {problem === "create" && (
        <Failed
          title="Couldn't create the secret"
          body="Modelpin couldn't store a signing secret, so pipelines can't send results yet. Select Create secret to try again."
        />
      )}
      {problem === "rotate" && (
        <Failed
          title="Couldn't rotate the secret"
          body="Modelpin couldn't store a new signing secret, so the current one still works. Select Rotate secret to try again."
        />
      )}
      <ModalTransition>
        {confirming && (
          <Modal onClose={() => setConfirming(false)}>
            <ModalHeader>
              <ModalTitle appearance="warning">
                Rotate signing secret?
              </ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Text>
                Modelpin for Jira will reject results from any pipeline that
                still uses the old secret, so its work items stop updating.
                Update MODELPIN_WEBHOOK_SECRET in each pipeline right after you
                rotate.
              </Text>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => setConfirming(false)}>
                Cancel
              </Button>
              <LoadingButton
                appearance="warning"
                isLoading={busy}
                onClick={() => make("rotateSecret")}
              >
                Rotate secret
              </LoadingButton>
            </ModalFooter>
          </Modal>
        )}
      </ModalTransition>
    </Step>
  );
};

// ---- 3. CI snippets -----------------------------------------------------------------------------------------

// Audit 16 Nov 2026 (H-2): Setup never said what a repository needs before a check can run. Commands as Modelpin's
// own --help gives them (init, baseline; 0.5.8, DECISIONS 6 Dec); the watch step scans a repository without either.
// 0.5.5 and later send no temperature to Claude models on the API version current SDKs send (Modelpin CHANGELOG,
// 0.5.5), so the line telling Claude users to leave temperature out went with the move to 0.5.8.
const SnippetsStep = () => (
  <Step n={3} title="Pipeline snippets">
    <SectionMessage
      appearance="information"
      title="What the repository needs first"
    >
      <Stack space="space.100">
        <Text>
          A <Code>modelpin.yaml</Code> and a <Code>scenarios/</Code> folder:{" "}
          <Code>modelpin init</Code> creates both.
        </Text>
        <Text>
          A baseline of the model you use today: run{" "}
          <Code>modelpin baseline</Code> and commit{" "}
          <Code>.modelpin/baseline-*.json</Code>. Record it before that model
          retires, because a retired model can't be recorded.
        </Text>
        <Text>
          A file that holds only the model ID, at the path{" "}
          <Code>MODELPIN_MODEL_FILE</Code> names.
        </Text>
        <Text>
          To track retirement dates only, you need none of this and no provider
          key: the Modelpin watch step scans the repository by itself.
        </Text>
        <Inline>
          <Link href="https://pypi.org/project/modelpin/0.5.8/" openNewTab>
            Modelpin 0.5.8 on PyPI
          </Link>
        </Inline>
      </Stack>
    </SectionMessage>
    <Text>
      Edit the highlighted line: <Code>MODELPIN_MODEL_FILE</Code>, the file that
      holds your model ID. Add your provider's API key the same way as the URL
      and the secret, for example OPENAI_API_KEY.
    </Text>
    <Heading as="h3" size="xsmall">
      Bitbucket Pipelines
    </Heading>
    <CodeBlock
      language="yaml"
      text={BITBUCKET_SNIPPET}
      highlight={String(modelFileLine(BITBUCKET_SNIPPET))}
    />
    {/* Tested as written on 15 Nov 2026 (samarthputhraya/support-bot-actions, runs 43741489779 and 43744178465). */}
    <Heading as="h3" size="xsmall">
      GitHub Actions
    </Heading>
    <CodeBlock
      language="yaml"
      text={GITHUB_SNIPPET}
      highlight={String(modelFileLine(GITHUB_SNIPPET))}
    />
  </Step>
);

// ---- Space and work type picker (steps 4 and 5) -------------------------------------------------------------

const projectOption = (p: { key: string; name: string }): Option => ({
  label: `${p.name} (${p.key})`,
  value: p.key,
});

interface Spaces {
  projects: ProjectOption[];
  loading: boolean;
  complete: boolean;
}

const TargetPicker = ({
  idPrefix,
  spaces,
  projectKey,
  issueTypeId,
  initialWorkType,
  onChange,
}: {
  idPrefix: string;
  spaces: Spaces;
  projectKey: string | null;
  issueTypeId: string | null;
  initialWorkType?: WorkTypeOption;
  onChange: (
    projectKey: string | null,
    issueTypeId: string | null,
    workTypeName?: string,
  ) => void;
}) => {
  const [workTypes, setWorkTypes] = useState<WorkTypeOption[]>(
    initialWorkType ? [initialWorkType] : [],
  );
  // The latest choice, read when a space's work types arrive: the new space and the cleared work type can render
  // one after the other, so the load's own render may still hold the old space's work type (6 Dec 2026: switching
  // from a saved default left Work type empty and Save off).
  const currentType = useRef(issueTypeId);
  currentType.current = issueTypeId;
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<
    "not-found" | "failed" | "not-admin" | null
  >(null);

  useEffect(() => {
    if (!projectKey) return;
    let live = true;
    setLoading(true);
    setProblem(null);
    invoke("listWorkTypes", { projectKey })
      .then((result) => {
        if (!live) return;
        if (result.ok) {
          setWorkTypes(result.workTypes);
          const pick = workTypeAfterLoad(result.workTypes, currentType.current);
          if (pick) onChange(projectKey, pick.id, pick.name);
        } else {
          setWorkTypes([]);
          setProblem(
            result.error === "not-admin"
              ? "not-admin"
              : result.error === "not-found"
                ? "not-found"
                : "failed",
          );
        }
      })
      .catch(() => {
        if (!live) return;
        setWorkTypes([]);
        setProblem("failed");
      })
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
    // Only a new space reloads its work types.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectKey]);

  // The site's only space is chosen once the list loads; its work types then load as for a picked space.
  useEffect(() => {
    const only = spaceAfterLoad(spaces, projectKey);
    if (only) onChange(only.key, null);
    // Only a newly loaded list chooses: a space picked meanwhile is kept (spaceAfterLoad).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spaces]);

  const selectedType = workTypes.find((w) => w.id === issueTypeId);
  const selectedProject = spaces.projects.find((p) => p.key === projectKey);
  return (
    <Stack space="space.100">
      <Label labelFor={`${idPrefix}-space`}>Space</Label>
      <Select
        inputId={`${idPrefix}-space`}
        options={(spaces.projects || []).map(projectOption)}
        value={selectedProject ? projectOption(selectedProject) : null}
        placeholder={spaces.loading ? "Loading spaces" : "Choose a space"}
        isLoading={spaces.loading}
        isSearchable
        onChange={(option: Option | null) =>
          onChange(option?.value ?? null, null)
        }
      />
      {!spaces.complete && (
        <HelperMessage>
          Showing the first 200 spaces, sorted by name.
        </HelperMessage>
      )}
      {selectedProject?.service && (
        <SectionMessage
          appearance="warning"
          title="Comments would reach customers"
        >
          <Text>
            In a service space, Jira shows comments to the customer who raised
            the request, so Modelpin's comments, including recorded decisions,
            would reach them as replies. Choose a software space if your site
            has one.
          </Text>
        </SectionMessage>
      )}
      <Label labelFor={`${idPrefix}-type`}>Work type</Label>
      <Select
        inputId={`${idPrefix}-type`}
        options={(workTypes || []).map((w) => ({ label: w.name, value: w.id }))}
        value={
          selectedType
            ? { label: selectedType.name, value: selectedType.id }
            : null
        }
        placeholder={projectKey ? "Choose a work type" : "Choose a space first"}
        isDisabled={!projectKey}
        isLoading={loading}
        onChange={(option: Option | null) =>
          onChange(projectKey, option?.value ?? null, option?.label)
        }
      />
      {problem === "not-admin" && <NotAdmin />}
      {problem === "not-found" && (
        <ErrorMessage>
          You can't create work items in this space, so it can't hold Modelpin's
          work items. Choose another space.
        </ErrorMessage>
      )}
      {problem === "failed" && (
        <ErrorMessage>
          Modelpin couldn't read this space's work types, so you can't save it
          yet. Choose another space, or reload the page to try this one again.
        </ErrorMessage>
      )}
      {projectKey && !loading && !problem && workTypes.length === 0 && (
        <ErrorMessage>
          This space has no work types you can create, so it can't hold
          Modelpin's work items. Choose another space.
        </ErrorMessage>
      )}
    </Stack>
  );
};

// ---- 4. Default space and work type -------------------------------------------------------------------------

const DefaultsStep = ({
  defaults,
  mappingCount,
  spaces,
  onSaved,
}: {
  defaults: Defaults | null;
  mappingCount: number;
  spaces: Spaces;
  onSaved: () => void;
}) => {
  const [projectKey, setProjectKey] = useState<string | null>(
    defaults?.projectKey ?? null,
  );
  const [issueTypeId, setIssueTypeId] = useState<string | null>(
    defaults?.issueTypeId ?? null,
  );
  const [typeName, setTypeName] = useState<string>(
    defaults?.issueTypeName ?? "",
  );
  const [saved, setSaved] = useState<Defaults | null>(defaults);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<
    "not-found" | "failed" | "not-admin" | null
  >(null);

  const save = useCallback(async () => {
    if (!projectKey || !issueTypeId) return;
    setBusy(true);
    setProblem(null);
    try {
      const result = await invoke("saveDefaults", { projectKey, issueTypeId });
      if (result.ok) {
        setSaved(result.defaults);
        showFlag({
          id: "modelpin-defaults-saved",
          title: "Default space saved",
          description:
            mappingCount === 0
              ? `New work items go to ${result.defaults.projectName} as ${result.defaults.issueTypeName}.`
              : "It applies only while no repository is mapped.",
          type: "success",
          isAutoDismiss: true,
        });
        onSaved();
      } else
        setProblem(
          result.error === "not-admin"
            ? "not-admin"
            : result.error === "not-found"
              ? "not-found"
              : "failed",
        );
    } catch {
      setProblem("failed");
    } finally {
      setBusy(false);
    }
  }, [projectKey, issueTypeId, mappingCount, onSaved]);

  const spaceName =
    spaces.projects.find((p) => p.key === projectKey)?.name ?? projectKey ?? "";
  return (
    <Step n={4} title="Default space and work type">
      <Text>
        {mappingCount === 0
          ? "Until you map a repository in step 5, Modelpin creates each migration's work item here."
          : "You've mapped a repository in step 5, so this default isn't used: results from unmapped repositories are rejected. It applies again if you remove every mapping."}
      </Text>
      <TargetPicker
        idPrefix="modelpin-default"
        spaces={spaces}
        projectKey={projectKey}
        issueTypeId={issueTypeId}
        initialWorkType={
          defaults
            ? { id: defaults.issueTypeId, name: defaults.issueTypeName }
            : undefined
        }
        onChange={(p, t, name) => {
          setProjectKey(p);
          setIssueTypeId(t);
          setTypeName(name ?? "");
        }}
      />
      <Inline>
        <LoadingButton
          appearance="primary"
          isLoading={busy}
          isDisabled={!projectKey || !issueTypeId}
          onClick={save}
        >
          Save
        </LoadingButton>
      </Inline>
      {/* The flag after Save closes by itself, so the saved choice also stays in the step (SangnanWu's test, 4 Dec
          2026: "Save gave no confirmation; I reloaded the page to be sure it had kept my choice"). */}
      {saved && (
        <Text>
          {projectKey === saved.projectKey && issueTypeId === saved.issueTypeId
            ? `Saved: ${saved.projectName} (${saved.issueTypeName}).`
            : `Not saved yet: the saved default is still ${saved.projectName} (${saved.issueTypeName}).`}
        </Text>
      )}
      {saved &&
        (saved.leftOut || []).map((field) => (
          <SectionMessage key={field} appearance="warning">
            <Text>
              {leftOutCopy(field, saved.issueTypeName, saved.projectName)}
            </Text>
          </SectionMessage>
        ))}
      {problem === "not-admin" && <NotAdmin />}
      {problem === "not-found" && (
        <Failed
          title="Can't use this space"
          body={`You can't create ${typeName || "these"} work items in ${spaceName}, so the default didn't change. Choose another space or work type.`}
        />
      )}
      {problem === "failed" && (
        <Failed
          title="Couldn't save the default"
          body="Modelpin couldn't save the default space and work type, so the previous default still applies. Select Save to try again."
        />
      )}
    </Step>
  );
};

// ---- 5. Repositories ----------------------------------------------------------------------------------------

const STATUS: Record<
  RepositoryRow["status"],
  { text: string; appearance: "success" | "default" | "removed" }
> = {
  mapped: { text: "Mapped", appearance: "success" },
  default: { text: "Default space", appearance: "default" },
  rejected: { text: "Results rejected", appearance: "removed" },
  live: { text: "Live demo", appearance: "default" },
};

const RepositoriesStep = ({
  rows,
  complete,
  mappingCount,
  spaces,
  prefill,
  onChanged,
}: {
  rows: RepositoryRow[];
  complete: boolean;
  mappingCount: number;
  spaces: Spaces;
  prefill: string;
  onChanged: () => void;
}) => {
  const [repoKey, setRepoKey] = useState(prefill);
  const [projectKey, setProjectKey] = useState<string | null>(null);
  const [issueTypeId, setIssueTypeId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [removing, setRemoving] = useState<RepositoryRow | null>(null);
  const [mapProblem, setMapProblem] = useState<
    "invalid" | "not-found" | "failed" | "not-admin" | null
  >(null);
  const [removeProblem, setRemoveProblem] = useState<
    RepositoryRow | "not-admin" | null
  >(null);
  const [failedKey, setFailedKey] = useState("");

  useEffect(() => setRepoKey(prefill), [prefill]);

  const map = useCallback(async () => {
    if (!projectKey || !issueTypeId) return;
    const key = repoKey.trim();
    setBusy("map");
    setMapProblem(null);
    setFailedKey(key);
    try {
      const result = await invoke("saveMapping", {
        repoKey: key,
        projectKey,
        issueTypeId,
      });
      if (result.ok) {
        setRepoKey("");
        onChanged();
      } else
        setMapProblem(
          result.error === "invalid" ||
            result.error === "not-found" ||
            result.error === "not-admin"
            ? result.error
            : "failed",
        );
    } catch {
      setMapProblem("failed");
    } finally {
      setBusy(null);
    }
  }, [repoKey, projectKey, issueTypeId, onChanged]);

  const unmap = useCallback(
    async (row: RepositoryRow) => {
      setBusy(row.repoKey);
      setRemoveProblem(null);
      try {
        const result = await invoke("removeMapping", { repoKey: row.repoKey });
        if (result.ok) onChanged();
        else setRemoveProblem(isNotAdmin(result) ? "not-admin" : row);
      } catch {
        setRemoveProblem(row);
      } finally {
        setBusy(null);
        setRemoving(null);
      }
    },
    [onChanged],
  );

  const head = {
    cells: [
      { key: "repo", content: "Repository" },
      { key: "space", content: "Space" },
      { key: "status", content: "Status" },
      { key: "seen", content: "Last result" },
      { key: "action", content: "Action" },
    ],
  };
  const tableRows = (rows || []).map((row) => ({
    key: row.repoKey,
    cells: [
      { key: "repo", content: row.repoKey },
      {
        key: "space",
        content:
          row.status === "live"
            ? "Chosen in Run a live check"
            : (row.projectKey ?? "None"),
      },
      {
        key: "status",
        content: (
          <Lozenge appearance={STATUS[row.status].appearance}>
            {STATUS[row.status].text}
          </Lozenge>
        ),
      },
      {
        key: "seen",
        content: row.lastSeenAt ? when(row.lastSeenAt) : "None yet",
      },
      {
        key: "action",
        content:
          row.status === "live" ? (
            <Text size="small">Remove it in step 6</Text>
          ) : row.status === "mapped" ? (
            <Button
              appearance="subtle"
              spacing="compact"
              onClick={() => setRemoving(row)}
            >
              Remove mapping
            </Button>
          ) : (
            <Button
              appearance="subtle"
              spacing="compact"
              onClick={() => setRepoKey(row.repoKey)}
            >
              Map
            </Button>
          ),
      },
    ],
  }));

  return (
    <Step n={5} title="Repositories">
      <Text>
        Until you map a repository, results from every repository go to the
        default space. Once you map one, Modelpin accepts results only from
        mapped repositories and rejects the rest.
      </Text>
      {!complete && (
        <SectionMessage appearance="warning" title="List may be incomplete">
          <Text>
            Modelpin couldn't read which repositories sent results recently, so
            this list may be missing some. Mapped repositories are all shown.
            Reload the page.
          </Text>
        </SectionMessage>
      )}
      <DynamicTable
        head={head}
        rows={tableRows}
        emptyView={
          <Text>
            No repository has sent results yet. Each one appears here after its
            first pipeline run.
          </Text>
        }
      />
      {removeProblem === "not-admin" && <NotAdmin />}
      {removeProblem && removeProblem !== "not-admin" && (
        <Failed
          title="Couldn't remove the mapping"
          body={`Modelpin couldn't remove the mapping for ${removeProblem.repoKey}, so its results still go to ${removeProblem.projectKey ?? "its space"}. Select Remove mapping to try again.`}
        />
      )}
      <Heading as="h3" size="xsmall">
        Map a repository
      </Heading>
      <Stack space="space.100">
        <Label labelFor="modelpin-repo">Repository key</Label>
        <Textfield
          id="modelpin-repo"
          value={repoKey}
          isMonospaced
          isInvalid={mapProblem === "invalid"}
          placeholder="bitbucket:workspace/repository"
          onChange={(event) =>
            setRepoKey(
              String((event.target as { value?: unknown })?.value ?? ""),
            )
          }
        />
        {mapProblem === "invalid" ? (
          <ErrorMessage>
            That isn't a valid repository key, so nothing was mapped. Use the
            key your pipeline reports: bitbucket:workspace/repository,
            github:owner/repository or local:name.
          </ErrorMessage>
        ) : (
          <HelperMessage>
            As your pipeline reports it, for example bitbucket:acme/support-bot.
          </HelperMessage>
        )}
      </Stack>
      <TargetPicker
        idPrefix="modelpin-map"
        spaces={spaces}
        projectKey={projectKey}
        issueTypeId={issueTypeId}
        onChange={(p, t) => {
          setProjectKey(p);
          setIssueTypeId(t);
        }}
      />
      <Inline>
        <LoadingButton
          appearance="primary"
          isLoading={busy === "map"}
          isDisabled={!repoKey.trim() || !projectKey || !issueTypeId}
          onClick={map}
        >
          Map repository
        </LoadingButton>
      </Inline>
      {mapProblem === "not-admin" && <NotAdmin />}
      {mapProblem === "not-found" && (
        <ErrorMessage>
          You can't create work items of that type in that space, so the
          repository isn't mapped. Choose another space or work type.
        </ErrorMessage>
      )}
      {mapProblem === "failed" && (
        <Failed
          title="Couldn't map the repository"
          body={`Modelpin couldn't save the mapping for ${failedKey}, so it isn't mapped yet. Select Map repository to try again.`}
        />
      )}
      <ModalTransition>
        {removing && (
          <Modal onClose={() => setRemoving(null)}>
            <ModalHeader>
              <ModalTitle appearance="warning">Remove mapping?</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Text>
                {mappingCount > 1
                  ? `Modelpin will reject results from ${removing.repoKey} until you map it again, because other repositories are still mapped.`
                  : "Results from every repository will go to the default space again."}
              </Text>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => setRemoving(null)}>
                Cancel
              </Button>
              <LoadingButton
                appearance="warning"
                isLoading={busy === removing.repoKey}
                onClick={() => unmap(removing)}
              >
                Remove mapping
              </LoadingButton>
            </ModalFooter>
          </Modal>
        )}
      </ModalTransition>
    </Step>
  );
};

// ---- 6. Health ----------------------------------------------------------------------------------------------

const KIND = {
  check: "a model check (modelpin check)",
  watch: "a scan of a repository's models (modelpin watch)",
} as const;

const HealthStep = ({
  health,
  onMap,
  onRefresh,
}: {
  health: HealthView;
  onMap: (repoKey: string) => void;
  onRefresh: () => void;
}) => {
  const empty =
    !health.lastEvent &&
    !health.lastError &&
    health.rejected.length === 0 &&
    health.notes.length === 0;
  return (
    <Step n={7} title="Health">
      <Inline space="space.100" alignBlock="center">
        <Text>Shows events up to when you opened or refreshed this page.</Text>
        <Button spacing="compact" onClick={onRefresh}>
          Refresh
        </Button>
      </Inline>
      {empty ? (
        <Text>
          No events received yet. They appear here after your pipeline's first
          run.
        </Text>
      ) : (
        <Stack space="space.150">
          <Text>
            {health.lastEvent
              ? `Last result accepted: ${KIND[health.lastEvent.kind]}, ${when(health.lastEvent.at)}.`
              : health.rejected.length > 0
                ? "No result accepted yet. The rejected events below say why."
                : "No result accepted yet. What Modelpin couldn't do is listed below."}
          </Text>
          {health.lastError && (
            <Text>{`Last rejected event: ${when(health.lastError.at)} (${lowerFirst(health.lastError.label)}).`}</Text>
          )}
          {health.rejected.length > 0 && (
            <Stack space="space.100">
              <DynamicTable
                caption="Rejected events"
                head={{
                  cells: [
                    { key: "reason", content: "Reason" },
                    { key: "count", content: "Events" },
                    { key: "last", content: "Last rejected" },
                    { key: "next", content: "What to do" },
                  ],
                }}
                rows={(health.rejected || []).map((r) => ({
                  key: r.label,
                  cells: [
                    { key: "reason", content: r.label },
                    {
                      key: "count",
                      content: r.atLeast
                        ? `At least ${r.count}`
                        : String(r.count),
                    },
                    { key: "last", content: when(r.lastAt) },
                    { key: "next", content: r.next },
                  ],
                }))}
              />
              {health.rejected.some((r) => r.atLeast) && (
                <HelperMessage>
                  Counts marked "at least" are lower bounds: Modelpin records
                  these at most once a minute.
                </HelperMessage>
              )}
            </Stack>
          )}
          {health.unmapped.length > 0 && (
            <Stack space="space.100">
              <Heading as="h3" size="xsmall">
                Repositories not mapped to a space
              </Heading>
              {(health.unmapped || []).map((u) => (
                <Inline key={u.repoKey} space="space.100" alignBlock="center">
                  <Code>{u.repoKey}</Code>
                  <Text>{`Last rejected ${when(u.at)}`}</Text>
                  <Button spacing="compact" onClick={() => onMap(u.repoKey)}>
                    Map in step 5
                  </Button>
                </Inline>
              ))}
              {health.unmapped.length >= 20 && (
                <HelperMessage>Showing the latest 20.</HelperMessage>
              )}
            </Stack>
          )}
          {health.notes.length > 0 && (
            <Stack space="space.100">
              <Heading as="h3" size="xsmall">
                What Modelpin couldn't do
              </Heading>
              {(health.notes || []).map((n) => (
                <Text
                  key={`${n.label}-${n.at}`}
                >{`${when(n.at)}: ${n.label}`}</Text>
              ))}
              {health.notes.length >= 10 && (
                <HelperMessage>Showing the latest 10.</HelperMessage>
              )}
            </Stack>
          )}
        </Stack>
      )}
    </Step>
  );
};

// ---- Page ---------------------------------------------------------------------------------------------------

type SampleSync = { sampleVersion: number; onSampleChanged: () => void };

const SampleStep = ({ sampleVersion, onSampleChanged }: SampleSync) => (
  <Step n={6} title="Sample data">
    <SampleData sampleVersion={sampleVersion} onChanged={onSampleChanged} />
  </Step>
);

const Setup = ({
  view,
  reload,
  sampleVersion,
  onSampleChanged,
}: { view: AdminSetup; reload: () => void } & SampleSync) => {
  const [spaces, setSpaces] = useState<Spaces>({
    projects: [],
    loading: true,
    complete: true,
  });
  const [spacesProblem, setSpacesProblem] = useState<
    "failed" | "not-admin" | null
  >(null);
  const [prefill, setPrefill] = useState("");

  useEffect(() => {
    invoke("listProjects")
      .then((result) => {
        if (result.ok)
          setSpaces({
            projects: result.projects,
            loading: false,
            complete: result.complete,
          });
        else {
          setSpaces({ projects: [], loading: false, complete: true });
          setSpacesProblem(isNotAdmin(result) ? "not-admin" : "failed");
        }
      })
      .catch(() => {
        setSpaces({ projects: [], loading: false, complete: true });
        setSpacesProblem("failed");
      });
  }, []);

  return (
    <Stack space="space.200">
      <UrlStep />
      <SecretStep secret={view.secret} onChanged={reload} />
      <SnippetsStep />
      {spacesProblem === "not-admin" && <NotAdmin />}
      {spacesProblem === "failed" && (
        <Failed
          title="Couldn't load spaces"
          body="Modelpin couldn't list the spaces you can create work items in, so you can't change the default space or map a repository right now. Current settings still apply. Reload the page."
        />
      )}
      {!spaces.loading && !spacesProblem && spaces.projects.length === 0 && (
        <SectionMessage appearance="warning" title="No space available">
          <Text>
            You can't create work items in any space on this site, so Modelpin
            has nowhere to put them. Create a space or get permission in one,
            then reload the page.
          </Text>
        </SectionMessage>
      )}
      <DefaultsStep
        defaults={view.defaults}
        mappingCount={view.mappingCount}
        spaces={spaces}
        onSaved={reload}
      />
      <RepositoriesStep
        rows={view.repositories}
        complete={view.repositoriesComplete}
        mappingCount={view.mappingCount}
        spaces={spaces}
        prefill={prefill}
        onChanged={reload}
      />
      <SampleStep
        sampleVersion={sampleVersion}
        onSampleChanged={onSampleChanged}
      />
      <HealthStep health={view.health} onMap={setPrefill} onRefresh={reload} />
    </Stack>
  );
};

const App = () => {
  const [view, setView] = useState<Exclude<SetupView, Refusal> | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await invoke("getSetup");
      if (result.ok) {
        setView(result);
        setFailed(false);
      } else setFailed(true);
    } catch {
      setFailed(true);
    }
  }, []);

  const [tab, setTab] = useState<number>(TAB.retiring);
  const openSetup = useCallback(() => setTab(TAB.setup), []);
  // Setup loads the first time its tab opens, not with the page: a judge lands on Retiring models, and the hidden
  // Setup tab's reads (setup, spaces, sample status) only slowed that first view down.
  const [setupOpened, setSetupOpened] = useState(false);
  useEffect(() => {
    if (tab === TAB.setup) setSetupOpened(true);
  }, [tab]);
  useEffect(() => {
    if (setupOpened) void load();
  }, [setupOpened, load]);
  // Every tab stays mounted, so a sample loaded or removed on one tab is announced to the others through this count.
  const [sampleVersion, setSampleVersion] = useState(0);
  const sampleChanged = useCallback(() => setSampleVersion((v) => v + 1), []);

  return (
    <Stack space="space.300">
      {/* What the product does comes first, so the page isn't only steps (copy review, 9 Nov 2026). */}
      <Text>
        Modelpin for Jira tracks when the LLMs your code calls retire, who has
        to act before then, and what the replacement changes on your scenarios.
      </Text>
      <RetiringTabs
        tab={tab}
        onTab={setTab}
        onOpenSetup={openSetup}
        sampleVersion={sampleVersion}
        onSampleChanged={sampleChanged}
        setup={
          <Stack space="space.200">
            <Text>Connect a pipeline in the steps below.</Text>
            {failed ? (
              <Failed
                title="Couldn't load setup"
                body="Modelpin couldn't load setup or check your access, so it can't show this page. Your settings haven't changed. Reload the page."
              />
            ) : !view ? (
              <Spinner label="Loading Modelpin setup" delay={1000} />
            ) : view.isAdmin ? (
              <Setup
                view={view}
                reload={load}
                sampleVersion={sampleVersion}
                onSampleChanged={sampleChanged}
              />
            ) : (
              <SectionMessage appearance="information">
                <Text>
                  Only Jira admins can see and change Modelpin setup. Ask a Jira
                  admin if something here needs to change.
                </Text>
              </SectionMessage>
            )}
          </Stack>
        }
      />
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
