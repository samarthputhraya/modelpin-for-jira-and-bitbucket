// App A: the merge check (module `modelpin-merge-check`, BUILD_BRIEF section 6, on merge only) and the pull request
// card (module `modelpin-pr-card`, feature 7). Both read the same report the same way.
//
// Reads the pull request's head commit, resolves its full hash (a 12-character hash isn't guaranteed unique;
// DECISIONS, 8 Nov 2026), then the `modelpin-check` Code Insights report on that commit and, for a regression, its
// annotations for the first regressed scenario. The decision and the card are the pure `decide` and `cardView` in
// ./domain. Logs carry the outcome and HTTP statuses only: no hashes, names or report text.

import api, { route } from "@forge/api";
import Resolver from "@forge/resolver";
import { cardView, type CardView } from "./domain/card";
import { decide, firstRegressed, type ReportRead } from "./domain/decide";

type BitbucketPath = Parameters<
  ReturnType<typeof api.asApp>["requestBitbucket"]
>[0];

export interface MergeCheckEvent {
  workspace?: { uuid?: unknown };
  repository?: { uuid?: unknown };
  pullrequest?: { id?: unknown };
  trigger?: { type?: unknown };
}

export interface MergeCheckResult {
  success: boolean;
  message?: string;
}

const REPORT_ID = "modelpin-check";
const UUID = /^\{[0-9a-fA-F-]{36}\}$/;
const SHORT_OR_FULL_HASH = /^[0-9a-f]{7,40}$/;
const FULL_HASH = /^[0-9a-f]{40}$/;

async function read(
  path: BitbucketPath,
): Promise<{ status: number; body: unknown }> {
  const res = await api.asApp().requestBitbucket(path, {
    headers: { Accept: "application/json" },
  });
  return { status: res.status, body: res.ok ? await res.json() : null };
}

function at(v: unknown, ...path: string[]): unknown {
  let cur: unknown = v;
  for (const key of path) {
    if (typeof cur !== "object" || cur === null) return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

async function readReport(
  ws: string,
  repo: string,
  prId: number,
): Promise<ReportRead> {
  const pr = await read(
    route`/2.0/repositories/${ws}/${repo}/pullrequests/${prId}`,
  );
  const hash = at(pr.body, "source", "commit", "hash");
  if (typeof hash !== "string" || !SHORT_OR_FULL_HASH.test(hash))
    return { kind: "unreadable" };
  const commit = await read(
    route`/2.0/repositories/${ws}/${repo}/commit/${hash}`,
  );
  const full = at(commit.body, "hash");
  if (typeof full !== "string" || !FULL_HASH.test(full))
    return { kind: "unreadable" };
  const report = await read(
    route`/2.0/repositories/${ws}/${repo}/commit/${full}/reports/${REPORT_ID}`,
  );
  let first: string | null = null;
  if (report.status === 200 && at(report.body, "result") === "FAILED") {
    const notes = await read(
      route`/2.0/repositories/${ws}/${repo}/commit/${full}/reports/${REPORT_ID}/annotations`,
    );
    first = notes.status === 200 ? firstRegressed(notes.body) : null;
  }
  return {
    kind: "report",
    status: report.status,
    body: report.body,
    firstRegressed: first,
  };
}

/** A Bitbucket UUID as the API path takes it, wrapped in {}; null when it isn't one. */
function wrapped(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const w = v.startsWith("{") ? v : `{${v}}`;
  return UUID.test(w) ? w : null;
}

/** The report for this pull request, or unreadable when the ids aren't valid or any read throws. */
async function readFor(
  workspace: unknown,
  repository: unknown,
  pullRequest: unknown,
): Promise<ReportRead> {
  const ws = wrapped(workspace);
  const repo = wrapped(repository);
  if (
    !ws ||
    !repo ||
    typeof pullRequest !== "number" ||
    !Number.isInteger(pullRequest) ||
    pullRequest <= 0
  )
    return { kind: "unreadable" };
  try {
    return await readReport(ws, repo, pullRequest);
  } catch {
    return { kind: "unreadable" };
  }
}

export async function mergeCheck(
  event: MergeCheckEvent,
): Promise<MergeCheckResult> {
  const read = await readFor(
    event?.workspace?.uuid,
    event?.repository?.uuid,
    event?.pullrequest?.id,
  );
  const decision = decide(read);
  console.log(
    JSON.stringify({
      op: "merge-check",
      trigger:
        typeof event?.trigger?.type === "string" ? event.trigger.type : null,
      reportStatus: read.kind === "report" ? read.status : "unreadable",
      success: decision.success,
    }),
  );
  return decision;
}

// The card's resolver reads ids only from the resolver context, which Forge documents as safe to authorize on
// (App context security), never from the frontend's payload. The card shows only the pull request it sits on.
const resolver = new Resolver();
resolver.define("getCard", async ({ context }): Promise<CardView> => {
  const ctx = context as {
    workspaceId?: unknown;
    extension?: {
      repository?: { uuid?: unknown };
      pullRequest?: { id?: unknown };
    };
  };
  const read = await readFor(
    ctx.workspaceId,
    ctx.extension?.repository?.uuid,
    ctx.extension?.pullRequest?.id,
  );
  const view = cardView(read);
  console.log(
    JSON.stringify({
      op: "pr-card",
      reportStatus: read.kind === "report" ? read.status : "unreadable",
      state: view.state,
    }),
  );
  return view;
});

export const cardResolver = resolver.getDefinitions();
