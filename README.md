# Modelpin for Jira and Bitbucket: source

The source of the Codegeist 2026 entry Modelpin for Jira and Bitbucket, as deployed. It is a read-only copy for
review: the working repository also holds planning notes, demo repositories and the film, which are not here, so
comments sometimes cite a document by name (for example `DECISIONS`, `SPIKES` or `LIVE_RUNS`) that this copy does
not include.

The checks themselves are run by Modelpin, an open-source command-line tool by the same author, released before
the contest (https://pypi.org/project/modelpin/). This copy is everything the entry adds around it.

## Layout

| Folder              | What it is                                                                                                                                                                                                      |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/jira`         | Modelpin for Jira (Forge, UI Kit): the Retiring models page, the work item panel and context box, the Rovo agent and actions, the MCP tools, the automation action, the web trigger that receives check results |
| `apps/bitbucket`    | Modelpin for Bitbucket (Forge): the merge check and the pull request card                                                                                                                                       |
| `apps/live-start`   | The small Forge app that starts the demo repository's live check for a Jira admin; the only Forge app that calls out (to GitHub)                                                                                |
| `packages/contract` | The event schema (v1) the relay sends and the Jira app accepts, with its validator and types                                                                                                                    |
| `relay`             | The Python relay that runs in the customer's own CI: reads Modelpin's output, signs the event, posts it to Jira                                                                                                 |

Domain logic sits in `apps/*/src/domain`: pure TypeScript with no Forge imports, tested on its own.

## Run the tests

Node.js 24 and Python 3.11 or later.

```
npm ci
npm test -w apps/jira
npm test -w apps/bitbucket
npm test -w apps/live-start
npm test -w packages/contract
npm run typecheck

cd relay
python -m venv .venv
.venv/bin/pip install -e ".[dev]"
.venv/bin/python -m pytest
```

## Licence

- `apps/` and `packages/`: the Functional Source License 1.1, with the Apache License 2.0 as its future licence
  (FSL-1.1-ALv2, `LICENSE.md`). You may use, change and run them for any purpose except a competing commercial
  product or service, including running your own copy inside your company. Each version becomes Apache-2.0 two
  years after it is published here.
- `relay/`: the Apache License 2.0 (`relay/LICENSE`), as published.
- `scripts/registry/`: dumps of the Modelpin engine's model registry, under the engine's Apache License 2.0.

No licence here grants the Modelpin name.
