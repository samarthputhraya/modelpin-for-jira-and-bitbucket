// The CI snippets the Setup tab shows (BUILD_BRIEF 8.3, DESIGN_SPEC 4.3 step 3). The Bitbucket snippet is the one
// the demo repository runs, with relay 0.2.1's modelpin-decision step (the merge gate, domain/gate.ts); the GitHub one ran as written in samarthputhraya/support-bot-actions on 15 Nov 2026
// (LIVE_RUNS), on relay 0.1.x. Each marks the one line to edit, MODELPIN_MODEL_FILE.

export const MODEL_FILE_LINE = 'MODELPIN_MODEL_FILE="app/model.txt"';

/**
 * The relay both snippets install. The GitHub one pinned 0.1.2 until 13 Dec 2026 (Harsha's test: two versions on one
 * page): 0.2.x added only Bitbucket steps (`decision`, and the report's run link), and on all 18 relay fixture cases
 * (Modelpin 0.5.3 and 0.5.8) the 0.1.2 and 0.2.1 wheels build the same GitHub Actions event, relay_version aside.
 */
export const RELAY_VERSION = "0.2.1";

export const BITBUCKET_SNIPPET = `image: python:3.12

clone:
  depth: full                    # full history lets Modelpin find work item keys in recent commits

pipelines:
  pull-requests:
    '**':
      - step:
          name: Modelpin model check
          caches: [pip]
          script:
            - export ${MODEL_FILE_LINE}   # edit: the file in your repository that holds the model id
            - pip install "modelpin[providers]==0.5.8" "modelpin-relay==${RELAY_VERSION}"
            - test -s "$MODELPIN_MODEL_FILE" || { echo "MODELPIN_MODEL_FILE names a file that isn't in this repository ($MODELPIN_MODEL_FILE)"; exit 1; }
            - git fetch origin "$BITBUCKET_PR_DESTINATION_BRANCH"
            - if git diff --quiet FETCH_HEAD -- "$MODELPIN_MODEL_FILE" modelpin.yaml scenarios/ .modelpin/; then modelpin-relay skip --reason "No model or scenario change in this pull request"; exit 0; fi
            - export MODELPIN_CANDIDATE="$(tr -d '[:space:]' < "$MODELPIN_MODEL_FILE")"
            - start=$(date +%s); modelpin-relay pending || echo "Modelpin couldn't post the pending report; the check still runs"; code=0; modelpin check --to "$MODELPIN_CANDIDATE" || code=$?; modelpin-relay publish --exit-code "$code" --since "$start" --to "$MODELPIN_CANDIDATE" || echo "Modelpin's relay reported a problem; the line above says whether Bitbucket, Jira or both missed this result"; exit $code
  custom:
    modelpin-watch:
      - step:
          name: Modelpin watch
          caches: [pip]
          script:
            - pip install "modelpin==0.5.8" "modelpin-relay==${RELAY_VERSION}"
            - modelpin watch --scan --json > modelpin-watch.json || true
            - modelpin-relay publish-watch --input modelpin-watch.json || echo "Modelpin couldn't publish this scan, so Jira won't show it; see the error above"
    modelpin-decision:           # run on the pull request's branch after recording a decision in Jira
      - step:
          name: Modelpin decision from Jira
          script:
            - pip install "modelpin-relay==${RELAY_VERSION}"
            - modelpin-relay decision
`;

