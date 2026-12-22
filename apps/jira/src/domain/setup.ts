// The Setup tab's logic, pure behind ports so the admin gate is
// tested for every action. Only Jira admins (Administer Jira) see the URL, the secret state or health, or change
// anything; the check runs server-side on every call, never through display conditions.
// Nothing here logs a secret, the web trigger URL or a user: log lines carry the action and its outcome only.

import type {
  AdminSetup,
  Defaults,
  FieldId,
  HealthRow,
  HealthView,
  MappingInput,
  ProjectOption,
  Refusal,
  RefusalReason,
  RepositoryRow,
  SetupView,
  WorkTypeOption,
} from "../shared/setup";
import { isAddedRepo } from "./copy";
import { asHealth, BEFORE_AUTH, type RejectReason } from "./health";
import { isLiveRepo } from "./live";
import { RELAY_VERSION } from "./snippets";

/** The schema's `source.repo_key` rule (packages/contract schema; a test keeps the two equal). */
export const REPO_KEY_PATTERN =
  /^((bitbucket|github):[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+|local:[^/\\]{1,200})$/;
export const REPO_KEY_MAX = 300;
const PROJECT_KEY = /^[A-Z][A-Z0-9_]{1,49}$/;
const ISSUE_TYPE_ID = /^[0-9]{1,18}$/;
const SECRET = /^[0-9a-f]{64}$/;

export interface StoredConfig {
  defaultProjectKey?: string;
  defaultIssueTypeId?: string;
  defaultProjectName?: string;
  defaultIssueTypeName?: string;
  defaultLeftOut?: FieldId[];
}

export interface StoredMapping {
  repoKey: string;
  projectKey: string;
  issueTypeId: string;
  updatedAt: number;
}

export interface SetupPorts {
  /** Administer Jira for the calling user; throws if Jira can't answer (the page then shows its error state). */
  isAdmin(): Promise<boolean>;
  webTriggerUrl(): Promise<string>;
  secretExists(): Promise<boolean>;
  secretCreatedAt(): Promise<number | null>;
  /** "exists" only for mode "create" when a secret is already stored. */
  storeSecret(
    value: string,
    mode: "create" | "rotate",
  ): Promise<"stored" | "exists">;
  /** 32 random bytes, hex-encoded. */
  randomSecret(): string;
  readConfig(): Promise<StoredConfig>;
  writeConfig(config: StoredConfig): Promise<void>;
  readHealth(): Promise<unknown>;
  listMappings(): Promise<StoredMapping[]>;
  putMapping(mapping: StoredMapping): Promise<void>;
  deleteMapping(repoKey: string): Promise<void>;
  /** Repositories that have migrations, with the time of their latest update; null if they couldn't be read. */
  recentRepositories(): Promise<{ repoKey: string; at: number }[] | null>;
  /** Spaces the calling user can create work items in; `complete` is false when there were more than were read. */
  projects(): Promise<{ projects: ProjectOption[]; complete: boolean }>;
  /** One space, if the calling user can create work items in it. */
  project(projectKey: string): Promise<ProjectOption | null>;
  /** Work types the calling user can create in the space (no subtasks); null if the space isn't available. */
  workTypes(projectKey: string): Promise<WorkTypeOption[] | null>;
  /** Field ids on the space's create screen for the work type, as the app sees them (it creates the items). */
  createFields(projectKey: string, issueTypeId: string): Promise<Set<string>>;
  nowMs(): number;
  log(entry: Record<string, unknown>): void;
}

// ---- Health -------------------------------------------------------------------------------------------------

const SIGNATURE = {
  label: "Signature check failed",
  next: "If the pipeline is for this site, set its MODELPIN_WEBHOOK_SECRET to the current secret from step 2. If it's for another site, set its MODELPIN_WEBHOOK_URL to that site's URL.",
};
const INVALID = {
  label: "Not a valid Modelpin event",
  next: `Check that the pipeline installs modelpin-relay ${RELAY_VERSION} as in step 3.`,
};

/** Reasons that mean the same thing to an admin share a label and a next step. */
export const REJECT_LABELS: Record<
  RejectReason,
  { label: string; next: string }
> = {
  "malformed-signature": SIGNATURE,
  "stale-signature": SIGNATURE,
  "bad-signature": SIGNATURE,
  "no-secret": {
    label: "Sent before a signing secret existed",
    next: "Create the secret in step 2 if you haven't.",
  },
  "no-body": INVALID,
  "not-json": INVALID,
  schema: INVALID,
  sample: {
    label: "Marked as sample data",
    next: "Sample data loads from this page only. Remove --sample from the pipeline's relay command.",
  },
  unmapped: {
    label: "Repository not mapped to a space",
    next: "Map it in step 5.",
  },
  "live-demo": {
    label: "Live demo result outside its request",
    next: "Live demo results are let in only for a live check started from the Live check and scan tab, once each. Start a new one there.",
  },
  "too-large": {
    label: "Over 190,000 bytes",
    next: `Use modelpin-relay ${RELAY_VERSION} as in step 3; it keeps results under the limit.`,
  },
  "store-failed": {
    label: "Result couldn't be stored",
    next: "Run the pipeline again.",
  },
};

const FIELD_NAMES: Record<FieldId, string> = {
  duedate: "a due date",
  labels: "labels",
  assignee: "an assignee",
};
export const FIELD_ORDER: readonly FieldId[] = [
  "duedate",
  "labels",
  "assignee",
];

/** "a", "a and b", "a, b and c". */
export function joinWords(words: string[]): string {
  if (words.length <= 1) return words[0] ?? "";
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

function noteLabel(reason: string, detail?: string): string {
  const status =
    detail && /^[0-9]{3}$/.test(detail) ? ` (status ${detail})` : "";
  switch (reason) {
    case "no-default-space":
      return "No default space was set, so Modelpin couldn't create a work item. Choose one in step 4; Modelpin tries again on that repository's next result.";
    case "create-refused":
      return `Jira refused to create a work item${status}, so a migration has no work item yet. Check that the space's create screen has no required field Modelpin doesn't fill. Modelpin tries again on the repository's next result; a model added by hand is tried again when it's added again.`;
    case "assignee-refused":
      return `Jira wouldn't assign a new work item to its owner${status}, so Modelpin created it unassigned. Check that the component lead or space lead can be assigned work items in that space.`;
    case "comment-refused":
      return `Jira refused a comment on a migration work item${status}, so it's missing one result. Check that the work item still exists and that the app can comment in its space.`;
    case "work-item-missing":
      return `Jira said migration work item ${detail && /^[A-Z][A-Z0-9_]+-[1-9][0-9]*$/.test(detail) ? detail : ""} no longer exists, so Modelpin opened a new one for the next result.`.replace(
        "item  no",
        "item no",
      );
    case "run-key-conflict":
      return "A result reused a run ID that belongs to another repository's migration, so Modelpin ignored it. Check that each pipeline sends its own runs.";
    case "same-model-check":
      return "A pull request checked a model against itself, for example after a new baseline. That tests no replacement, so no migration changed.";
    case "watch-inconclusive":
      return "A scan of a repository found no models or gave no result, so Modelpin didn't mark anything as no longer used. Check that modelpin.yaml lists the model.";
    case "link-refused":
      return `Jira refused to link related work items${status}, so they aren't linked. Check that the app can link work items in that space.`;
    case "dates-not-set":
      return `Modelpin learned a retirement date for a work item a check had opened earlier, but Jira refused to add the date and the model's retirement facts to it${status}; the next scan tries again. The Model migration box shows the date; set the due date by hand if you need it.`;
    case "work-items-deferred": {
      // "2:5" since 17 Nov 2026 (deferred, then the cap); a bare count from before doesn't say which cap it was under.
      const parts = /^([0-9]+)(?::([0-9]+))?$/.exec(detail ?? "");
      return `One scan reported more retiring models than Modelpin opens work items for at once${parts?.[2] ? ` (${parts[2]})` : ""}, so ${parts?.[1] ?? "some"} weren't opened yet. The next scan opens the next ones.`;
    }
    case "apply-failed":
      return "Modelpin couldn't finish applying a result to Jira, so a work item may be missing it. Modelpin tries again for up to 24 hours.";
    case "date-check-failed":
      return "The daily date check couldn't finish, so some reminders may not have been posted. It runs again tomorrow; Check dates now on the Retiring models tab runs it now.";
    case "no-relates-link-type":
      return "This site had no Relates link type, so Modelpin didn't link related work items. Add a link type named Relates in Jira's work item linking settings to change this.";
    case "fields-left-out": {
      const names = (detail ?? "")
        .split(",")
        .map((f) => FIELD_NAMES[f as FieldId] ?? null)
        .filter((f): f is string => f !== null);
      return names.length > 0
        ? `Modelpin created a work item without ${joinWords(names)}, because ${names.length > 1 ? "those fields aren't" : "that field isn't"} on the space's create screen. A space admin can add ${names.length > 1 ? "them" : "it"}.`
        : "Modelpin created a work item without some fields, because they aren't on the space's create screen. A space admin can add them.";
    }
    default:
      return "Modelpin couldn't finish updating a work item, so it may be missing the latest result.";
  }
}

export function healthView(stored: unknown): HealthView {
  const health = asHealth(stored);
  const rows = new Map<string, HealthRow>();
  for (const [reason, rejection] of Object.entries(health.rejected)) {
    const labels = REJECT_LABELS[reason as RejectReason];
    if (!labels || !rejection) continue;
    const { label, next } = labels;
    const row = rows.get(label) ?? {
      label,
      next,
      count: 0,
      atLeast: false,
      lastAt: 0,
    };
    row.count += rejection.count;
    row.atLeast ||= BEFORE_AUTH.has(reason as RejectReason);
    row.lastAt = Math.max(row.lastAt, rejection.lastAt);
    rows.set(label, row);
  }
  return {
    lastEvent:
      health.lastEventAt !== null && health.lastEventKind !== null
        ? { at: health.lastEventAt, kind: health.lastEventKind }
        : null,
    lastError:
      health.lastErrorAt !== null && health.lastErrorReason !== null
        ? {
            at: health.lastErrorAt,
            label:
              REJECT_LABELS[health.lastErrorReason]?.label ??
              "Reason not recorded",
          }
        : null,
    rejected: [...rows.values()].sort((a, b) => b.lastAt - a.lastAt),
    unmapped: health.unmapped.filter(
      (u) => typeof u?.repoKey === "string" && typeof u?.at === "number",
    ),
    notes: health.notes
      .filter((n) => typeof n?.reason === "string" && typeof n?.at === "number")
      .map((n) => ({ label: noteLabel(n.reason, n.detail), at: n.at })),
  };
}

// ---- Fields, repositories, validation ----------------------------------------------------------------------

export function leftOutFields(onScreen: Set<string>): FieldId[] {
  return FIELD_ORDER.filter((f) => !onScreen.has(f));
}

export function isRepoKey(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= REPO_KEY_MAX &&
    REPO_KEY_PATTERN.test(value)
  );
}

export function isProjectKey(value: unknown): value is string {
  return typeof value === "string" && PROJECT_KEY.test(value);
}

export function isIssueTypeId(value: unknown): value is string {
  return typeof value === "string" && ISSUE_TYPE_ID.test(value);
}

export function repositoryRows(
  mappings: StoredMapping[],
  recent: { repoKey: string; at: number }[],
  unmapped: { repoKey: string; at: number }[],
  defaultProjectKey: string | undefined,
): RepositoryRow[] {
  const seen = new Map<string, number>();
  for (const r of [...recent, ...unmapped])
    seen.set(r.repoKey, Math.max(seen.get(r.repoKey) ?? 0, r.at));
  const rows = new Map<string, RepositoryRow>();
  for (const m of mappings)
    rows.set(m.repoKey, {
      repoKey: m.repoKey,
      projectKey: m.projectKey,
      status: "mapped",
      lastSeenAt: seen.get(m.repoKey) ?? null,
    });
  const anyMapping = mappings.length > 0;
  for (const [repoKey, at] of seen) {
    if (rows.has(repoKey)) continue;
    // A model a Jira admin added has no pipeline behind it, so it isn't a repository to map: its key ("added:" and the
    // space) would read as one, with a Map button that does nothing useful.
    if (isAddedRepo(repoKey)) continue;
    // The live demo's results were accepted through its own request, whatever the mappings say (seen on 13 Nov 2026:
    // with a mapping on the site, its row read "Results rejected" with a Map button).
    if (isLiveRepo(repoKey)) {
      rows.set(repoKey, {
        repoKey,
        projectKey: null,
        status: "live",
        lastSeenAt: at,
      });
      continue;
    }
    rows.set(repoKey, {
      repoKey,
      projectKey: anyMapping ? null : (defaultProjectKey ?? null),
      status: anyMapping ? "rejected" : "default",
      lastSeenAt: at,
    });
  }
  return [...rows.values()].sort(
    (a, b) =>
      (b.lastSeenAt ?? -1) - (a.lastSeenAt ?? -1) ||
      a.repoKey.localeCompare(b.repoKey),
  );
}

function defaultsOf(config: StoredConfig): Defaults | null {
  if (!config.defaultProjectKey || !config.defaultIssueTypeId) return null;
  return {
    projectKey: config.defaultProjectKey,
    projectName: config.defaultProjectName ?? config.defaultProjectKey,
    issueTypeId: config.defaultIssueTypeId,
    issueTypeName: config.defaultIssueTypeName ?? config.defaultIssueTypeId,
    leftOut: (config.defaultLeftOut ?? []).filter((f) =>
      FIELD_ORDER.includes(f),
    ),
  };
}

// ---- Actions ------------------------------------------------------------------------------------------------

const refuse = (error: RefusalReason): Refusal => ({ ok: false, error });

export function makeSetup(ports: SetupPorts) {
  /** Runs `action` only for a Jira admin; every refusal and outcome is logged without values. */
  async function asAdmin<T>(
    action: string,
    run: () => Promise<T | Refusal>,
  ): Promise<T | Refusal> {
    if (!(await ports.isAdmin())) {
      ports.log({ op: "setup", action, outcome: "not-admin" });
      return refuse("not-admin");
    }
    const result = await run();
    const outcome =
      result &&
      typeof result === "object" &&
      "ok" in result &&
      result.ok === false
        ? (result as Refusal).error
        : "ok";
    ports.log({ op: "setup", action, outcome });
    return result;
  }

  /** For display only: the ingest path checks the mappings themselves, so nothing reads a stored count. */
  async function countMappings(): Promise<number> {
    return (await ports.listMappings()).length;
  }

  /** The space and work type, checked as the calling user; null if either isn't available to them. */
  async function checkTarget(
    projectKey: string,
    issueTypeId: string,
  ): Promise<{ project: ProjectOption; workType: WorkTypeOption } | null> {
    const project = await ports.project(projectKey);
    if (!project) return null;
    const workType = (await ports.workTypes(projectKey))?.find(
      (w) => w.id === issueTypeId,
    );
    return workType ? { project, workType } : null;
  }

  async function newSecret(mode: "create" | "rotate") {
    const secret = ports.randomSecret();
    if (!SECRET.test(secret))
      throw new Error("secret generator returned a bad value");
    if ((await ports.storeSecret(secret, mode)) === "exists")
      return refuse("exists");
    return { ok: true as const, secret };
  }

  return {
    async getSetup(): Promise<SetupView> {
      if (!(await ports.isAdmin())) return { ok: true, isAdmin: false };
      const [exists, createdAt, config, health, mappings, recent] =
        await Promise.all([
          ports.secretExists(),
          ports.secretCreatedAt(),
          ports.readConfig(),
          ports.readHealth(),
          ports.listMappings(),
          ports.recentRepositories(),
        ]);
      const view = healthView(health);
      const result: AdminSetup = {
        ok: true,
        isAdmin: true,
        secret: { exists, createdAt: exists ? createdAt : null },
        defaults: defaultsOf(config),
        repositories: repositoryRows(
          mappings,
          recent ?? [],
          view.unmapped,
          config.defaultProjectKey,
        ),
        repositoriesComplete: recent !== null,
        mappingCount: mappings.length,
        health: view,
      };
      return result;
    },

    revealUrl: () =>
      asAdmin("revealUrl", async () => ({
        ok: true as const,
        url: await ports.webTriggerUrl(),
      })),

    createSecret: () => asAdmin("createSecret", () => newSecret("create")),

    rotateSecret: () => asAdmin("rotateSecret", () => newSecret("rotate")),

    listProjects: () =>
      asAdmin("listProjects", async () => ({
        ok: true as const,
        ...(await ports.projects()),
      })),

    listWorkTypes: (args: { projectKey?: unknown }) =>
      asAdmin("listWorkTypes", async () => {
        if (!isProjectKey(args?.projectKey)) return refuse("invalid");
        const workTypes = await ports.workTypes(args.projectKey);
        return workTypes
          ? { ok: true as const, workTypes }
          : refuse("not-found");
      }),

    saveDefaults: (args: { projectKey?: unknown; issueTypeId?: unknown }) =>
      asAdmin("saveDefaults", async () => {
        const { projectKey, issueTypeId } = args ?? {};
        if (!isProjectKey(projectKey) || !isIssueTypeId(issueTypeId))
          return refuse("invalid");
        const target = await checkTarget(projectKey, issueTypeId);
        if (!target) return refuse("not-found");
        const leftOut = leftOutFields(
          await ports.createFields(projectKey, issueTypeId),
        );
        const config = await ports.readConfig();
        const next: StoredConfig = {
          ...config,
          defaultProjectKey: projectKey,
          defaultIssueTypeId: issueTypeId,
          defaultProjectName: target.project.name,
          defaultIssueTypeName: target.workType.name,
          defaultLeftOut: leftOut,
        };
        await ports.writeConfig(next);
        return { ok: true as const, defaults: defaultsOf(next)! };
      }),

    saveMapping: (args: Partial<Record<keyof MappingInput, unknown>>) =>
      asAdmin("saveMapping", async () => {
        const { repoKey, projectKey, issueTypeId } = args ?? {};
        if (
          !isRepoKey(repoKey) ||
          !isProjectKey(projectKey) ||
          !isIssueTypeId(issueTypeId)
        )
          return refuse("invalid");
        if (!(await checkTarget(projectKey, issueTypeId)))
          return refuse("not-found");
        await ports.putMapping({
          repoKey,
          projectKey,
          issueTypeId,
          updatedAt: ports.nowMs(),
        });
        return { ok: true as const, mappingCount: await countMappings() };
      }),

    removeMapping: (args: { repoKey?: unknown }) =>
      asAdmin("removeMapping", async () => {
        if (!isRepoKey(args?.repoKey)) return refuse("invalid");
        await ports.deleteMapping(args.repoKey);
        return { ok: true as const, mappingCount: await countMappings() };
      }),
  };
}

export type Setup = ReturnType<typeof makeSetup>;
