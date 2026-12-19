// Configuration form of the Automation action "List retiring models" (input withinDays, optional integer).

import React from "react";
import ForgeReconciler from "@forge/react";
import { daysFrom } from "../domain/automation";
import { ActionForm, type FieldSpec } from "./automation-form";

const WITHIN_DAYS: FieldSpec = {
  name: "withinDays",
  label: "Within days",
  helper:
    "Only models that retire within this many days, or have already retired. Leave it empty to list every model Modelpin tracks.",
  type: "number",
  check: (value) =>
    value.trim() === "" || daysFrom(value) !== null
      ? null
      : "Enter a whole number of days, from 0 to 99999.",
  // Empty means no filter. Anything else is submitted as shown: a whole number as a number, the rest as text, which
  // Automation's integer check refuses to save.
  toInputs: (value): Record<string, string | number> => {
    const text = value.trim();
    if (text === "") return {};
    const days = daysFrom(text);
    return { withinDays: days ?? text };
  },
};

ForgeReconciler.render(
  <React.StrictMode>
    <ActionForm spec={WITHIN_DAYS} />
  </React.StrictMode>,
);
