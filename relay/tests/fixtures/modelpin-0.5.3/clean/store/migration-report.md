# Migration check: `demo-model-v1` to `demo-model-v1`

**Bottom line: No harmful change was found, but this run could not see every kind of change; read what it did not cover before switching.**

We ran 4 scenarios from your app 5 times each on `demo-model-v1`, the model you are moving to, and compared them with recorded runs of `demo-model-v1`, the model you use today. 4 showed no difference this check could detect.

A scenario counts as changed in a way that matters only when the difference is statistically significant across the repeated runs, large enough to matter, and repeats on a fresh set of runs. Models answer differently every time, so a single different answer is never enough. A change says nothing about which model is good: it means your app would behave differently, which may be neutral or even welcome.

## No difference detected

This check detected no difference in: `angry_customer`, `greeting`, `invoice_parse`, `refund_request`.

## What this check did not cover

- Only the scenarios above were tested. Anything your app does that no scenario exercises was not measured.
- Each scenario ran 5 times on `demo-model-v1`. A change that shows up in only some of those runs can go unnoticed. More runs can see smaller changes: re-record with `modelpin baseline --runs 10`, then run `modelpin check --runs 10`; model calls grow in proportion to the runs, and judge calls grow faster.
- Coverage: inert this run -- semantic judge (disabled on the offline `fake` provider); 2 of 4 scenario(s) called no tool, so no CI-failing channel could see a content change in them (`greeting`, `invoice_parse`).
- Meaning was not compared: no judge ran in this check, so an answer that says something different in the same shape would not show here.

## The run

| | |
|---|---|
| Date | 2026-11-08 11:23 UTC |
| Model in use | `demo-model-v1` |
| Model moving to | `demo-model-v1` |
| Provider | fake |
| Scenarios compared | 4 |
| Runs per scenario | 5 of `demo-model-v1`; recorded runs of `demo-model-v1`: 5 |
| Recorded runs of `demo-model-v1` compared | 20 |
| Runs of `demo-model-v1` made by this check | 20, including re-runs made to check a flagged change |
| Judge (compares meaning) | none ran |
| Tokens used by `demo-model-v1` | 0 in, 1,305 out |
| Tool-call comparison | `strict` |
| Modelpin | 0.5.3 |

Each run of a model is one request, plus one more for each turn in which it called a tool, up to 6 requests per run. Recorded runs of the model in use were made earlier and cost nothing here.
