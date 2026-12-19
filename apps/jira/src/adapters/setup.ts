// Forge side of the Setup tab (domain/setup.ts): the admin check and space lookups run as the calling user
// (asUser, in a UI resolver), createmeta fields as the app (the app creates the work items). Endpoints and scopes
// were looked up with the Forge MCP on 9 Nov 2026; all need read:jira-work, which the app already has.

import { route, webTrigger, type Route } from "@forge/api";
import { kvs, Sort, WhereConditions } from "@forge/kvs";
import { randomBytes } from "crypto";
import type { MigrationRow } from "../domain/migration";
import type { SetupPorts, StoredConfig, StoredMapping } from "../domain/setup";
import { isRepoKey } from "../domain/setup";
import { keys } from "../domain/keys";
import type { ProjectOption, WorkTypeOption } from "../shared/setup";
import { MIGRATION } from "./entities";
import { createFieldIds, JiraError, requestAs } from "./jira";
import { isKeyConflict, readHealth, readSecret } from "./storage";

/** Entity queries return at most 100 a page; KVS key queries are kept at 20 because the docs give both 20 and
 *  100 as their maximum (forge-verifier, 9 Nov 2026). */
const PAGE = 100;
const KVS_PAGE = 20;

async function asUser(
  operation: string,
  url: Route,
  allowed: number[] = [],
): Promise<{ status: number; body: unknown }> {
  // A read, sent again on a 503 (adapters/jira.ts): the admin check runs on every load of both tabs.
  const response = await requestAs("user", url, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok && !allowed.includes(response.status))
    throw new JiraError(operation, response.status);
  const text = await response.text();
  return {
    status: response.status,
    body: text ? (JSON.parse(text) as unknown) : null,
  };
}

/** BUILD_BRIEF 7.6: Administer Jira, checked with asUser() on every call. Global permissions ignore context. */
async function isAdmin(): Promise<boolean> {
  const { body } = await asUser(
    "my permissions",
    route`/rest/api/3/mypermissions?permissions=ADMINISTER`,
  );
  const permission = (
    body as {
      permissions?: { ADMINISTER?: { havePermission?: unknown } };
    } | null
  )?.permissions?.ADMINISTER;
  return permission?.havePermission === true;
}

interface ProjectPage {
  values?: { key?: unknown; name?: unknown; projectTypeKey?: unknown }[];
  isLast?: boolean;
}

function projectOptions(page: ProjectPage): ProjectOption[] {
  return (page.values ?? [])
    .filter(
      (p): p is { key: string; name: string; projectTypeKey?: unknown } =>
        typeof p.key === "string" && typeof p.name === "string",
    )
    .map((p) => ({
      key: p.key,
      name: p.name,
      // The REST API's comments are public replies in a service space (jsdPublic defaults to true), so Setup says
      // so when one is chosen (Golden Set's author, 7 Dec 2026, on a site whose only space was a service space).
      ...(p.projectTypeKey === "service_desk" ? { service: true } : {}),
    }));
}

/** Spaces the user can create work items in, at most 200 (4 pages), sorted by name. */
async function projects(): Promise<{
  projects: ProjectOption[];
  complete: boolean;
}> {
  const found: ProjectOption[] = [];
  let complete = false;
  for (let page = 0; page < 4; page += 1) {
    const { body } = await asUser(
      "search spaces",
      route`/rest/api/3/project/search?action=create&maxResults=50&startAt=${String(page * 50)}`,
    );
    const data = (body ?? {}) as ProjectPage;
    found.push(...projectOptions(data));
    if (data.isLast !== false) {
      complete = true;
      break;
    }
  }
  return {
    projects: found.sort((a, b) => a.name.localeCompare(b.name)),
    complete,
  };
}

async function project(projectKey: string): Promise<ProjectOption | null> {
  const { body } = await asUser(
    "read space",
    route`/rest/api/3/project/search?action=create&keys=${projectKey}`,
    [404],
  );
  return (
    projectOptions((body ?? {}) as ProjectPage).find(
      (p) => p.key === projectKey,
    ) ?? null
  );
}

