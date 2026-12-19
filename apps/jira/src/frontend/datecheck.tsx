// The daily date check under the grid of months (domain/datecheck.ts; release C, C-06): what it does, when it last ran,
// and for a Jira admin, Check dates now, which runs it at once and says what it did.

import React, { useCallback, useRef, useState } from "react";
import {
  Inline,
  LoadingButton,
  SectionMessage,
  Stack,
  Text,
} from "@forge/react";
import { makeInvoke } from "@forge/bridge";
import {
  DATE_CHECK_LEAD,
  DATE_CHECK_MORE,
  dateCheckDone,
  lastDateCheck,
  type DateCheckSummary,
} from "../domain/datecheck-copy";
import type { PageDefs } from "../shared/page";
import { day, localToday } from "./evidence";
import { Intro } from "./intro";

const invoke = makeInvoke<PageDefs>();

/** "19 Nov 2026, 11:40" in the viewer's time zone. */
function when(ms: number): string {
  const time = new Date(ms).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
  return `${day(ms)}, ${time}`;
}

export const DateCheck = ({
  last,
  isAdmin,
  onChecked,
}: {
  last: DateCheckSummary | null;
  isAdmin: boolean;
  onChecked: () => void;
}) => {
  const [running, setRunning] = useState(false);
  const busy = useRef(false);
  const [done, setDone] = useState<ReturnType<typeof dateCheckDone> | null>(
    null,
  );
  const [failed, setFailed] = useState<"failed" | "not-admin" | null>(null);

  const run = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setRunning(true);
    setFailed(null);
    try {
      const answer = await invoke("checkDates", { today: localToday() });
      if (answer.ok) {
        setDone(dateCheckDone(answer.run));
        onChecked();
      } else setFailed(answer.error === "not-admin" ? "not-admin" : "failed");
    } catch {
      setFailed("failed");
    } finally {
      busy.current = false;
      setRunning(false);
    }
  }, [onChecked]);

  return (
    <Stack space="space.100">
      <Intro size="small" lead={DATE_CHECK_LEAD} more={DATE_CHECK_MORE} />
      <Text size="small">
        {lastDateCheck(last, last ? when(last.at) : "")}
      </Text>
      {isAdmin && (
        <Inline>
          <LoadingButton isLoading={running} onClick={() => void run()}>
            Check dates now
          </LoadingButton>
        </Inline>
      )}
      {done && (
        <SectionMessage appearance={done.appearance} title={done.title}>
          <Text>{done.body}</Text>
        </SectionMessage>
      )}
      {failed === "not-admin" && (
        <SectionMessage appearance="warning" title="Jira admin access needed">
          <Text>
            Only Jira admins can check dates now, and Jira didn't confirm you're
            one, so nothing was checked. The daily check still runs.
          </Text>
        </SectionMessage>
      )}
      {failed === "failed" && (
        <SectionMessage appearance="error" title="Couldn't check the dates">
          <Text>
            Modelpin couldn't finish the check, so some reminders may not be
            posted yet. Reload the page, then try again in a minute.
          </Text>
        </SectionMessage>
      )}
    </Stack>
  );
};
