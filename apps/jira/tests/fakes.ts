// An in-memory Jira and app storage for the apply tests. `failOnce` makes one named port throw the first time it
// is called, to test redelivery after a crash at that step.

import { readFileSync } from "fs";
import { resolve } from "path";
import type { CheckEvent, ModelpinEvent, WatchEvent } from "@modelpin/contract";
import type {
  ApplyPorts,
  CreateRequest,
  Settable,
  Target,
} from "../src/domain/apply";
import { withOutcomeLine, type Doc } from "../src/domain/adf";
import { fillUpdate, setAccepted } from "../src/domain/fill";
import type { CheckrunRow, MigrationRow } from "../src/domain/migration";
import { JiraRefused } from "../src/domain/retry";

const GOLDEN = resolve(
  __dirname,
  "..",
  "..",
  "..",
  "relay",
  "tests",
  "fixtures",
  "events",
);

export function golden<T extends ModelpinEvent = ModelpinEvent>(
  name: string,
): T {
  return JSON.parse(
    readFileSync(resolve(GOLDEN, name, "event.json"), "utf8"),
  ) as T;
}

/** A check event for the demo repository, built from a golden one, with its own run key and links. */
export function demoCheck(
  overrides: Partial<CheckEvent["source"]> = {},
  runKey = "b".repeat(64),
): CheckEvent {
  const event = golden<CheckEvent>("regression");
  event.source = {
    ...event.source,
    ci: "bitbucket",
    repo_key: "bitbucket:modelpin-demo/support-bot",
    branch: "SUP-4-switch-model",
    pr_id: 14,
    pr_url: "https://bitbucket.org/modelpin-demo/support-bot/pull-requests/14",
    build_url:
      "https://bitbucket.org/modelpin-demo/support-bot/pipelines/results/52",
    build_number: "52",
    jira_keys: ["SUP-4"],
    history_keys: ["SUP-3", "SUP-2", "OTHER-9"],
    code_refs: ["app/model.txt"],
    ...overrides,
  };
  event.check = {
    ...event.check,
    run_key: runKey,
    from_model: "gpt-5.4-nano-2026-03-17",
    to_model: "gpt-6-luna",
  };
  return event;
}

export function demoWatch(
  models: string[] = ["gpt-5.4-nano-2026-03-17"],
  sentAt = "2026-11-09T06:00:00Z",
): WatchEvent {
  const event = golden<WatchEvent>("watch");
  const template = event.watch.models[0]!;
  event.source = {
    ...event.source,
    repo_key: "bitbucket:modelpin-demo/support-bot",
    branch: "main",
    commit: "3f2a9c1".padEnd(40, "0"),
  };
  event.sent_at = sentAt;
  event.watch.models = models.map((id) =>
    id === template.id
      ? template
      : {
          ...template,
          id,
          known: true,
          affected: false,
          status: "active",
          effective_status: "active",
          retired_at: null,
          days_remaining: null,
        },
  );
  return event;
}

export interface Issue {
  key: string;
  projectKey: string;
  summary: string;
  description: Doc;
  duedate?: string;
  labels?: string[];
  assignee?: string;
  /** A person changed the description (Jira's changelog names someone other than the app). */
  descriptionEdited?: boolean;
  /** Other fields a person changed, as Jira's changelog names them ("summary", "duedate"). */
  changedByPeople?: Set<string>;
  /** Fields the edit screen doesn't carry: Jira refuses an edit that sets them with 400. */
  refusesFields?: Set<string>;
  migrationId: string;
  createdAt: number;
  links: Set<string>;
  comments: { id: string; body: Doc; commentKey: string }[];
}

export class FakeWorld {
  issues = new Map<string, Issue>();
  migrations = new Map<string, MigrationRow>();
  checkruns = new Map<string, CheckrunRow>();
  values = new Map<string, unknown>();
  markers = new Map<string, Record<string, unknown>>();
  notes: { reason: string; detail?: string }[] = [];
  logs: Record<string, unknown>[] = [];
  now = 1_794_211_200_000;
  settableFields: Settable = { duedate: true, labels: true, assignee: true };
  /** Leads by "space|component", and "space|" for the space lead; the owner is the component's lead, else the space's. */
  owners = new Map<string, string>();
  /** Account ids Jira won't assign work to: a create that names one is refused with 400. */
  unassignable = new Set<string>();
  target: Target | null = { projectKey: "SUP", issueTypeId: "10002" };
  /** Repository scans' targets by event id (keys.scanEvent), as the web trigger records them. */
  scanTargets = new Map<string, Target>();
  relatesExists = true;
  /** Jira search hasn't caught up with new work items yet (it is eventually consistent). */
  searchLags = false;
  /** How many work items a scan read to fill in their dates and facts. */
  fillCalls = 0;
  private nextIssue = 10;
  private nextComment = 1000;
  private failures = new Set<string>();
  private refusals = new Map<string, number>();

  constructor() {
    for (const [key, project] of [
      ["SUP-2", "SUP"],
      ["SUP-3", "SUP"],
      ["SUP-4", "SUP"],
      ["OTHER-9", "OTHER"],
    ] as const) {
      this.issues.set(key, {
        key,
        projectKey: project,
        summary: key,
        description: { type: "doc", version: 1, content: [] },
        migrationId: "",
        createdAt: 0,
        links: new Set(),
        comments: [],
      });
    }
  }

  failOnce(port: keyof ApplyPorts): void {
    this.failures.add(port);
  }

