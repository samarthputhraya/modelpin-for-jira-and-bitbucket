// Pieces shared by the work item panel and the context box (docs/DESIGN_SPEC.md 3.0 to 3.2, 3.8). Everything shown
// comes from the resolver's view model; model output is rendered as plain Text, never as a link or markup.

import React from "react";
import {
  Box,
  Inline,
  Link,
  Lozenge,
  SectionMessage,
  Stack,
  Text,
  User,
  xcss,
} from "@forge/react";
import type { ContextRow } from "../domain/context";
import type { Deadline, MoveOffer } from "../domain/deadline";

/** Design spec 3.3: one row per fact, each with its source label; owners rendered from their account id. */
export const ContextBlock = ({ rows }: { rows: ContextRow[] }) => (
  <Stack space="space.100">
    {rows.map((row) => (
      <Stack key={row.label} space="space.025">
        <Text weight="semibold">{row.label}</Text>
        {row.user && <User accountId={row.user} />}
        {(row.items || []).map((item) => (
          <Inline key={item.key} space="space.075" alignBlock="baseline">
            <Link href={`/browse/${item.key}`}>{item.key}</Link>
            <Text>{item.summary}</Text>
          </Inline>
        ))}
        {row.empty && <Text>{row.empty}</Text>}
        {row.source && <Text size="small">{row.source}</Text>}
      </Stack>
    ))}
  </Stack>
);
import type {
  PanelResult,
  PanelView,
  RetirementLine,
  Status,
} from "../domain/panel";

/** Design spec 3.2: Today, the planned releases up to the first after retirement, the retirement date (bold), and
 *  any switch work planned too late; then 3.3's warning for each late switch, with its source. */
export const DeadlineStrip = ({
  due,
  moveAction,
}: {
  due: Deadline;
  /** The panel's "Move SUP-4 to v2.3" button, under a warning that offers a move. */
  moveAction?: (move: MoveOffer) => React.ReactNode;
}) => (
  <Stack space="space.100">
    <Inline space="space.200" alignBlock="start" shouldWrap>
      {due.strip.map((item) => (
        <Stack key={`${item.label}-${item.date}`} space="space.025">
          <Text size="small">{item.when ?? item.date}</Text>
          <Text weight={item.strong ? "bold" : "regular"}>{item.label}</Text>
          {item.lozenge && (
            <Lozenge appearance={item.lozenge.appearance}>
              {item.lozenge.text}
            </Lozenge>
          )}
          {item.note && <Text size="small">{item.note}</Text>}
        </Stack>
      ))}
    </Inline>
    <Text size="small">{due.caption}</Text>
    {due.late.map((late) => (
      <SectionMessage key={late.body} appearance="warning" title={late.title}>
        <Stack space="space.050">
          <Text>{late.body}</Text>
          <Text size="small">{late.source}</Text>
          {late.move && moveAction?.(late.move)}
        </Stack>
      </SectionMessage>
    ))}
  </Stack>
);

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

