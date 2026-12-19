// The Retiring models tab's first screen (domain/grid.ts; release B, layout A): one sentence, one primary action, and
// a grid of months with each space's releases above its models and a next step for every model. Built from UI Kit's
// DynamicTable, so it reads as a table to assistive technology: a row per model, a column per month.

import React from "react";
import {
  DynamicTable,
  Heading,
  Icon,
  Inline,
  Link,
  LinkButton,
  Lozenge,
  Stack,
  Text,
  User,
} from "@forge/react";
import { plural, softBreaks } from "../domain/copy";
import type { Status } from "../domain/panel";
import {
  fromHeading,
  type GridFrom,
  type GridMarker,
  type GridModel,
  type MonthGrid,
} from "../domain/grid";
import { StatusLozenge } from "./evidence";

/** "Decision: [Go]" under the outcome's lozenge (C3, F1), in the grid and in the Models table. */
export const DecisionTag = ({ decision }: { decision: Status }) => (
  <Inline space="space.050" alignBlock="center" shouldWrap>
    <Text size="small" as="span">
      Decision:
    </Text>
    <Lozenge appearance={decision.appearance}>{decision.text}</Lozenge>
  </Inline>
);

// Wide enough that a dated model ID ("gpt-5.4-nano-2026-03-17") breaks less; the months share what's left.
const MODEL_WIDTH = 24;
const STEP_WIDTH = 26;

// Retires and Retired differ by colour as well as by a letter: a date to come is a warning, a date passed is red
// (audit 21 Nov 2026, E-07).
const MARKER_APPEARANCE: Record<
  GridMarker["kind"],
  "moved" | "removed" | "success"
> = {
  retires: "moved",
  retired: "removed",
  ship: "success",
};

const Markers = ({ markers }: { markers: GridMarker[] }) => (
  <Stack space="space.100">
    {markers.map((marker) => (
      <Stack key={`${marker.kind}|${marker.day}`} space="space.025">
        <Inline>
          <Lozenge appearance={MARKER_APPEARANCE[marker.kind]}>
            {marker.label}
          </Lozenge>
        </Inline>
        <Text size="small">{softBreaks(marker.day)}</Text>
      </Stack>
    ))}
  </Stack>
);

// The latest check's outcome and its decision sit under the model's name, so the first screen says what the
// replacement changes (audit 21 Nov, E-01) beside the row they belong to. In the Next step column, at the top of a
// tall row with no row lines, they read as the row above's (second review of 3.21.0, 27 Nov 2026).
const ModelName = ({ model }: { model: GridModel }) => (
  <Stack space="space.050">
    <Text weight="semibold">{softBreaks(model.model)}</Text>
    {/* Said once on the group's release row when most of its rows share it (GridGroup.from). */}
    {model.fromGroup === "none" && <From from={model} />}
    {model.fromGroup === "tags" && (
      <Text size="small">{softBreaks(model.repository)}</Text>
    )}
    {model.decision && <DecisionTag decision={model.decision} />}
  </Stack>
);

/** The repository with its tags, then the latest check's result. */
const From = ({ from }: { from: GridFrom }) => (
  <>
    <Inline space="space.050" alignBlock="center" shouldWrap>
      {from.repository && (
        <Text size="small">{softBreaks(from.repository)}</Text>
      )}
      {/* Where a row comes from is a grey tag, so it never reads as a check's status (audit 21 Nov, E-05). */}
      {from.sample && <Lozenge>Sample</Lozenge>}
      {from.origin === "live" && <Lozenge>Live demo</Lozenge>}
      {from.origin === "scan" && <Lozenge>Repository scan</Lozenge>}
    </Inline>
    {from.outcome && (
      <Inline>
        <StatusLozenge status={from.outcome} />
      </Inline>
    )}
  </>
);

// Who acts sits with the step, on the first screen, with where the app found them (C1; an inferred owner always
// shows its source).
const Step = ({ model }: { model: GridModel }) => (
  <Stack space="space.050">
    {/* The link ends the step's sentence: on a line of its own, at the bottom of a centred cell, it sat just above
        the next row's step and read as that row's (review, 6 Dec 2026). */}
    {/* Empty in a group with no space, whose release row says why once. */}
    {(model.step.text || model.step.link) && (
      <Text size="small">
        {model.step.text}
        {model.step.link && (
          <>
            {model.step.text && " "}
            <Link href={model.step.link.href}>{model.step.link.label}</Link>
          </>
        )}
      </Text>
    )}
    {model.step.source && <Text size="small">{model.step.source}</Text>}
    {model.owner && <OwnerLine owner={model.owner} label="Owner:" />}
  </Stack>
);