// Actions pinned to full commit SHAs (BUILD_BRIEF 8.3), looked up on 9 Nov 2026: actions/checkout v7.0.1 and
// actions/setup-python v7.1.0; Modelpin's own action v0.5.8 by its tag's commit (audit V-2: the step that holds the
// provider key never runs whatever the tag points to later), read on 6 Dec 2026 from PyPI's provenance for both 0.5.8
// files: source ref refs/tags/v0.5.8 at e88a307 (docs/ENGINE_058_TEST.md, Sources). The Action's modelpin-spec still
// defaults to an unpinned install in 0.5.8, so the snippet pins it. pull-requests: write is the check's job's alone.
export const GITHUB_SNIPPET = `name: Modelpin model check
on:
  pull_request:
  workflow_dispatch:             # Actions, Modelpin model check, Run workflow: the retirement scan below

permissions:
  contents: read

jobs:
  modelpin:
    if: github.event_name == 'pull_request'
    runs-on: ubuntu-latest
    permissions:
      contents: read
      pull-requests: write       # Modelpin's action posts its report on the pull request; only this job needs it
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1   # v7.0.1
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: actions/setup-python@6d4fd22b20465ccc0f7354476588e8df7c9ca0e0   # v7.1.0
        with:
          python-version: "3.12"
      - env:
          ${MODEL_FILE_LINE.replace("=", ": ")}   # edit: the file in your repository that holds the model id
        run: |
          test -s "$MODELPIN_MODEL_FILE" || { echo "MODELPIN_MODEL_FILE names a file that isn't in this repository ($MODELPIN_MODEL_FILE)"; exit 1; }
          echo "MODELPIN_START=$(date +%s)" >> "$GITHUB_ENV"
          echo "MODELPIN_CANDIDATE=$(tr -d '[:space:]' < "$MODELPIN_MODEL_FILE")" >> "$GITHUB_ENV"
      - id: modelpin
        uses: samarthputhraya/Modelpin@e88a307dd6acdf7f6188211edf26ad57d4237023   # v0.5.8, pinned by commit
        env:
          OPENAI_API_KEY: \${{ secrets.OPENAI_API_KEY }}   # edit if you don't use OpenAI: your provider's key
        with:
          to: \${{ env.MODELPIN_CANDIDATE }}
          modelpin-spec: "modelpin[providers]==0.5.8"
          fail-on-regression: "false"
      - if: always()
        env:
          MODELPIN_WEBHOOK_URL: \${{ secrets.MODELPIN_WEBHOOK_URL }}
          MODELPIN_WEBHOOK_SECRET: \${{ secrets.MODELPIN_WEBHOOK_SECRET }}
          MP_CODE: \${{ steps.modelpin.outputs.verdict-exit-code }}
        run: |
          pip install "modelpin-relay==${RELAY_VERSION}"
          rm -f "$RUNNER_TEMP/modelpin-outcome.txt"
          modelpin-relay publish --exit-code "$MP_CODE" --since "$MODELPIN_START" --to "$MODELPIN_CANDIDATE" --outcome-file "$RUNNER_TEMP/modelpin-outcome.txt" || echo "::warning::Modelpin's relay reported a problem; see the log above"
      - if: always()
        run: test "$(cat "$RUNNER_TEMP/modelpin-outcome.txt" 2>/dev/null)" = "clean"
  modelpin-watch:
    if: github.event_name == 'workflow_dispatch'
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1   # v7.0.1
        with:
          persist-credentials: false
      - uses: actions/setup-python@6d4fd22b20465ccc0f7354476588e8df7c9ca0e0   # v7.1.0
        with:
          python-version: "3.12"
      - env:
          MODELPIN_WEBHOOK_URL: \${{ secrets.MODELPIN_WEBHOOK_URL }}
          MODELPIN_WEBHOOK_SECRET: \${{ secrets.MODELPIN_WEBHOOK_SECRET }}
        run: |
          pip install "modelpin==0.5.8" "modelpin-relay==${RELAY_VERSION}"
          modelpin watch --scan --json > modelpin-watch.json || true
          modelpin-relay publish-watch --input modelpin-watch.json || echo "::warning::Modelpin couldn't publish this scan, so Jira won't show it; see the error above"
`;

/** The 1-based line holding MODELPIN_MODEL_FILE, for CodeBlock's `highlight`. */
export function modelFileLine(snippet: string): number {
  return (
    snippet
      .split("\n")
      .findIndex((line) => line.includes("MODELPIN_MODEL_FILE")) + 1
  );
}
