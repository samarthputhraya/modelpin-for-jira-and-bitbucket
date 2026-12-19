// The decision control in the work item panel (docs/DESIGN_SPEC.md 3.6) and the recorded line both surfaces show.
// The form lives in a modal so the panel stays short; the warning before a go on a check that wasn't clean is shown
// in the modal as soon as Go is selected, and the button then says "Record go". The modal keeps the run it was
// opened on: if a newer check arrives meanwhile, the resolver refuses, the panel reloads, and nobody decides on
// evidence they didn't see.

import React, { useCallback, useEffect, useState } from "react";
import {
  Button,
  ErrorMessage,
  Heading,
  HelperMessage,
  Inline,
  Label,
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
  TextArea,
  User,
} from "@forge/react";
import { events, makeInvoke, showFlag } from "@forge/bridge";
import type {
  Decision,
  DecisionError,
  DecisionForm,
  DecisionView,
  RecordedDecision,
} from "../domain/decision";
import { decisionPrompt } from "../domain/decision-copy";
import type { PanelResult } from "../domain/panel";
import type { PanelDefs } from "../shared/panel";
import { day, localToday } from "./evidence";

const invoke = makeInvoke<PanelDefs>();

/** Sent after a decision is recorded, so the context box on the same page reloads at once. */
export const DECISION_EVENT = "modelpin.decision-recorded";

const MAX_REASON = 500;

const LABEL: Record<Decision, string> = {
  go: "Go",
  "no-go": "No-go",
  pin: "Pin",
};

const APPEARANCE: Record<Decision, "success" | "removed" | "default"> = {
  go: "success",
  "no-go": "removed",
  pin: "default",
};

/**
 * Reloads when the work item gets a comment (a check's verdict or a decision, from anyone), and, when asked, when
 * the panel on the same page records a decision. Jira sends its event a few seconds after the change, so the reload
 * waits a moment and runs once for a burst of events.
 */
export function useReloadOnChange(
  load: () => void,
  onDecisionEvent: boolean,
): void {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = (wait: number) => {
      clearTimeout(timer);
      timer = setTimeout(load, wait);
    };
    const subscriptions = [
      events.on("JIRA_ISSUE_CHANGED", (data?: { changes?: unknown }) => {
        const changes = Array.isArray(data?.changes) ? data.changes : [];
        if (
          changes.some(
            (c: { changeType?: unknown } | null) =>
              c?.changeType === "commented",
          )
        )
          later(1500);
      }),
      ...(onDecisionEvent ? [events.on(DECISION_EVENT, () => later(0))] : []),
    ].map((p) => p.catch(() => null));
    return () => {
      clearTimeout(timer);
      for (const p of subscriptions) void p.then((s) => s?.unsubscribe());
    };
  }, [load, onDecisionEvent]);
}

/** How long a failed read of the work item's results waits before its one retry. */
const RETRY_MS = 1500;

/** A reload that fails keeps the view already shown, whether the call threw or the resolver answered "failed":
 *  only a first load that fails shows the error (code review, 10 Nov 2026). */
function settle(shown: PanelResult | null, next: PanelResult): PanelResult {
  return shown?.ok && !next.ok && next.error === "failed" ? shown : next;
}

/** Loads the migration for the panel or the context box, and reloads it when the work item changes. */
export function useMigration(
  onDecisionEvent: boolean,
): [PanelResult | null, () => void] {
  const [result, setResult] = useState<PanelResult | null>(null);
  const load = useCallback(() => {
    const read = (): Promise<PanelResult> =>
      invoke("getMigration", { today: localToday() }).catch(
        (): PanelResult => ({ ok: false, error: "failed" }),
      );
    // A failed read is tried once more after a moment before it shows: on one work item the first of two boxes said
    // "Couldn't load results" and the second loaded, with no failure in the app's logs (Handoff Guard, forum 103885
    // post 64, 15 Dec 2026). The read changes nothing, so a second one is safe.
    void read()
      .then((next) =>
        !next.ok && next.error === "failed"
          ? new Promise<PanelResult>((resolve) =>
              setTimeout(() => void read().then(resolve), RETRY_MS),
            )
          : next,
      )
      .then((next) => setResult((shown) => settle(shown, next)));
  }, []);
  useEffect(load, [load]);
  useReloadOnChange(load, onDecisionEvent);
  return [result, load];
}