  /** Jira refuses every call to the port with this status, before it changes anything. */
  refuse(port: keyof ApplyPorts, status: number): void {
    this.refusals.set(port, status);
  }

  /** Jira takes the port's calls again. */
  allow(port: keyof ApplyPorts): void {
    this.refusals.delete(port);
  }

  private maybeRefuse(port: keyof ApplyPorts): void {
    const status = this.refusals.get(port);
    if (status !== undefined) throw new JiraRefused(port, status);
  }

  private maybeFail(port: keyof ApplyPorts): void {
    if (this.failures.delete(port)) throw new Error(`${port} failed`);
  }

  migrationIssues(): Issue[] {
    return [...this.issues.values()].filter((i) => i.migrationId);
  }

  ports(): ApplyPorts {
    const w = this;
    return {
      getMigration: async (id) => w.migrations.get(id),
      putMigration: async (id, row) => {
        w.maybeFail("putMigration");
        w.migrations.set(id, row);
      },
      listMigrations: async (repoKey) =>
        [...w.migrations.entries()]
          .filter(([, row]) => row.repoKey === repoKey)
          .map(([id, row]) => ({ id, row })),
      getCheckrun: async (key) => w.checkruns.get(key),
      putCheckrun: async (key, row) => {
        w.checkruns.set(key, row);
      },
      putValue: async (key, value) => {
        w.values.set(key, value);
      },
      getMarker: async (key) => w.markers.get(key),
      setMarker: async (key, value) => {
        w.markers.set(key, value);
      },
      deleteMarker: async (key) => {
        w.markers.delete(key);
      },
      target: async () => w.target,
      scanTarget: async (eventId) => w.scanTargets.get(eventId) ?? null,
      note: async (reason, detail) => {
        w.notes.push({ reason, detail });
      },
      settable: async () => {
        w.maybeRefuse("settable");
        return w.settableFields;
      },
      owner: async (projectKey, componentName) => {
        w.maybeRefuse("owner");
        w.maybeFail("owner");
        // As adapters/panel.ts: the component's lead, else the space lead.
        return (
          (componentName !== null
            ? w.owners.get(`${projectKey}|${componentName}`)
            : undefined) ??
          w.owners.get(`${projectKey}|`) ??
          null
        );
      },
      createIssue: async (request: CreateRequest) => {
        w.maybeRefuse("createIssue");
        if (request.assignee && w.unassignable.has(request.assignee))
          throw new JiraRefused("createIssue", 400);
        const key = `${request.target.projectKey}-${w.nextIssue++}`;
        w.issues.set(key, {
          key,
          projectKey: request.target.projectKey,
          summary: request.summary,
          description: request.description,
          duedate: request.duedate,
          labels: request.labels,
          assignee: request.assignee,
          migrationId: request.migrationId,
          createdAt: w.now,
          links: new Set(),
          comments: [],
        });
        w.maybeFail("createIssue");
        return key;
      },
      setOutcomeLine: async (issueKey, line, note) => {
        w.maybeRefuse("setOutcomeLine");
        const issue = w.issues.get(issueKey);
        if (!issue) return "gone";
        if (issue.descriptionEdited) return "kept";
        issue.description = withOutcomeLine(issue.description, line, note);
        return "done";
      },
      fillDates: async (issueKey, fill) => {
        w.fillCalls += 1;
        w.maybeRefuse("fillDates");
        const issue = w.issues.get(issueKey);
        if (!issue) throw new JiraRefused("fillDates", 404);
        const people = new Set(issue.changedByPeople ?? []);
        if (issue.descriptionEdited) people.add("description");
        return setAccepted(fillUpdate(issue, fill, people), async (fields) => {
          if (Object.keys(fields).some((f) => issue.refusesFields?.has(f)))
            throw new JiraRefused("fillDates", 400);
          Object.assign(issue, fields);
        });
      },
      findCreatedIssue: async (projectKey, sinceMs, migrationId) =>
        w.searchLags
          ? null
          : ([...w.issues.values()].find(
              (i) =>
                i.projectKey === projectKey &&
                i.createdAt >= sinceMs &&
                i.migrationId === migrationId,
            )?.key ?? null),
      addComment: async (issueKey, body, commentKey) => {
        w.maybeRefuse("addComment");
        const issue = w.issues.get(issueKey);
        // Jira answers 404 for a work item that was deleted.
        if (!issue) throw new JiraRefused("addComment", 404);
        const id = String(w.nextComment++);
        issue.comments.push({ id, body, commentKey });
        w.maybeFail("addComment");
        return id;
      },
      findComment: async (issueKey, commentKey) =>
        w.issues
          .get(issueKey)
          ?.comments.find((c) => c.commentKey === commentKey)?.id ?? null,
      projectsOf: async (issueKeys) => {
        const found = new Map<string, string>();
        for (const key of issueKeys) {
          const issue = w.issues.get(key);
          if (issue) found.set(key, issue.projectKey);
        }
        return found;
      },
      linkedKeys: async (issueKey) =>
        new Set(w.issues.get(issueKey)?.links ?? []),
      hasLinkType: async (name) => name === "Relates" && w.relatesExists,
      link: async (issueKey, otherKey) => {
        w.maybeRefuse("link");
        w.issues.get(issueKey)!.links.add(otherKey);
        w.issues.get(otherKey)!.links.add(issueKey);
      },
      nowMs: () => w.now,
      log: (entry) => w.logs.push(entry),
    };
  }
}