/** "Owner: (user) (Space lead of KAN)": who acts, with where the app found them. */
const OwnerLine = ({
  owner,
  label,
}: {
  owner: { accountId: string; source: string };
  label?: string;
}) => (
  <Inline space="space.050" alignBlock="center" shouldWrap>
    {label && (
      <Text size="small" as="span">
        {label}
      </Text>
    )}
    <User accountId={owner.accountId} />
    <Text size="small" as="span">{`(${owner.source})`}</Text>
  </Inline>
);

export const MonthGridView = ({ grid }: { grid: MonthGrid }) => {
  const monthWidth = Math.floor(
    (100 - MODEL_WIDTH - STEP_WIDTH) / grid.months.length,
  );
  const rows = grid.groups.flatMap((group) => [
    {
      key: `releases|${group.key}`,
      cells: [
        {
          key: "model",
          content: (
            <Stack space="space.025">
              {/* A row header, so "Releases in KAN" never reads as a model's name. */}
              <Text size="small" weight="semibold" color="color.text.subtle">
                {group.label}
              </Text>
              {group.unread && (
                <Text size="small">
                  Modelpin couldn't read this space's releases, so none are
                  shown. Reload the page to try again.
                </Text>
              )}
              {!group.note && !group.unread && group.releases.length === 0 && (
                <Text size="small">None in these months</Text>
              )}
              {group.from && (
                <Stack space="space.050">
                  <Text size="small">{fromHeading(group.from)}</Text>
                  <From from={group.from} />
                </Stack>
              )}
            </Stack>
          ),
        },
        ...grid.months.map((month) => {
          const here = group.releases.filter((r) => r.month === month.key);
          return {
            key: month.key,
            content:
              here.length > 0 ? (
                <Stack space="space.100">
                  {here.map((release) => (
                    <Stack key={release.name} space="space.025">
                      <Inline space="space.050" alignBlock="center">
                        <Icon
                          glyph="release"
                          label="Release"
                          size="small"
                          color="color.icon.subtle"
                        />
                        <Text weight="semibold">
                          {softBreaks(release.name)}
                        </Text>
                      </Inline>
                      <Text size="small">{release.day}</Text>
                    </Stack>
                  ))}
                </Stack>
              ) : (
                ""
              ),
          };
        }),
        {
          key: "step",
          content:
            group.note || group.stepNote || group.owner ? (
              <Stack space="space.050">
                {group.note && <Text size="small">{group.note}</Text>}
                {group.stepNote && <Text size="small">{group.stepNote}</Text>}
                {group.owner && (
                  <Stack space="space.025">
                    <Text size="small">
                      Each row's owner, unless the row names another:
                    </Text>
                    <OwnerLine owner={group.owner} />
                  </Stack>
                )}
              </Stack>
            ) : (
              ""
            ),
        },
      ],
    },
    ...group.models.map((model) => ({
      key: `model|${model.key}`,
      cells: [
        { key: "model", content: <ModelName model={model} /> },
        ...grid.months.map((month) => ({
          key: month.key,
          content: model.cells[month.key] ? (
            <Markers markers={model.cells[month.key]!} />
          ) : (
            ""
          ),
        })),
        { key: "step", content: <Step model={model} /> },
      ],
    })),
  ]);

  return (
    <Stack space="space.200">
      <Heading as="h2" size="small">
        When your models retire
      </Heading>
      <Text>{grid.sentence}</Text>
      {grid.primary && (
        <Inline>
          <LinkButton appearance="primary" href={grid.primary.href}>
            {grid.primary.label}
          </LinkButton>
        </Inline>
      )}
      <DynamicTable
        label="When each model retires, by month, and the releases that can carry the switch"
        head={{
          cells: [
            { key: "model", content: "Model", width: MODEL_WIDTH },
            ...grid.months.map((month) => ({
              key: month.key,
              content: month.label,
              width: monthWidth,
            })),
            { key: "step", content: "Next step", width: STEP_WIDTH },
          ],
        }}
        rows={rows}
      />
      {grid.undated > 0 && (
        <Text size="small">
          {`${plural(grid.undated, "other model")} ${grid.undated === 1 ? "has" : "have"} no retirement date Modelpin knows, so ${grid.undated === 1 ? "it isn't" : "they aren't"} in the grid. ${grid.undated === 1 ? "It's" : "They're"} in the All models tab.`}
        </Text>
      )}
    </Stack>
  );
};