/** "Based on the check of 12 Nov 2026." and the notes about a newer check or a deleted comment. */
const RecordedNotes = ({
  recorded,
  withDate,
}: {
  recorded: RecordedDecision;
  withDate: boolean;
}) => (
  <>
    {withDate && recorded.runAt && (
      <Text size="small">{`Based on the check of ${day(recorded.runAt)}.`}</Text>
    )}
    {recorded.stale && (
      <Text size="small">
        {withDate || !recorded.runAt
          ? "A newer check has arrived since, so this decision may not cover it."
          : `Based on the check of ${day(recorded.runAt)}. A newer check has arrived since, so this decision may not cover it.`}
      </Text>
    )}
    {recorded.commentGone && (
      <Text size="small">
        The comment that recorded this decision was deleted, so its reason and
        evidence are no longer on this work item. Record the decision again if
        it still stands.
      </Text>
    )}
    {recorded.gate && <Text size="small">{recorded.gate}</Text>}
  </>
);

/**
 * The panel's line: "[Pin] Stay on gpt-5.1-2025-11-13 for now." then "Recorded on 10 Nov 2026 by (user)". The text
 * comes before the avatar on purpose: on the work item view a small Text that isn't first in its row picks up
 * Jira's 12px paragraph margin and sits lower than the avatar (seen live on SUP-6, 10 Nov 2026).
 */
export const RecordedLine = ({ recorded }: { recorded: RecordedDecision }) => (
  <Stack space="space.050">
    <Inline space="space.075" alignBlock="center" shouldWrap>
      <Lozenge appearance={APPEARANCE[recorded.decision]}>
        {recorded.label}
      </Lozenge>
      <Text>{recorded.summary}</Text>
    </Inline>
    {recorded.by ? (
      <Inline space="space.075" alignBlock="center" shouldWrap>
        <Text size="small">{`Recorded on ${day(recorded.at)} by`}</Text>
        <User accountId={recorded.by} />
      </Inline>
    ) : (
      <Text size="small">{`Recorded on ${day(recorded.at)}.`}</Text>
    )}
    <RecordedNotes recorded={recorded} withDate />
  </Stack>
);

/** The context box's shorter line: "Decision: [Pin] recorded on 10 Nov 2026." */
export const RecordedBrief = ({ recorded }: { recorded: RecordedDecision }) => (
  <Stack space="space.050">
    <Inline space="space.075" alignBlock="center" shouldWrap>
      <Text as="span">Decision:</Text>
      <Lozenge appearance={APPEARANCE[recorded.decision]}>
        {recorded.label}
      </Lozenge>
      <Text as="span">{`recorded on ${day(recorded.at)}.`}</Text>
    </Inline>
    <RecordedNotes recorded={recorded} withDate={false} />
  </Stack>
);

const PROBLEMS: Record<
  DecisionError,
  { appearance: "error" | "warning"; title: string; body: string }
> = {
  "cannot-comment": {
    appearance: "error",
    title: "Decision not recorded",
    body: "You can't comment on this work item, so you can't record a decision. Ask a space admin for the Add comments permission.",
  },
  "comment-limit": {
    appearance: "error",
    title: "Decision not recorded",
    body: "This work item has reached Jira's limit on comments, so your decision can't be posted. Ask a Jira admin about the limit.",
  },
  "comment-failed": {
    appearance: "error",
    title: "Decision not recorded",
    body: "Jira didn't accept the comment, so your decision wasn't recorded. Try again.",
  },
  "in-progress": {
    appearance: "warning",
    title: "Decision not recorded",
    body: "Another decision on this work item is being recorded right now. Wait a minute, reload the work item, then record yours if it's still needed.",
  },
  stale: {
    appearance: "warning",
    title: "A newer check arrived",
    body: "Modelpin received a newer check while this form was open, so your decision wasn't recorded. Copy your reason if you want to keep it, close this form, then decide on the new check.",
  },
  "not-saved": {
    appearance: "warning",
    title: "Comment posted, not saved",
    body: "Your decision is posted as a comment, but Modelpin couldn't save it, so the Model migration panel and box don't show it. Don't record it again: the comment is the record.",
  },
  "too-long": {
    appearance: "error",
    title: "Decision not recorded",
    body: "Your reason is over 500 characters. Shorten it to 500 or fewer, then record your decision again.",
  },
  "needs-confirmation": {
    appearance: "warning",
    title: "Decision not recorded",
    body: "Modelpin needs to show you a warning about this check before you record a go. Close this form, reload the work item, then select Go again.",
  },
  "no-check": {
    appearance: "error",
    title: "Decision not recorded",
    body: "Modelpin has no check to record a decision on. Close this form and reload the work item.",
  },
  "no-pin": {
    appearance: "warning",
    title: "Decision not recorded",
    body: "The model has passed its retirement date, so it can't be pinned. Choose Go or No-go.",
  },
  invalid: {
    appearance: "error",
    title: "Decision not recorded",
    body: "Modelpin couldn't record your decision. Reload the work item and try again.",
  },
  "no-access": {
    appearance: "error",
    title: "Decision not recorded",
    body: "You can't view this work item, so you can't record a decision on it. Ask a space admin for access if you need it.",
  },
  "not-migration": {
    appearance: "error",
    title: "Decision not recorded",
    body: "This work item isn't a Modelpin migration any more. Close this form and reload the work item.",
  },
  failed: {
    appearance: "error",
    title: "Decision not recorded",
    body: "Modelpin couldn't record your decision. Reload the work item and try again. If it keeps happening, tell a Jira admin.",
  },
};

