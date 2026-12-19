# Migration check: `demo-model-v1` to `demo-model-v2`

**Bottom line: Incomplete: no harmful change was found, but part of the app was not measured, so `demo-model-v2` is not cleared yet.**

We ran 2 scenarios from your app 5 times each on `demo-model-v2`, the model you are moving to, and compared them with recorded runs of `demo-model-v1`, the model you use today. 1 changed in a smaller way (a smaller change, or one that did not repeat) that would not fail a build but is worth a look: `invoice_parse`. 1 showed no difference this check could detect. 2 more scenarios were not compared at all; they are listed under what this check did not cover.

A scenario counts as changed in a way that matters only when the difference is statistically significant across the repeated runs, large enough to matter, and repeats on a fresh set of runs. Models answer differently every time, so a single different answer is never enough. A change says nothing about which model is good: it means your app would behave differently, which may be neutral or even welcome.

## What changed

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
- 2 scenario(s) had no USABLE baseline for `demo-model-v1` — none recorded, or recorded against a different version of the scenario (MP-05) — and were never compared, so `demo-model-v2` is NOT fully cleared: `angry_customer`, `refund_request`. An unmeasured scenario is not a passing one; record a baseline to include it.
- Coverage: inert this run -- tool trajectory + arguments (2 scenario(s) declare `tools` but no run called one); semantic judge (disabled on the offline `fake` provider); 4 of 4 scenario(s) called no tool, so no CI-failing channel could see a content change in them (`angry_customer`, `greeting`, `invoice_parse`, `refund_request`).
- Meaning was not compared: no judge ran in this check, so an answer that says something different in the same shape would not show here.

## The run

| | |
|---|---|
| Date | 2026-11-08 11:23 UTC |
| Model in use | `demo-model-v1` |
| Model moving to | `demo-model-v2` |
| Provider | fake |
| Scenarios compared | 2 |
| Runs per scenario | 5 of `demo-model-v2`; recorded runs of `demo-model-v1`: 5 |
| Recorded runs of `demo-model-v1` compared | 20 |
| Runs of `demo-model-v2` made by this check | 10, including re-runs made to check a flagged change |
| Judge (compares meaning) | none ran |
| Tokens used by `demo-model-v2` | 0 in, 105 out |
| Tool-call comparison | `strict` |
| Modelpin | 0.5.3 |

Each run of a model is one request, plus one more for each turn in which it called a tool, up to 6 requests per run. Recorded runs of the model in use were made earlier and cost nothing here.
