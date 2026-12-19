// Configuration form of the Automation action "Get migration evidence" (input issueKey, required string). The key
// isn't checked against a work item key pattern here: a smart value such as {{issue.key}} must pass, and Automation
// resolves it only when the rule runs. The action checks the resolved key, as the rule's user.

import React from "react";
import ForgeReconciler from "@forge/react";
import { ActionForm, type FieldSpec } from "./automation-form";

const ISSUE_KEY_FIELD: FieldSpec = {
  name: "issueKey",
  label: "Work item key",
  helper:
    "A Modelpin migration work item, such as SUP-6, or {{issue.key}} for the work item the rule runs on.",
  placeholder: "{{issue.key}}",
  check: (value) =>
    value.trim() === ""
      ? "Enter a work item key or a smart value."
      : value.trim().length > 255
        ? "Use 255 characters or fewer."
        : null,
  // Submitted even when empty, so Automation's own required check refuses to save a rule without a key.
  toInputs: (value) => ({ issueKey: value.trim() }),
};

ForgeReconciler.render(
  <React.StrictMode>
    <ActionForm spec={ISSUE_KEY_FIELD} />
  </React.StrictMode>,
);