/** Errors after which the panel's view is out of date, so it reloads behind the modal. */
const RELOAD_AFTER: ReadonlySet<DecisionError> = new Set([
  "stale",
  "no-check",
  "not-migration",
]);

/** Errors after which recording again from this form would be wrong or can't work. */
const FINAL: ReadonlySet<DecisionError> = new Set([
  "stale",
  "no-check",
  "not-migration",
  "not-saved",
  "no-access",
]);

/** The form in a modal; also opened from View evidence in the context box (context.tsx). */
export const DecisionModal = ({
  form,
  onClose,
  onChanged,
}: {
  form: DecisionForm;
  onClose: () => void;
  onChanged: () => void;
}) => {
  const [choice, setChoice] = useState<Decision | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<DecisionError | null>(null);
  const tooLong = reason.trim().length > MAX_REASON;
  const confirm = choice === "go" ? form.confirmGo : null;
  const final = problem !== null && FINAL.has(problem);
  const close = () => {
    if (!busy) onClose();
  };

  const submit = () => {
    if (!choice || tooLong || busy || final) return;
    setBusy(true);
    setProblem(null);
    invoke("recordDecision", {
      decision: choice,
      reason,
      runKey: form.runKey,
      acknowledged: confirm !== null,
    })
      .then((result) => {
        setBusy(false);
        if (result.ok) {
          showFlag({
            id: `modelpin-decision-${Date.now()}`,
            type: "success",
            title: result.already
              ? "Already recorded"
              : `${LABEL[choice]} recorded`,
            description: result.already
              ? "This decision was already recorded on this check, so no new comment was added."
              : "It's posted as a comment on this work item.",
            isAutoDismiss: true,
          });
          void events.emit(DECISION_EVENT).catch(() => undefined);
          onChanged();
          onClose();
          return;
        }
        setProblem(result.error);
        if (RELOAD_AFTER.has(result.error)) onChanged();
      })
      .catch(() => {
        setBusy(false);
        setProblem("failed");
      });
  };

  const shown = problem ? PROBLEMS[problem] : null;
  return (
    <Modal onClose={close} width="medium">
      <ModalHeader>
        <ModalTitle>Record decision</ModalTitle>
      </ModalHeader>
      <ModalBody>
        <Stack space="space.200">
          <Text>
            {`Decide on the switch from ${form.fromModel} to ${form.toModel}${form.prompt ? ` on ${form.prompt}` : ""}, based on the latest check. Your decision and reason are posted as a comment on this work item, under your name, with the check's evidence.`}
          </Text>
          {form.sample && (
            <Text>The evidence is sample data; the comment says so.</Text>
          )}
          <Stack space="space.050">
            <Label labelFor="modelpin-decision" id="modelpin-decision-label">
              Decision
            </Label>
            {/* UI Kit exposes aria-labelledby, not Atlaskit's newer labelId. */}
            <RadioGroup
              name="modelpin-decision"
              aria-labelledby="modelpin-decision-label"
              options={form.options.map((o) => ({
                name: "modelpin-decision",
                value: o.value,
                label: o.label,
              }))}
              value={choice ?? undefined}
              isDisabled={busy || final}
              onChange={(event) => {
                const value = event.target.value as unknown;
                setChoice(
                  value === "go" || value === "no-go" || value === "pin"
                    ? value
                    : null,
                );
                if (!final) setProblem(null);
              }}
            />
            <HelperMessage>
              {form.options.some((o) => o.value === "pin")
                ? "No-go turns down this candidate. Pin keeps the current model on purpose until someone decides again."
                : `No-go turns down this candidate. There's no pin: ${form.fromModel} has retired.`}
            </HelperMessage>
          </Stack>
          <Stack space="space.050">
            <Label labelFor="modelpin-reason">Reason</Label>
            <TextArea
              id="modelpin-reason"
              // Uncontrolled: the field keeps its own text and onChange only reports it. With \`value\` set, fast
              // typing lost characters on the round trip through UI Kit (seen live on SUP-6, 10 Nov 2026).
              defaultValue=""
              minimumRows={3}
              isInvalid={tooLong}
              isDisabled={busy}
              onChange={(event) => setReason(String(event.target.value ?? ""))}
            />
            {tooLong ? (
              <ErrorMessage>
                Shorten your reason to 500 characters or fewer.
              </ErrorMessage>
            ) : (
              <HelperMessage>
                Optional. Up to 500 characters. It's added to the comment.
              </HelperMessage>
            )}
          </Stack>
          {confirm && !final && (
            <SectionMessage appearance="warning" title={confirm.title}>
              <Text>{confirm.body}</Text>
            </SectionMessage>
          )}
          {shown && (
            <SectionMessage appearance={shown.appearance} title={shown.title}>
              <Text>{shown.body}</Text>
            </SectionMessage>
          )}
        </Stack>
      </ModalBody>
      <ModalFooter>
        <Button appearance="subtle" onClick={close} isDisabled={busy}>
          {final ? "Close" : "Cancel"}
        </Button>
        {!final && (
          <LoadingButton
            appearance={confirm ? "warning" : "primary"}
            isLoading={busy}
            isDisabled={!choice || tooLong}
            onClick={submit}
          >
            {confirm ? "Record go" : "Record decision"}
          </LoadingButton>
        )}
      </ModalFooter>
    </Modal>
  );
};

