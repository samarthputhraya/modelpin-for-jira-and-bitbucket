// "Ask the Modelpin assistant": opens Rovo chat with this app's agent and a starter question. Shown only where Rovo is
// on (rovo.isEnabled), so sites without Rovo never see a button that can't work; the work item's panel says why in one
// line at its end (`part="note"`), so the assistant the guide names isn't just missing (final review, 21 Nov
// 2026) and the note doesn't sit in the panel's main flow (12 Dec plan, D5). Opened from the panel, the chat
// carries the work item as its context (SPIKES S2 (f)), and the agent reads it as the user (handlers/agent.ts).

import React, { useEffect, useState } from "react";
import { Button, Inline, SectionMessage, Stack, Text } from "@forge/react";
import { rovo } from "@forge/bridge";

/** Must match the `rovo:agent` module in manifest.yml. */
const AGENT = {
  type: "forge",
  agentKey: "modelpin-agent",
  agentName: "Modelpin migration assistant",
} as const;

export const AskAssistant = ({
  prompt,
  part = "button",
}: {
  prompt: string;
  /** "button": the button where Rovo is on, else nothing. "note": why there's no button where Rovo is off, else
   *  nothing; the work item's panel puts it at its end, and the tab, already long, doesn't use it. */
  part?: "button" | "note";
}) => {
  const explainMissing = part === "note";
  // null while Rovo is asked: nothing shows until it answers. "unknown" when asking failed, which doesn't mean Rovo is
  // off, so the line doesn't say it is.
  const [enabled, setEnabled] = useState<boolean | "unknown" | null>(null);
  // Set when Rovo chat didn't open, so the click isn't met with nothing; cleared on the next click.
  const [openFailed, setOpenFailed] = useState(false);
  useEffect(() => {
    rovo
      .isEnabled()
      .then(setEnabled)
      .catch(() => setEnabled("unknown"));
  }, []);
  if (enabled === null) return null;
  if (enabled === "unknown")
    return explainMissing ? (
      <Text size="small">
        Modelpin couldn't tell whether Rovo is on, so the Modelpin assistant
        isn't shown. Reload the page to try again.
      </Text>
    ) : null;
  if (!enabled)
    return explainMissing ? (
      <Text size="small">
        Rovo isn't on for this site, so the Modelpin assistant isn't shown.
        Everything else in this panel works without it.
      </Text>
    ) : null;
  if (explainMissing) return null;
  return (
    <Stack space="space.100">
      <Inline>
        <Button
          appearance="rovo"
          onClick={() => {
            setOpenFailed(false);
            void rovo
              .open({ ...AGENT, prompt })
              .catch(() => setOpenFailed(true));
          }}
        >
          Ask the Modelpin assistant
        </Button>
      </Inline>
      {openFailed && (
        <SectionMessage appearance="warning" title="Rovo chat didn't open">
          <Text>
            Rovo didn't open the Modelpin assistant, so no chat started. Select
            Ask the Modelpin assistant to try again.
          </Text>
        </SectionMessage>
      )}
    </Stack>
  );
};
