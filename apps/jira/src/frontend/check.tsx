// One check's evidence (docs/DESIGN_SPEC.md 3.4): the finding with its Not measured block, the counts, the scenario
// table and an example from each model. Shared by the panel's latest check and a check opened from Run history
// (frontend/run.tsx). Model output stays inside code blocks; everything the app says about it is plain text.

import React, { useState } from "react";
import {
  Badge,
  Box,
  Button,
  CodeBlock,
  DynamicTable,
  Heading,
  Inline,
  Link,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  SectionMessage,
  Stack,
  Text,
  xcss,
} from "@forge/react";
import type { ExampleSide } from "@modelpin/contract";
import type { CheckView, ScenarioRow } from "../domain/panel";

const sideStyle = xcss({ width: "48%" });

/** Model output stays inside the code blocks; anything the app says about it is plain text outside them. */
const Side = ({ title, side }: { title: string; side: ExampleSide | null }) => (
  <Box xcss={sideStyle}>
    <Stack space="space.100">
      <Heading as="h2" size="xxsmall">
        {title}
      </Heading>
      {!side ? (
        <Text>No example recorded for this model.</Text>
      ) : (
        <>
          {side.refused && (
            <Inline>
              <Lozenge appearance="moved">Refused</Lozenge>
            </Inline>
          )}
          <Text weight="semibold">Tool calls</Text>
          {side.tool_calls.length > 0 ? (
            <CodeBlock language="text" text={side.tool_calls.join("\n")} />
          ) : (
            <Text>This run called no tools.</Text>
          )}
          <Text weight="semibold">Output</Text>
          {side.output ? (
            <CodeBlock language="text" shouldWrapLongLines text={side.output} />
          ) : (
            <Text>No output recorded.</Text>
          )}
        </>
      )}
    </Stack>
  </Box>
);

/** One recorded run from each model, side by side, with Modelpin's own explanation above them. */
export const ExampleBody = ({
  row,
  check,
}: {
  row: ScenarioRow;
  check: CheckView;
}) => (
  <Stack space="space.200">
    <Text>
      {check.runsEach
        ? `One recorded run from each model. Modelpin compared ${check.runsEach} runs of each.`
        : "One recorded run from each model."}
    </Text>
    {/* The plain words first, then Modelpin's own text, so nothing is hidden (design review, 11 Nov 2026). */}
    <Stack space="space.050">
      <Text weight="semibold">{`Verdict: ${row.verdict}`}</Text>
      <Text>{row.whatChanged}</Text>
    </Stack>
    {row.raw && (
      <Stack space="space.050">
        <Text weight="semibold">Modelpin's explanation</Text>
        <Text>{row.raw}</Text>
      </Stack>
    )}
    <Inline space="space.200" alignBlock="start">
      <Side
        title={`Current model: ${check.fromModel}`}
        side={row.example?.baseline ?? null}
      />
      <Side
        title={`Candidate: ${check.toModel}`}
        side={row.example?.candidate ?? null}
      />
    </Inline>
  </Stack>
);

const ExampleModal = ({
  row,
  check,
  onClose,
}: {
  row: ScenarioRow;
  check: CheckView;
  onClose: () => void;
}) => (
  <Modal onClose={onClose} width="x-large">
    <ModalHeader>
      <ModalTitle>{`Example: ${row.id}`}</ModalTitle>
    </ModalHeader>
    <ModalBody>
      <ExampleBody row={row} check={check} />
    </ModalBody>
    <ModalFooter>
      <Button appearance="primary" onClick={onClose}>
        Close
      </Button>
    </ModalFooter>
  </Modal>
);

/** The finding, then everything the check couldn't measure, in one block right under it (quality review 2, item 6:
 *  the finding first, one "Not measured" block, no caveat further down that a reader could miss). */
export const Finding = ({ check }: { check: CheckView }) => {
  const showNotMeasured =
    check.notMeasured.length > 0 || check.notMeasuredEmpty !== null;
  return (
    <Stack space="space.150">
      {check.message && (
        <SectionMessage
          appearance={check.message.appearance}
          title={check.message.title}
        >
          <Stack space="space.050">
            {check.message.lines.map((line, i) => (
              <Text key={i}>{line}</Text>
            ))}
            {check.log?.href && (
              <Link href={check.log.href} openNewTab>
                {check.log.text}
              </Link>
            )}
          </Stack>
        </SectionMessage>
      )}
      {showNotMeasured && (
        <SectionMessage appearance="information" title="Not measured">
          <Stack space="space.050">
            {check.notMeasured.length > 0 ? (
              check.notMeasured.map((line, i) => <Text key={i}>{line}</Text>)
            ) : (
              <Text>{check.notMeasuredEmpty ?? ""}</Text>
            )}
          </Stack>
        </SectionMessage>
      )}
    </Stack>
  );
};

/**
 * Every scenario, with counts per verdict and an example from each model. With `onExample`, View example hands the
 * row to the caller (a check opened in a modal shows its example in that same modal, not a second one on top).
 */
export const Scenarios = ({
  check,
  onExample,
}: {
  check: CheckView;
  onExample?: (row: ScenarioRow) => void;
}) => {
  const [example, setExample] = useState<ScenarioRow | null>(null);
  if (!check.measuredAny) return null;
  return (
    <Stack space="space.200">
      <Inline space="space.200" shouldWrap>
        {check.badges.map((b) => (
          <Inline key={b.label} space="space.050" alignBlock="center">
            <Text>{b.label}</Text>
            <Badge
              appearance={
                b.label === "Regressions" && b.count > 0 ? "removed" : "default"
              }
              max={false}
            >
              {b.count}
            </Badge>
          </Inline>
        ))}
      </Inline>
      {/* Three columns, so the table fits the work item's main column on a laptop: the verdict sits under the
          scenario, the confidence under what changed (five columns ran off the right edge at 1298 px, Gate 2). */}
      <DynamicTable
        caption="Scenarios"
        head={{
          cells: [
            { key: "scenario", content: "Scenario and verdict", width: 36 },
            { key: "changed", content: "What changed", width: 42 },
            { key: "example", content: "Example", width: 22 },
          ],
        }}
        rows={(check.scenarios || []).map((row) => ({
          key: row.id,
          cells: [
            {
              key: "scenario",
              content: (
                <Stack space="space.050">
                  <Text>{row.name ?? row.id}</Text>
                  {row.name && <Text size="small">{row.id}</Text>}
                  <Inline>
                    <Lozenge appearance={row.appearance}>{row.verdict}</Lozenge>
                  </Inline>
                </Stack>
              ),
            },
            {
              key: "changed",
              content: (
                <Stack space="space.050">
                  <Text>{row.whatChanged}</Text>
                  {/* Only a percentage: "Not measured" is already the lozenge's "Couldn't measure" (copy review). */}
                  {row.confidence.endsWith("%") && (
                    <Text size="small">{`Confidence: ${row.confidence}`}</Text>
                  )}
                </Stack>
              ),
            },
            {
              key: "example",
              content: row.example ? (
                <Button
                  appearance="subtle"
                  spacing="compact"
                  onClick={() => (onExample ? onExample(row) : setExample(row))}
                >
                  View example
                </Button>
              ) : (
                "Not recorded"
              ),
            },
          ],
        }))}
      />
      <ModalTransition>
        {example && (
          <ExampleModal
            row={example}
            check={check}
            onClose={() => setExample(null)}
          />
        )}
      </ModalTransition>
    </Stack>
  );
};