async function workTypes(projectKey: string): Promise<WorkTypeOption[] | null> {
  const { status, body } = await asUser(
    "create metadata",
    route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes?maxResults=200`,
    [400, 403, 404],
  );
  if (status !== 200) return null;
  const types =
    (
      body as {
        issueTypes?: { id?: unknown; name?: unknown; subtask?: unknown }[];
      }
    ).issueTypes ?? [];
  return types
    .filter(
      (t): t is { id: string; name: string; subtask?: unknown } =>
        typeof t.id === "string" &&
        typeof t.name === "string" &&
        t.subtask !== true,
    )
    .map((t) => ({ id: t.id, name: t.name }));
}

async function secretCreatedAt(): Promise<number | null> {
  const meta = await kvs.get<{ createdAt?: unknown }>(keys.ingestSecretMeta);
  return typeof meta?.createdAt === "number" ? meta.createdAt : null;
}

async function storeSecret(
  value: string,
  mode: "create" | "rotate",
): Promise<"stored" | "exists"> {
  if (mode === "create") {
    if ((await readSecret()) !== null) return "exists";
    try {
      // Two admins creating at once: the second write fails instead of replacing the first one's secret.
      await kvs.setSecret(keys.ingestSecret, value, {
        keyPolicy: "FAIL_IF_EXISTS",
      });
    } catch (error) {
      if (isKeyConflict(error)) return "exists";
      throw error;
    }
  } else {
    await kvs.setSecret(keys.ingestSecret, value);
  }
  try {
    await kvs.set(keys.ingestSecretMeta, { createdAt: Date.now() });
  } catch {
    // The secret is in force already, so it must still reach the admin; the page then shows no date.
    console.log(
      JSON.stringify({ op: "setup", action: "secretTime", outcome: "failed" }),
    );
  }
  return "stored";
}

function asMapping(value: unknown): StoredMapping | null {
  const v = value as Partial<StoredMapping> | null;
  return v &&
    isRepoKey(v.repoKey) &&
    typeof v.projectKey === "string" &&
    typeof v.issueTypeId === "string"
    ? {
        repoKey: v.repoKey,
        projectKey: v.projectKey,
        issueTypeId: v.issueTypeId,
        updatedAt: typeof v.updatedAt === "number" ? v.updatedAt : 0,
      }
    : null;
}

async function listMappings(): Promise<StoredMapping[]> {
  const found: StoredMapping[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 10; page += 1) {
    let query = kvs
      .query()
      .where("key", WhereConditions.beginsWith(keys.repoMapPrefix))
      .limit(KVS_PAGE);
    if (cursor) query = query.cursor(cursor);
    const result = await query.getMany<unknown>();
    for (const item of result.results) {
      const mapping = asMapping(item.value);
      if (mapping) found.push(mapping);
    }
    cursor = result.nextCursor;
    if (!cursor) break;
  }
  return found;
}

/** Repositories with migrations (sample rows excluded), from the newest 200 updates. */
async function recentRepositories(): Promise<
  { repoKey: string; at: number }[] | null
> {
  const latest = new Map<string, number>();
  try {
    let cursor: string | undefined;
    for (let page = 0; page < 2; page += 1) {
      let query = kvs
        .entity<MigrationRow>(MIGRATION)
        .query()
        .index("by-updated")
        .sort(Sort.DESC)
        .limit(PAGE);
      if (cursor) query = query.cursor(cursor);
      const result = await query.getMany();
      for (const { value } of result.results) {
        if (value.sample || !value.repoKey) continue;
        latest.set(
          value.repoKey,
          Math.max(latest.get(value.repoKey) ?? 0, value.updatedAt),
        );
      }
      cursor = result.nextCursor;
      if (!cursor) break;
    }
  } catch {
    // The page says the list may be incomplete; mapped and rejected repositories still show.
    console.log(
      JSON.stringify({
        op: "setup",
        action: "recentRepositories",
        outcome: "failed",
      }),
    );
    return null;
  }
  return [...latest].map(([repoKey, at]) => ({ repoKey, at }));
}

export const setupPorts: SetupPorts = {
  isAdmin,
  webTriggerUrl: () => webTrigger.getUrl("modelpin-ingest"),
  secretExists: async () => (await readSecret()) !== null,
  secretCreatedAt,
  storeSecret,
  randomSecret: () => randomBytes(32).toString("hex"),
  readConfig: async () => {
    const value = await kvs.get<StoredConfig>(keys.config);
    return value && typeof value === "object" ? value : {};
  },
  writeConfig: (config) => kvs.set(keys.config, config),
  readHealth,
  listMappings,
  putMapping: (mapping) => kvs.set(keys.repoMap(mapping.repoKey), mapping),
  deleteMapping: (repoKey) => kvs.delete(keys.repoMap(repoKey)),
  recentRepositories,
  projects,
  project,
  workTypes,
  createFields: (projectKey, issueTypeId) =>
    createFieldIds({ projectKey, issueTypeId }),
  nowMs: () => Date.now(),
  log: (entry) => console.log(JSON.stringify(entry)),
};
