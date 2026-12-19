// The contract between the Setup tab (src/frontend) and its resolver (src/handlers/resolver.ts), used by both
// through makeResolver and makeInvoke. Types only: this file imports nothing, so either side can load it.

/** Create-screen fields Modelpin sets when they are on the screen (DESIGN_SPEC 4.3 step 4). */
export type FieldId = "duedate" | "labels" | "assignee";

export type RefusalReason =
  | "not-admin"
  | "invalid"
  | "exists"
  | "not-found"
  /** Something failed on the way (Jira or storage); the resolver catches it, because a throw leaves the page loading. */
  | "failed";

export interface Refusal {
  ok: false;
  error: RefusalReason;
}

export interface ProjectOption {
  key: string;
  name: string;
  /** A service space (Jira Service Management): comments added through the REST API are public replies there. */
  service?: boolean;
}

export interface WorkTypeOption {
  id: string;
  name: string;
}

export interface RepositoryRow {
  repoKey: string;
  /** The space its new work items go to; null when results from it are rejected. */
  projectKey: string | null;
  /**
   * mapped: has its own mapping; default: no mappings exist yet, so the default space; rejected: unmapped; live: the
   * live demo's repository, whose results come in through Run a live check, never through a mapping.
   */
  status: "mapped" | "default" | "rejected" | "live";
  lastSeenAt: number | null;
}

export interface HealthRow {
  label: string;
  /** What the admin can do about it. */
  next: string;
  count: number;
  /** True when the count is a lower bound (writes for those reasons are throttled). */
  atLeast: boolean;
  lastAt: number;
}

export interface HealthView {
  lastEvent: { at: number; kind: "check" | "watch" } | null;
  lastError: { at: number; label: string } | null;
  rejected: HealthRow[];
  unmapped: { repoKey: string; at: number }[];
  notes: { label: string; at: number }[];
}

export interface Defaults {
  projectKey: string;
  projectName: string;
  issueTypeId: string;
  issueTypeName: string;
  leftOut: FieldId[];
}

export interface AdminSetup {
  ok: true;
  isAdmin: true;
  secret: { exists: boolean; createdAt: number | null };
  defaults: Defaults | null;
  repositories: RepositoryRow[];
  /** False when the repositories that sent results couldn't be read, so the list may be missing some. */
  repositoriesComplete: boolean;
  mappingCount: number;
  health: HealthView;
}

export type SetupView = AdminSetup | { ok: true; isAdmin: false } | Refusal;

export interface MappingInput {
  repoKey: string;
  projectKey: string;
  issueTypeId: string;
}

export type SetupDefs = {
  getSetup: () => SetupView;
  revealUrl: () => { ok: true; url: string } | Refusal;
  createSecret: () => { ok: true; secret: string } | Refusal;
  rotateSecret: () => { ok: true; secret: string } | Refusal;
  listProjects: () =>
    { ok: true; projects: ProjectOption[]; complete: boolean } | Refusal;
  listWorkTypes: (args: {
    projectKey: string;
  }) => { ok: true; workTypes: WorkTypeOption[] } | Refusal;
  saveDefaults: (args: {
    projectKey: string;
    issueTypeId: string;
  }) => { ok: true; defaults: Defaults } | Refusal;
  saveMapping: (
    args: MappingInput,
  ) => { ok: true; mappingCount: number } | Refusal;
  removeMapping: (args: {
    repoKey: string;
  }) => { ok: true; mappingCount: number } | Refusal;
};