/** "9 Nov 2026" in the viewer's time zone. */
export function day(ms: number): string {
  const d = new Date(ms);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/** The viewer's date as yyyy-mm-dd, sent to the resolver so days left follow the viewer's calendar. */
export function localToday(): string {
  const d = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/**
 * Inline, so the lozenge keeps its own width in a narrow box instead of stretching across it. No isBold: Jira drew
 * the bold lozenge exactly like the subtle one (computed styles, 6 Dec 2026), so a verdict card's bar carries the weight.
 */
export const StatusLozenge = ({ status }: { status: Status }) => (
  <Inline>
    <Lozenge appearance={status.appearance}>{status.text}</Lozenge>
  </Inline>
);

// A check's verdict, its sentence and what it didn't measure, grouped under one coloured bar (GitHub's checks box).
const VERDICT_BAR = {
  danger: xcss({
    borderLeftStyle: "solid",
    borderLeftWidth: "border.width.selected",
    borderLeftColor: "color.border.danger",
  }),
  success: xcss({
    borderLeftStyle: "solid",
    borderLeftWidth: "border.width.selected",
    borderLeftColor: "color.border.success",
  }),
  warning: xcss({
    borderLeftStyle: "solid",
    borderLeftWidth: "border.width.selected",
    borderLeftColor: "color.border.warning",
  }),
  neutral: xcss({
    borderLeftStyle: "solid",
    borderLeftWidth: "border.width.selected",
    borderLeftColor: "color.border.bold",
  }),
};

function barFor(status: Status) {
  switch (status.appearance) {
    case "removed":
      return VERDICT_BAR.danger; // "2 regressions" (domain/panel.ts, statusOf)
    case "success":
      return VERDICT_BAR.success; // "No regression", "No longer used"
    case "moved":
      return VERDICT_BAR.warning; // "Couldn't measure"
    default:
      return VERDICT_BAR.neutral; // "No result", "Not checked yet", "Registry only"
  }
}

/** The verdict, its sentence and what wasn't measured, as one card with a bar in the verdict's colour. */
export const VerdictCard = ({
  status,
  children,
}: {
  status: Status;
  children: React.ReactNode;
}) => (
  <Box xcss={barFor(status)} paddingInlineStart="space.150">
    <Stack space="space.100">{children}</Stack>
  </Box>
);

/** "Retires 1 Apr 2027 · 143 days left", then its source on its own line, so no separator starts a line. The source
 *  is one sentence with the link inside it: as three Inline items it stacked "Source:", the link and the date on
 *  three lines in the narrow work item box (seen at 1302 px, 15 Nov). */
export const Retirement = ({ line }: { line: RetirementLine }) => (
  <Stack space="space.025">
    <Text>{line.text}</Text>
    {line.link ? (
      <Text size="small">
        Source:{" "}
        <Link href={line.link.href} openNewTab>
          {line.link.text}
        </Link>
        {line.read ? ` (${line.read})` : ""}
      </Text>
    ) : (
      line.source && <Text size="small">{line.source}</Text>
    )}
  </Stack>
);

/** `releases`: false where no releases are shown (a check opened from Run history), so the note doesn't name them. */
/** A [Live demo] work item says what it is, as the sample does (audit 16 Nov 2026, E2-7). */
export const LiveNote = ({ live }: { live?: boolean }) =>
  live ? (
    <SectionMessage appearance="information" title="Live demo">
      <Text>
        A check of a demo support bot, run in a public pipeline from this site,
        not of your own code. A Jira admin can remove it in Modelpin, Setup,
        step 6.
      </Text>
    </SectionMessage>
  ) : null;

export const SampleNote = ({
  sample,
  releases = true,
}: {
  sample: boolean;
  releases?: boolean;
}) =>
  sample ? (
    <SectionMessage appearance="information" title="Sample data">
      <Text>
        {releases
          ? "The evidence comes from real Modelpin runs of these two models, recorded earlier, not from your repository. The releases are examples."
          : "The evidence comes from real Modelpin runs of these two models, recorded earlier, not from your repository."}
      </Text>
    </SectionMessage>
  ) : null;

/** Said when the releases or the owner couldn't be read this time; the evidence below is still current. */
export const ContextUnavailable = ({ view }: { view: PanelView }) =>
  view.contextUnavailable ? (
    <Text size="small">
      The releases or the owner couldn't be loaded just now, so they're left
      out. Reload the work item to try again.
    </Text>
  ) : null;

/** Copy for every state that isn't a view (3.8). `where` names the surface in the error body. */
export const NotShown = ({
  result,
  where,
}: {
  result: Exclude<PanelResult, { ok: true }>;
  where: string;
}) => {
  if (result.error === "not-migration")
    return (
      <Text>
        This work item isn't a Modelpin migration. Modelpin creates one when a
        pipeline reports a retiring model or a model change.
      </Text>
    );
  if (result.error === "no-access")
    return (
      <Text>
        You can't view this work item, so Modelpin can't show anything here. Ask
        a space admin for access if you need it.
      </Text>
    );
  return (
    <SectionMessage appearance="error" title="Couldn't load results">
      <Stack space="space.100">
        <Text>
          {`Modelpin couldn't load its results for this work item, so ${where} can't show the check or the retirement date. Reload the work item. If it keeps happening, tell a Jira admin.`}
        </Text>
      </Stack>
    </SectionMessage>
  );
};
