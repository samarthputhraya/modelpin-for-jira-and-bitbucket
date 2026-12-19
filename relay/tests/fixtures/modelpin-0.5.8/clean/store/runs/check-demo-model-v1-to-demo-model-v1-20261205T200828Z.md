✅ **Modelpin: no behavioral change — `demo-model-v1` → `demo-model-v1`**
Replayed 4 scenario(s) ×5 runs from canned offline traces (no API key).

**UNCHANGED (4)** ✅

→ No behavioral regressions found in the 2 scenario(s) where a CI-failing channel could see a change in content; in 2 no run called a tool, so none was live (`greeting`, `invoice_parse`) and `demo-model-v1` is only partially cleared. A wrong-but-confident answer in those would have passed.

<sub>coverage: inert this run -- semantic judge (disabled on the offline `fake` provider); 2 of 4 scenario(s) called no tool, so no CI-failing channel could see a content change in them (`greeting`, `invoice_parse`)</sub>