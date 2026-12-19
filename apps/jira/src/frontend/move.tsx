// "Move SUP-4 to v2.3" under the "Planned after retirement" warning (domain/move.ts). The button opens a short
// confirmation that says exactly what changes; the move runs as the viewer, and the panel and the context box reload
// afterwards so the warning goes away once the switch ships in time.

import React, { useCallback, useState } from "react";
import {
  Button,
  Inline,
  LoadingButton,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  SectionMessage,
  Stack,
  Text,
} from "@forge/react";
import { events, makeInvoke, showFlag } from "@forge/bridge";
import type { MoveOffer } from "../domain/deadline";
import type { MoveError } from "../domain/move";
import type { PanelDefs } from "../shared/panel";
import { DECISION_EVENT } from "./decision";
import { localToday } from "./evidence";

const invoke = makeInvoke<PanelDefs>();

/** What went wrong, what it means, and what to do; `reload` when the panel is out of date. */
function problem(
  error: MoveError,
  move: MoveOffer,
): { title: string; body: string; reload: boolean } {
  switch (error) {
    case "cannot-edit":
      return {
        title: `Can't edit ${move.issueKey}`,
        body: `You don't have permission to edit ${move.issueKey}, so nothing changed. Ask someone who can edit it to move it.`,
        reload: false,
      };
    case "no-release":
      return {
        title: "No release to move to",
        body: `Modelpin couldn't find a release before the retirement date that you can see, so ${move.issueKey} wasn't moved. Check the releases in the panel.`,
        reload: true,
      };
    case "no-access":
      return {
        title: `Can't open ${move.issueKey}`,
        body: `${move.issueKey} can't be found or you can't browse it, so nothing changed. Check the work item, then reload the panel.`,
        reload: false,
      };
    case "changed":
      return {
        title: "Release plan changed",
        body: `The releases changed since this panel loaded, so ${move.issueKey} wasn't moved. Check the new plan in the panel.`,
        reload: true,
      };
    case "not-late":
      return {
        title: "Already changed",
        body: `${move.issueKey} isn't planned after the retirement any more, so nothing changed.`,
        reload: true,
      };
    case "rejected":
      return {
        title: "Jira didn't accept the change",
        body: `Jira didn't accept the new fix version for ${move.issueKey}, so nothing changed. Change it in ${move.issueKey} itself.`,
        reload: false,
      };
    case "conflict":
      return {
        title: "Changed at the same time",
        body: `Someone changed ${move.issueKey} at the same moment, so it wasn't moved. Try again.`,
        reload: false,
      };
    default:
      return {
        title: `Couldn't move ${move.issueKey}`,
        body: `Modelpin couldn't change ${move.issueKey}'s fix version, so nothing changed. Try again.`,
        reload: false,
      };
  }
}

export const MoveSwitch = ({
  move,
  onMoved,
}: {
  move: MoveOffer;
  onMoved: () => void;
}) => {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<{ title: string; body: string } | null>(
    null,
  );

  const done = useCallback(() => {
    onMoved();
    void events.emit(DECISION_EVENT).catch(() => undefined);
  }, [onMoved]);

  const run = useCallback(async () => {
    setBusy(true);
    setShown(null);
    try {
      const result = await invoke("moveSwitch", {
        issueKey: move.issueKey,
        to: move.to,
        today: localToday(),
      });
      if (result.ok) {
        setOpen(false);
        showFlag({
          id: `modelpin-move-${Date.now()}`,
          type: "success",
          title: result.already
            ? `${result.issueKey} is already in ${result.to}`
            : `${result.issueKey} moved to ${result.to}`,
          description: `The release date of ${result.to} in Jira is before the retirement date.`,
          isAutoDismiss: true,
        });
        done();
        return;
      }
      const p = problem(result.error, move);
      if (p.reload) {
        // The reload changes or removes this warning, and the dialog with it, so the message goes in a flag.
        setOpen(false);
        showFlag({
          id: `modelpin-move-${Date.now()}`,
          type: "warning",
          title: p.title,
          description: p.body,
          isAutoDismiss: true,
        });
        done();
      } else setShown(p);
    } catch {
      setShown(problem("failed", move));
    } finally {
      setBusy(false);
    }
  }, [move, done]);

  return (
    <>
      <Inline>
        <Button
          onClick={() => {
            setShown(null);
            setOpen(true);
          }}
        >
          {`Move ${move.issueKey} to ${move.to}`}
        </Button>
      </Inline>
      <ModalTransition>
        {open && (
          <Modal onClose={() => !busy && setOpen(false)}>
            <ModalHeader>
              <ModalTitle>{`Move ${move.issueKey} to ${move.to}?`}</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Stack space="space.150">
                <Text>
                  {`Modelpin makes this change as you: it removes ${move.from} from ${move.issueKey}'s fix versions and adds ${move.to}. Fix versions dated before the retirement stay. Jira shows the change in its history and notifies its watchers as usual.`}
                </Text>
                {shown && (
                  <SectionMessage appearance="error" title={shown.title}>
                    <Text>{shown.body}</Text>
                  </SectionMessage>
                )}
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button
                appearance="subtle"
                isDisabled={busy}
                onClick={() => setOpen(false)}
              >
                Cancel
              </Button>
              <LoadingButton
                appearance="primary"
                isLoading={busy}
                onClick={() => void run()}
              >
                {`Move to ${move.to}`}
              </LoadingButton>
            </ModalFooter>
          </Modal>
        )}
      </ModalTransition>
    </>
  );
};
