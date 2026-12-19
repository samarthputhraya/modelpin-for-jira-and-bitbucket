// The work item's candidates and run history (docs/DESIGN_SPEC.md 3.8), shared by the panel and the context box's
// "Release plan and run history" modal (8 Dec 2026: the panel needs the apps button, which a first-time reader may
// not find, so the box opens the same tables).

import React from "react";
import {
  Button,
  DynamicTable,
  Inline,
  Link,
  Stack,
  Text,
} from "@forge/react";
import type { PanelView } from "../domain/panel";
import type { RunTarget } from "./run";
import { day, StatusLozenge } from "./evidence";

const linkOrText = (
  item: { text: string; href: string | null } | null,
  fallback: string,
) =>
  item ? (
    item.href ? (
      <Link href={item.href} openNewTab>
        {item.text}
      </Link>
    ) : (
      item.text
    )
  ) : (
    fallback
  );

/** Where a run came from: its pull request over its build, each a link when it has one. */
const SourceLine = ({
  item,
}: {
  item: { text: string; href: string | null };
}) =>
  item.href ? (
    <Inline>
      <Link href={item.href} openNewTab>
        {item.text}
      </Link>
    </Inline>
  ) : (
    <Text>{item.text}</Text>
  );

const SourceCell = ({ run }: { run: PanelView["runs"][number] }) =>
  run.pullRequest || run.build ? (
    <Stack space="space.050">
      {run.pullRequest && <SourceLine item={run.pullRequest} />}
      {run.build && <SourceLine item={run.build} />}
    </Stack>
  ) : (
    <Text>{run.local ? "Local run" : "Not recorded"}</Text>
  );

/** A row's Results cell: the check on screen in the panel says so; any other stored check opens in a modal. */
const results = (
  row: { runKey: string; at: number; latest: boolean; viewable: boolean },
  view: PanelView,
  onView: (target: RunTarget) => void,
  latestShown: boolean,
) =>
  row.latest && view.check && latestShown ? (
    "Shown above"
  ) : row.viewable ? (
    <Button
      appearance="subtle"
      spacing="compact"
      onClick={() => onView({ runKey: row.runKey, at: row.at })}
    >
      View results
    </Button>
  ) : (
    "Not stored"
  );

export const History = ({
  view,
  onView,
  latestShown = true,
}: {
  view: PanelView;
  onView: (target: RunTarget) => void;
  /** Whether the latest check is already on screen (the panel); in the box's modal it opens like the others. */
  latestShown?: boolean;
}) => (
  <Stack space="space.100">
    {view.candidates.length > 0 && (
      <DynamicTable
        caption="Candidates tested"
        head={{
          cells: [
            { key: "model", content: "Candidate", width: 34 },
            { key: "outcome", content: "Outcome", width: 24 },
            { key: "at", content: "Latest run", width: 20 },
            { key: "results", content: "Results", width: 22 },
          ],
        }}
        rows={view.candidates.map((c) => ({
          key: c.runKey,
          cells: [
            {
              key: "model",
              content: c.prompt ? (
                <Stack space="space.050">
                  <Text>{c.toModel}</Text>
                  <Text size="small">{c.prompt}</Text>
                </Stack>
              ) : (
                c.toModel
              ),
            },
            { key: "outcome", content: <StatusLozenge status={c.status} /> },
            { key: "at", content: day(c.at) },
            { key: "results", content: results(c, view, onView, latestShown) },
          ],
        }))}
      />
    )}
    {/* Four columns, so a date and a model ID don't wrap a word a line in the work item's main column on a laptop
        (six columns did at 1298 px, Gate 2): the candidate sits under the date, the pull request over the build. */}
    <DynamicTable
      caption="Run history"
      head={{
        cells: [
          { key: "at", content: "Date and candidate", width: 32 },
          { key: "outcome", content: "Outcome", width: 22 },
          { key: "source", content: "Source", width: 26 },
          { key: "results", content: "Results", width: 20 },
        ],
      }}
      rows={view.runs.map((run) => ({
        key: run.runKey,
        cells: [
          {
            key: "at",
            content: (
              <Stack space="space.050">
                <Text>{day(run.at)}</Text>
                <Text size="small">{run.toModel}</Text>
                {run.prompt && <Text size="small">{run.prompt}</Text>}
              </Stack>
            ),
          },
          { key: "outcome", content: <StatusLozenge status={run.status} /> },
          {
            key: "source",
            content: <SourceCell run={run} />,
          },
          { key: "results", content: results(run, view, onView, latestShown) },
        ],
      }))}
      emptyView={<Text>No checks have run yet.</Text>}
    />
  </Stack>
);
