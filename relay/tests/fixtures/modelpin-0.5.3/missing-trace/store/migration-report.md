# Migration check: `demo-model-v1` to `demo-model-v3`

**Bottom line: Incomplete: nothing could be compared, so this check clears nothing.**

No scenario could be compared between `demo-model-v1`, the model you use today, and `demo-model-v3`, the model you are moving to. 4 more scenarios were not compared at all; they are listed under what this check did not cover.

A scenario counts as changed in a way that matters only when the difference is statistically significant across the repeated runs, large enough to matter, and repeats on a fresh set of runs. Models answer differently every time, so a single different answer is never enough. A change says nothing about which model is good: it means your app would behave differently, which may be neutral or even welcome.

## What this check did not cover

- Only the scenarios above were tested. Anything your app does that no scenario exercises was not measured.
- 4 scenario(s) were never replayed - the provider rejected them - so `demo-model-v3` is NOT fully cleared: `angry_customer`, `greeting`, `invoice_parse`, `refund_request`. A rejected scenario is not a passing one; re-run, or fix what the provider named.
- Meaning was not compared: no judge ran in this check, so an answer that says something different in the same shape would not show here.

## The run

| | |
|---|---|
| Date | 2026-11-08 11:23 UTC |
| Model in use | `demo-model-v1` |
| Model moving to | `demo-model-v3` |
| Provider | fake |
| Scenarios compared | 0 |
| Runs per scenario | 5 of `demo-model-v3`; recorded runs of `demo-model-v1`: - |
| Recorded runs of `demo-model-v1` compared | 0 |
| Runs of `demo-model-v3` made by this check | 0, including re-runs made to check a flagged change |
| Judge (compares meaning) | none ran |
| Tokens used by `demo-model-v3` | 0 in, 0 out |
| Tool-call comparison | `strict` |
| Modelpin | 0.5.3 |

Each run of a model is one request, plus one more for each turn in which it called a tool, up to 6 requests per run. Recorded runs of the model in use were made earlier and cost nothing here.
