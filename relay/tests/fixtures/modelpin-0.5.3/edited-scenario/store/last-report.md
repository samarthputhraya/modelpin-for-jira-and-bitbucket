⚠️ **Modelpin: minor changes — `demo-model-v1` → `demo-model-v2`**
Replayed 2 scenario(s) ×5 runs from canned offline traces (no API key); 2 scenario(s) had no usable baseline.

**NO USABLE BASELINE (2)** - never compared, and in no number below. Either none was recorded, or the one on disk was recorded against a different version of the scenario and would measure that edit, not the model (MP-05).
❗ `angry_customer` — not compared against `demo-model-v1` (see the run log for which of the causes above applies)
❗ `refund_request` — not compared against `demo-model-v1` (see the run log for which of the causes above applies)

**MINOR CHANGES (1)**
⚠️ invoice_parse — output format drift: violates the scenario's text assertions
<details><summary>example runs</summary>

- baseline: `"Total: $5"`
- candidate: `"Total: 5"`

</details>

**UNCHANGED (1)** ✔ — on the channels that were live; no CI-failing channel could see a content change

→ Pin to `demo-model-v1` until resolved, or review the full diff above. These are minor changes: they do not fail the build, so the decision is yours.

<sub>coverage: inert this run -- tool trajectory + arguments (2 scenario(s) declare `tools` but no run called one); semantic judge (disabled on the offline `fake` provider); 4 of 4 scenario(s) called no tool, so no CI-failing channel could see a content change in them (`angry_customer`, `greeting`, `invoice_parse`, `refund_request`)</sub>