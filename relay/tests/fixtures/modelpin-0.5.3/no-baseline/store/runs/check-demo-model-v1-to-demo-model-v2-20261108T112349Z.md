❔ **Modelpin: could not measure — `demo-model-v1` → `demo-model-v2`**
Replayed 0 scenario(s) ×5 runs from canned offline traces (no API key); 4 scenario(s) had no usable baseline.

**NO USABLE BASELINE (4)** - never compared, and in no number below. Either none was recorded, or the one on disk was recorded against a different version of the scenario and would measure that edit, not the model (MP-05).
❗ `angry_customer` — not compared against `demo-model-v1` (see the run log for which of the causes above applies)
❗ `greeting` — not compared against `demo-model-v1` (see the run log for which of the causes above applies)
❗ `invoice_parse` — not compared against `demo-model-v1` (see the run log for which of the causes above applies)
❗ `refund_request` — not compared against `demo-model-v1` (see the run log for which of the causes above applies)


→ Nothing was compared, so nothing is known about `demo-model-v2`. This is NOT a clean result and NOT a regression -- it is the absence of a measurement. Record a baseline for `demo-model-v1` and re-run.