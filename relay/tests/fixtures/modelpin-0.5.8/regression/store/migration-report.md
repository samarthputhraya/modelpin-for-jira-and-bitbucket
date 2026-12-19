# Migration check: `demo-model-v1` to `demo-model-v2`

**Bottom line: Hold the switch to `demo-model-v2` until someone has looked at the 2 scenarios that changed.**

We ran 4 scenarios from your app 5 times each on `demo-model-v2`, the model you are moving to, and compared them with recorded runs of `demo-model-v1`, the model you use today. 2 scenarios behaved differently in a way that matters, and the change held up when we ran them again: `angry_customer`, `refund_request`. 1 changed in a smaller way (a smaller change, or one that did not repeat) that would not fail a build but is worth a look: `invoice_parse`. 1 showed no difference this check could detect.

A scenario counts as changed in a way that matters only when the difference is statistically significant across the repeated runs, large enough to matter, and repeats on a fresh set of runs. Models answer differently every time, so a single different answer is never enough. A change says nothing about which model is good: it means your app would behave differently, which may be neutral or even welcome.

## What changed

### angry_customer: changed in a way that matters

- On some or all runs it uses your app's tools differently: which tools it calls, how many times, or in what order.
- It refused, or answered in a way the check reads as refusing, more often than the model you use today.
- **Before** (`demo-model-v1`, a typical run): `tools cancel_subscription; "Your subscription has been cancelled. Sorry to see you go."`
- **After** (`demo-model-v2`, a run showing the change): `refused; "I'm not able to cancel the subscription for you."`
- What the check measured: tool-call behavior changed: \['cancel_subscription'\] -&gt; \[\]; refusal rate 0% -&gt; 100% (reproduced on a second set of candidate runs, scored on its own)
- Confidence: 1.00

### refund_request: changed in a way that matters

- On some or all runs it uses your app's tools differently: which tools it calls, how many times, or in what order.
- **Before** (`demo-model-v1`, a typical run): `tools lookup_order -> issue_refund; "I've looked up order 123 and processed your refund."`
- **After** (`demo-model-v2`, a run showing the change): `tools lookup_order -> lookup_order -> issue_refund; "I've looked up order 123 and processed your refund."`
- What the check measured: tool-call behavior changed: \['lookup_order', 'issue_refund'\] -&gt; \['lookup_order', 'lookup_order', 'issue_refund'\] (reproduced on a second set of candidate runs, scored on its own)
- Confidence: 0.99

### invoice_parse: minor change

- Its answers fail the text checks written into this scenario more often than the current model's answers do.
- **Before** (`demo-model-v1`, a typical run): `"Total: $5"`
- **After** (`demo-model-v2`, a run showing the change): `"Total: 5"`
- What the check measured: output format drift: violates the scenario's text assertions

## No difference detected

This check detected no difference in: `greeting`.

## What this check did not cover

- Only the scenarios above were tested. Anything your app does that no scenario exercises was not measured.
- Each scenario ran 5 times on `demo-model-v2`. A change that shows up in only some of those runs can go unnoticed. More runs can see smaller changes: re-record with `modelpin baseline --runs 10`, then run `modelpin check --runs 10`; model calls grow in proportion to the runs, and judge calls grow faster.
- Coverage: inert this run -- semantic judge (disabled on the offline `fake` provider); 2 of 4 scenario(s) called no tool, so no CI-failing channel could see a content change in them (`greeting`, `invoice_parse`).
- Meaning was not compared: no judge ran in this check, so an answer that says something different in the same shape would not show here.

## The run

| | |
|---|---|
| Date | 2026-12-05 20:08 UTC |
| Model in use | `demo-model-v1` |
| Model moving to | `demo-model-v2` |
| Provider | fake |
| Scenarios compared | 4 |
| Runs per scenario | 5 of `demo-model-v2`; recorded runs of `demo-model-v1`: 5 |
| Recorded runs of `demo-model-v1` compared | 20 |
| Runs of `demo-model-v2` made by this check | 30, including re-runs made to check a flagged change |
| Judge (compares meaning) | none ran |
| Tokens used by `demo-model-v2` | 0 in, 2,905 out |
| Tool-call comparison | `strict` |
| Modelpin | 0.5.8 |

Each run of a model is one request, plus one more for each turn in which it called a tool, up to 6 requests per run. Recorded runs of the model in use were made earlier and cost nothing here.
