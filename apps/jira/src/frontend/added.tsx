// "Add a model your team calls" on the Retiring models tab (domain/added.ts; release B, QUALITY_REVIEW_4 C-02): a Jira
// admin types a model ID, and Modelpin tracks its retirement date against the default space's releases, with no
// pipeline. No model is called and the model ID stays on the site: the registry is the app's own copy of Modelpin's.

import React, { useCallback, useRef, useState } from "react";
import {
  Button,
  ErrorMessage,
  Heading,
  Inline,
  Label,
  LinkButton,
  LoadingButton,
  SectionMessage,
  Stack,
  Text,
  Textfield,
} from "@forge/react";
import { makeInvoke } from "@forge/bridge";
// Types only from domain/added.ts: it reaches Node's crypto through apply.ts, which the page must not bundle.
import type { AddResult } from "../domain/added";
import {
  addedOutcome,
  SUGGESTIONS,
  suggestionLine,
} from "../domain/added-copy";
import type { PageDefs } from "../shared/page";
import { localToday } from "./evidence";
import { Intro } from "./intro";
import type { Refusal } from "../shared/setup";

const invoke = makeInvoke<PageDefs>();

export type AddOutcome = AddResult | Refusal;
type Outcome = AddOutcome;

/** What Add model answered, as a message: on the empty tab's Add gpt-4o it shows at the top (models.tsx). */
export const AddedMessage = ({
  outcome,
  typed,
}: {
  outcome: AddOutcome;
  typed: string;
}) => {
  const message = addedOutcome(outcome, typed);
  return (
    <SectionMessage appearance={message.appearance} title={message.title}>
      <Stack space="space.100">
        <Text>{message.body}</Text>
        {message.issueKey && (
          <Inline>
            <LinkButton href={`/browse/${message.issueKey}`}>
              {`Open ${message.issueKey}`}
            </LinkButton>
          </Inline>
        )}
      </Stack>
    </SectionMessage>
  );
};

export const AddModel = ({ onAdded }: { onAdded: () => void }) => {
  const [model, setModel] = useState("");
  // Bumped when a suggestion is added, so the uncontrolled field remounts showing it (scan.tsx does the same).
  const [fieldKey, setFieldKey] = useState(0);
  const [adding, setAdding] = useState(false);
  // Set at once, so a second click before the button re-renders as loading doesn't add twice (the server holds the
  // model too: code review of release B, 19 Nov 2026).
  const busy = useRef(false);
  const [result, setResult] = useState<{
    outcome: Outcome;
    typed: string;
  } | null>(null);

  const add = useCallback(
    async (name: string) => {
      if (busy.current) return;
      busy.current = true;
      const typed = name.trim();
      if (name !== model) setFieldKey((k) => k + 1);
      setModel(name);
      setAdding(true);
      try {
        const outcome = await invoke("addModel", {
          model: typed,
          today: localToday(),
        });
        setResult({ outcome, typed });
        if (outcome.ok) {
          // Emptied once the model is tracked, so Add model is off until another ID is typed (Harsha's test, 11 Dec
          // 2026: the ID stayed in the box, easy to add again). A refused ID stays, to be corrected.
          setModel("");
          setFieldKey((k) => k + 1);
          onAdded();
        }
      } catch {
        setResult({ outcome: { ok: false, error: "failed" }, typed });
      } finally {
        busy.current = false;
        setAdding(false);
      }
    },
    [model, onAdded],
  );

  const message = result && addedOutcome(result.outcome, result.typed);

  return (
    <Stack space="space.150">
      <Stack space="space.100">
        <Heading as="h2" size="small">
          Add a model your team calls
        </Heading>
        <Intro
          lead="Type a model ID from your code: Modelpin plans its switch against your releases and opens a work item once its provider deprecates it, or 90 days before its retirement date."
          more="The dates come from Modelpin 0.5.8's registry, and a model that has already retired gets a work item now too. No model is called, and the ID stays on this site."
        />
      </Stack>
      <Stack space="space.050">
        <Label labelFor="modelpin-add-model">Model ID</Label>
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Textfield
            key={fieldKey}
            id="modelpin-add-model"
            name="modelpin-add-model"
            placeholder="for example gpt-4o or claude-sonnet-4-5"
            // Uncontrolled, as Scan repository's field: with `value` set, typing loses characters in UI Kit.
            defaultValue={model}
            maxLength={100}
            width={320}
            isDisabled={adding}
            isInvalid={message?.field === true}
            onChange={(event) => {
              setModel(String(event.target.value ?? ""));
              if (message?.field) setResult(null);
            }}
          />
          <LoadingButton
            isLoading={adding}
            isDisabled={!model.trim()}
            onClick={() => void add(model)}
          >
            Add model
          </LoadingButton>
        </Inline>
        {message?.field && <ErrorMessage>{message.body}</ErrorMessage>}
      </Stack>
      <Inline space="space.050" alignBlock="center" shouldWrap>
        <Text size="small">{suggestionLine(localToday())}</Text>
        {SUGGESTIONS.map(({ id }) => (
          <Button
            key={id}
            appearance="subtle"
            spacing="compact"
            isDisabled={adding}
            onClick={() => void add(id)}
          >
            {id}
          </Button>
        ))}
      </Inline>
      {result && message && !message.field && (
        <AddedMessage outcome={result.outcome} typed={result.typed} />
      )}
    </Stack>
  );
};
