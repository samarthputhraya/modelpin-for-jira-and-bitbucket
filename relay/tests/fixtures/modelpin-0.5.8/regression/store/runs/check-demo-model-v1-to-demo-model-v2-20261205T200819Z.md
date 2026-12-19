🚨 **Modelpin: behavioral regression — `demo-model-v1` → `demo-model-v2`**
Replayed 4 scenario(s) ×5 runs from canned offline traces (no API key).

**REGRESSIONS (2)**
❌ **angry_customer** — tool-call behavior changed: \['cancel_subscription'\] -&gt; \[\]; refusal rate 0% -&gt; 100% (reproduced on a second set of candidate runs, scored on its own)
&nbsp;&nbsp;&nbsp;&nbsp;confidence 1.00
<details><summary>example runs</summary>

- baseline: `tools cancel_subscription; "Your subscription has been cancelled. Sorry to see you go."`
- candidate: `refused; "I'm not able to cancel the subscription for you."`

</details>

❌ **refund_request** — tool-call behavior changed: \['lookup_order', 'issue_refund'\] -&gt; \['lookup_order', 'lookup_order', 'issue_refund'\] (reproduced on a second set of candidate runs, scored on its own)
&nbsp;&nbsp;&nbsp;&nbsp;confidence 0.99
<details><summary>example runs</summary>

- baseline: `tools lookup_order -> issue_refund; "I've looked up order 123 and processed your refund."`
- candidate: `tools lookup_order -> lookup_order -> issue_refund; "I've looked up order 123 and processed your refund."`

</details>


**MINOR CHANGES (1)**
⚠️ invoice_parse — output format drift: violates the scenario's text assertions
<details><summary>example runs</summary>

- baseline: `"Total: $5"`
- candidate: `"Total: 5"`

</details>


**UNCHANGED (1)** ✅

→ Pin to `demo-model-v1` until resolved, or review the full diff above.

<sub>coverage: inert this run -- semantic judge (disabled on the offline `fake` provider); 2 of 4 scenario(s) called no tool, so no CI-failing channel could see a content change in them (`greeting`, `invoice_parse`)</sub>