/**
 * The context box's Record decision (QUALITY_REVIEW_3 section 8 item 5): the same form as the panel's, on the
 * latest check, so a decision doesn't wait on the apps button. The server checks everything again.
 */
export const DecisionButton = ({
  decision,
  onChanged,
}: {
  decision: DecisionView | null;
  onChanged: () => void;
}) => {
  // Captured when the modal opens, as in the panel: a reload behind it never changes the run being decided on.
  const [open, setOpen] = useState<DecisionForm | null>(null);
  if (!decision?.form) return null;
  return (
    <>
      <Button onClick={() => setOpen(decision.form)}>
        {decision.recorded ? "Record a new decision" : "Record decision"}
      </Button>
      <ModalTransition>
        {open && (
          <DecisionModal
            form={open}
            onClose={() => setOpen(null)}
            onChanged={onChanged}
          />
        )}
      </ModalTransition>
    </>
  );
};

/** The panel's Decision section: what's recorded, and the button that opens the form on the latest check. */
export const DecisionSection = ({
  decision,
  onChanged,
}: {
  decision: DecisionView | null;
  onChanged: () => void;
}) => {
  // The form is captured when the modal opens: a reload behind it never changes the run being decided on.
  const [open, setOpen] = useState<DecisionForm | null>(null);
  if (!decision) return null;
  return (
    <Stack space="space.100">
      <Heading as="h3" size="xsmall">
        Decision
      </Heading>
      {decision.recorded ? (
        <RecordedLine recorded={decision.recorded} />
      ) : decision.unavailable ? (
        <Text>
          Modelpin couldn't load the recorded decision, so this panel can't show
          whether one was made. Reload the work item before you record one.
        </Text>
      ) : (
        <Text>{decisionPrompt(decision.form?.options ?? [])}</Text>
      )}
      {decision.form && (
        <Inline>
          <Button
            appearance={decision.recorded ? "default" : "primary"}
            onClick={() => setOpen(decision.form)}
          >
            {decision.recorded ? "Record a new decision" : "Record decision"}
          </Button>
        </Inline>
      )}
      <ModalTransition>
        {open && (
          <DecisionModal
            form={open}
            onClose={() => setOpen(null)}
            onChanged={onChanged}
          />
        )}
      </ModalTransition>
    </Stack>
  );
};
