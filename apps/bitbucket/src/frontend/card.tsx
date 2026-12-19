// The Modelpin card on a pull request (module `modelpin-pr-card`; DESIGN_SPEC 5). Everything shown comes from the
// `getCard` resolver, which reads the same report as the merge check; this file only lays it out.

import React, { useEffect, useState } from "react";
import ForgeReconciler, {
  Inline,
  Link,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
} from "@forge/react";
import { makeInvoke } from "@forge/bridge";
import type { CardView } from "../domain/card";

const invoke = makeInvoke<{ getCard: () => CardView }>();

const FAILED: CardView = {
  state: "unreadable",
  lozenge: null,
  pair: null,
  lines: [
    "Modelpin couldn't load its result for this pull request, so this card can't show it. Reload the page.",
  ],
  pipeline: null,
  title: "Couldn't load result",
};

const Card = () => {
  const [view, setView] = useState<CardView | null>(null);

  useEffect(() => {
    invoke("getCard")
      .then(setView)
      .catch(() => setView(FAILED));
  }, []);

  if (!view) return <Spinner label="Loading Modelpin result" delay={500} />;
  if (view.title)
    return (
      <SectionMessage appearance="warning" title={view.title}>
        {view.lines.map((line) => (
          <Text key={line}>{line}</Text>
        ))}
      </SectionMessage>
    );
  return (
    <Stack space="space.100">
      {(view.lozenge || view.pair) && (
        <Inline space="space.075" alignBlock="center" shouldWrap>
          {view.lozenge && (
            <Lozenge appearance={view.lozenge.appearance}>
              {view.lozenge.text}
            </Lozenge>
          )}
          {view.pair && <Text size="small">{view.pair}</Text>}
        </Inline>
      )}
      {view.lines.map((line) => (
        <Text key={line}>{line}</Text>
      ))}
      {view.pipeline && (
        <Link href={view.pipeline.href} openNewTab>
          {view.pipeline.text}
        </Link>
      )}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <Card />
  </React.StrictMode>,
);
