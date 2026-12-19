// A section's intro as one line, the rest behind Show more (8 Dec 2026 review: the Retiring models tab read as
// paragraphs). The lead says on its own what the section does; nothing a reader must know before acting goes in more.

import React, { useState } from "react";
import { Button, Inline, Stack, Text } from "@forge/react";

export const Intro = ({
  lead,
  more,
  size,
}: {
  lead: string;
  more: string;
  size?: "small";
}) => {
  const [open, setOpen] = useState(false);
  return (
    <Stack space="space.050">
      <Text size={size}>{open ? `${lead} ${more}` : lead}</Text>
      <Inline>
        <Button
          appearance="subtle"
          spacing="compact"
          onClick={() => setOpen(!open)}
        >
          {open ? "Show less" : "Show more"}
        </Button>
      </Inline>
    </Stack>
  );
};
