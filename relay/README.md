# modelpin-relay

Sends the results of [Modelpin](https://pypi.org/project/modelpin/) checks from CI to Jira and Bitbucket. It reads
the files Modelpin writes (run records, reports, the committed baseline, `modelpin watch --json` output) and the
repository's git history, builds one signed JSON event, and:

- in Bitbucket Pipelines, posts a `modelpin-check` Code Insights report on the commit (through the Pipelines
  proxy, so no credentials are needed);
- sends the event to Modelpin for Jira's web trigger, if `MODELPIN_WEBHOOK_URL` and `MODELPIN_WEBHOOK_SECRET` are
  set.

It never imports or changes Modelpin, never calls a model, and never sends prompts, message histories or tool
arguments. Tested with Modelpin 0.5.3 and 0.5.8; with any other version it prints one warning and carries on.
Apache-2.0.

## Commands

```text
modelpin-relay pending        Post the PENDING Code Insights report (Bitbucket only)
modelpin-relay skip           --reason TEXT [--config modelpin.yaml]
modelpin-relay publish        --exit-code CODE --since EPOCH --to MODEL [--from MODEL] [--provider NAME]
                              [--config modelpin.yaml] [--store-dir .modelpin] [--scenarios-dir DIR]
                              [--no-insights] [--no-event] [--dry-run] [--out DIR] [--sample]
                              [--outcome-file PATH]
modelpin-relay publish-watch  --input PATH [--no-event] [--dry-run] [--out DIR] [--sample]
modelpin-relay decision       Put the decision recorded in Jira onto this commit's failed report (Bitbucket only)
modelpin-relay version
common: [--ci auto|bitbucket|github|local] [--url-env NAME] [--secret-env NAME]
```

Pass `--exit-code` the exit code of `modelpin check` in the same step, and `--since` the step's start time
(`date +%s`). The relay uses a run record only if Modelpin wrote it during this step for this candidate with this
exit code; otherwise the outcome is `error`, never `clean`. Only `clean` passes.

Exit codes: 0 done (or nothing to send), 2 usage error, 5 a send failed. The relay never changes the check's own
exit code: end the CI step with that.

`decision` (0.2.1) closes the loop with Modelpin for Bitbucket's merge check. When a check fails, the merge waits
for a person: they read the evidence on the Jira work item and record a decision there. Then a custom pipeline runs
`modelpin-relay decision` on the same commit. It reads that commit's `modelpin-check` report, asks Modelpin for Jira
(same URL, same signature as the events; it sends only the repository, the commit, the run key and the two model IDs)
whether a go was recorded on the very check the report is from (`publish` keeps its run key on the end of the
report's link, `#modelpin-run-…`), still the switch's latest, on that commit, and writes the answer onto the report as a `Decision`
item. The report stays FAILED; the merge check allows it only with `Decision` go, and says a person recorded it. A
no-go is written too, and the merge stays blocked. A newer check on the commit replaces the report, so an old go
never carries over. The report holds the answer as of the step's last run: after changing a decision in Jira, run
the step again. Deleting the decision's comment doesn't undo it; recording a no-go does.

## Bitbucket Pipelines

```yaml
image: python:3.12

clone:
  depth: full # history_keys need commit history

pipelines:
  pull-requests:
    "**":
      - step:
          name: Modelpin model check
          caches: [pip]
          script:
            - export MODELPIN_MODEL_FILE="app/model.txt" # the file in your repository that holds the model id
            - pip install "modelpin[providers]==0.5.8" "modelpin-relay==0.2.*"
            - git fetch origin "$BITBUCKET_PR_DESTINATION_BRANCH"
            - if git diff --quiet FETCH_HEAD -- "$MODELPIN_MODEL_FILE" modelpin.yaml scenarios/ .modelpin/; then modelpin-relay skip --reason "No model or scenario change in this pull request"; exit 0; fi
            - export MODELPIN_CANDIDATE="$(tr -d '[:space:]' < "$MODELPIN_MODEL_FILE")"
            - start=$(date +%s); modelpin-relay pending || echo "Modelpin pending report failed"; code=0; modelpin check --to "$MODELPIN_CANDIDATE" || code=$?; modelpin-relay publish --exit-code "$code" --since "$start" --to "$MODELPIN_CANDIDATE" || echo "Modelpin publish failed"; exit $code
  custom:
    modelpin-decision: # run on the pull request's branch after recording a decision in Jira
      - step:
          name: Modelpin decision from Jira
          script:
            - pip install "modelpin-relay==0.2.*"
            - modelpin-relay decision
```

Store `MODELPIN_WEBHOOK_URL`, `MODELPIN_WEBHOOK_SECRET` and your provider key as secured repository variables.

## The event

The event is versioned (`"schema": "modelpin.atlassian/v1"`), and a field with no value is sent as `null`,
never left out. The body stays under 180,000 bytes: the relay shortens the migration report, then example outputs, then drops unchanged results,
and lists what it cut in `truncated`. Model ids, outputs and file paths come only from files the pull request and
Modelpin wrote; the relay reads only regular files inside the checkout and never follows a link.

## Verifying the signature

Each POST carries `X-Modelpin-Signature: t=<unix seconds>,v1=<hex>`, where `v1` is the hex HMAC-SHA256 of
`<t>.<raw body>`, keyed with the UTF-8 bytes of the secret exactly as shown in Modelpin for Jira's Setup tab.
A receiver checks the header is exactly `t=` ten digits, `,v1=` and 64 lowercase hex characters, rejects a `t`
more than 300 seconds from now, compares the HMAC in constant time, and rejects an `event_id` it has seen in the
last 15 minutes. Retries reuse the `event_id` with a fresh timestamp and signature.

```python
import hashlib, hmac
expected = hmac.new(secret.encode(), f"{t}.".encode() + body, hashlib.sha256).hexdigest()
ok = hmac.compare_digest(expected, v1)
```

## Development

```bash
python -m venv .venv && .venv/bin/pip install -e ".[dev]"
.venv/bin/python -m pytest && .venv/bin/ruff check . && .venv/bin/mypy --strict src
.venv/bin/python tests/golden.py      # regenerate the golden events after a change to the event
```

`scripts/capture_fixtures.sh [VERSION [MODELPIN]]` regenerates one Modelpin version's fixtures
(`tests/fixtures/modelpin-<VERSION>`, default 0.5.3) offline with Modelpin's `fake` provider. Pass the path to that
version's `modelpin` command, or set `MODELPIN_BIN`, when it is not the one in `.venv`. The tests run over every set.
