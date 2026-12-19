// Forge side of the work item panel and context box (domain/panel.ts) and the decision control (domain/decision.ts).
// The browse check runs as the user; stored rows are read as the app only after it passes. Reads, including GET
// /rest/api/3/mypermissions, need read:jira-work; the decision comment (POST /rest/api/3/issue/{key}/comment, as the
// user) needs write:jira-work. Documented answers for that POST (Forge MCP, 10 Nov 2026): 201, 400, 401, 404, 413.

import api, { route, type Route } from "@forge/api";
import { kvs, Sort } from "@forge/kvs";
import type { CheckrunRow, MigrationRow } from "../domain/migration";
import { isoDate, type Release, type SwitchItem } from "../domain/deadline";
import type { Owner, StoredKeys } from "../domain/context";
import type { PanelPorts, RunRecord } from "../domain/panel";
import type { Doc } from "../domain/adf";
import {
  asDecisionRecord,
  type CommentAuthor,
  type Decision,
  type DecisionPorts,
  type DecisionRecord,
} from "../domain/decision";
import { keys } from "../domain/keys";
import type { MovePorts } from "../domain/move";
import { SAMPLE_RELEASE_DESCRIPTION } from "../domain/sample";
import { CHECKRUN, MIGRATION } from "./entities";
import { JiraError, requestAs } from "./jira";
import { isKeyConflict } from "./storage";

async function canBrowse(issueKey: string): Promise<boolean> {
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary`, {
      headers: { Accept: "application/json" },
    });
  if (response.status === 200) return true;
  if (response.status === 403 || response.status === 404) return false;
  throw new JiraError("read work item", response.status);
}

export async function migrationForIssue(
  issueKey: string,
): Promise<{ id: string; row: MigrationRow } | null> {
  const result = await kvs
    .entity<MigrationRow>(MIGRATION)
    .query()
    .index("by-issue", { partition: [issueKey] })
    .sort(Sort.DESC)
    .limit(1)
    .getMany();
  const first = result.results[0];
  return first ? { id: first.key, row: first.value } : null;
}

async function runRecord(runKey: string): Promise<RunRecord | null> {
  const value = await kvs.get<RunRecord>(keys.run(runKey));
  return value && typeof value === "object" && value.check && value.source
    ? value
    : null;
}

async function checkruns(migrationId: string): Promise<CheckrunRow[]> {
  const result = await kvs
    .entity<CheckrunRow>(CHECKRUN)
    .query()
    .index("by-migration", { partition: [migrationId] })
    .sort(Sort.DESC)
    .limit(20)
    .getMany();
  return result.results.map((r) => r.value);
}

async function migrationIdFromProperty(
  issueKey: string,
): Promise<string | null> {
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${issueKey}/properties/modelpin`, {
      headers: { Accept: "application/json" },
    });
  if (response.status === 404) return null;
  if (!response.ok)
    throw new JiraError("read work item property", response.status);
  const body = (await response.json()) as { value?: { migrationId?: unknown } };
  const id = body.value?.migrationId;
  return typeof id === "string" ? id : null;
}

async function migrationById(id: string): Promise<MigrationRow | null> {
  return (await kvs.entity<MigrationRow>(MIGRATION).get(id)) ?? null;
}

async function sameWorkItem(
  storedKey: string,
  currentKey: string,
): Promise<boolean> {
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${storedKey}?fields=summary`, {
      headers: { Accept: "application/json" },
    });
  if (response.status === 403 || response.status === 404) return false;
  if (!response.ok) throw new JiraError("read work item", response.status);
  const body = (await response.json()) as { key?: unknown };
  return body.key === currentKey;
}

/** Jira as the viewer, or as the app where there's none (the daily date check, a scheduled trigger). */
type Who = "user" | "app";
// Reads only (versions, components, the space): sent again on a 503 (adapters/jira.ts requestAs).
const jiraAs = (who: Who) => ({
  requestJira: (url: Route, init?: Parameters<typeof requestAs>[2]) =>
    requestAs(who, url, init),
});

async function releases(projectKey: string): Promise<Release[] | null> {
  return releasesAs("user", projectKey);
}

/** The space's versions as the app, for the daily date check (no user context). */
export async function appReleases(
  projectKey: string,
): Promise<Release[] | null> {
  return releasesAs("app", projectKey);
}

async function releasesAs(
  who: Who,
  projectKey: string,
): Promise<Release[] | null> {
  const response = await jiraAs(who).requestJira(
    route`/rest/api/3/project/${projectKey}/versions`,
    {
      headers: { Accept: "application/json" },
    },
  );
  if (response.status === 403 || response.status === 404) return null;
  if (!response.ok) throw new JiraError("read versions", response.status);
  const body = (await response.json()) as {
    id?: unknown;
    name?: unknown;
    description?: unknown;
    releaseDate?: unknown;
    released?: unknown;
    archived?: unknown;
  }[];
  return (Array.isArray(body) ? body : [])
    .filter((v) => v.archived !== true && typeof v.name === "string")
    .map((v) => ({
      ...(typeof v.id === "string" && /^\d{1,18}$/.test(v.id)
        ? { id: v.id }
        : {}),
      name: v.name as string,
      releaseDate: isoDate(v.releaseDate) ?? "",
      released: v.released === true,
      // The sample's releases say what they are; real data leaves them out (domain/deadline.ts ownReleases).
      ...(v.description === SAMPLE_RELEASE_DESCRIPTION ? { sample: true } : {}),
    }))
    .filter((v) => v.releaseDate !== "");
}

async function fixVersions(issueKey: string): Promise<SwitchItem | null> {
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${issueKey}?fields=fixVersions`, {
      headers: { Accept: "application/json" },
    });
  if (response.status === 403 || response.status === 404) return null;
  if (!response.ok) throw new JiraError("read fix versions", response.status);
  const body = (await response.json()) as {
    key?: unknown;
    fields?: {
      fixVersions?: { id?: unknown; name?: unknown; releaseDate?: unknown }[];
    };
  };
  return {
    key: typeof body.key === "string" ? body.key : issueKey,
    fixVersions: (body.fields?.fixVersions ?? [])
      .filter((v) => typeof v.name === "string")
      .map((v) => ({
        ...(typeof v.id === "string" && /^\d{1,18}$/.test(v.id)
          ? { id: v.id }
          : {}),
        name: v.name as string,
        releaseDate: isoDate(v.releaseDate),
      })),
  };
}

async function storedKeys(migrationId: string): Promise<StoredKeys | null> {
  const value = await kvs.get<StoredKeys>(keys.jiraKeys(migrationId));
  return value && typeof value === "object" ? value : null;
}

const ACCOUNT_ID = /^[A-Za-z0-9:_-]{1,128}$/;

/** The lead of the component named like the repository, as the viewer; null when there's none. */
async function componentLead(
  who: Who,
  projectKey: string,
  componentName: string,
): Promise<Owner | null> {
  const components = await jiraAs(who).requestJira(
    route`/rest/api/3/project/${projectKey}/components`,
    {
      headers: { Accept: "application/json" },
    },
  );
  if (!components.ok) {
    if (components.status === 403 || components.status === 404) return null;
    throw new JiraError("read components", components.status);
  }
  const list = (await components.json()) as {
    name?: unknown;
    lead?: { accountId?: unknown };
    leadAccountId?: unknown;
  }[];
  const match = (Array.isArray(list) ? list : []).find(
    (c) => c.name === componentName,
  );
  const lead = match?.lead?.accountId ?? match?.leadAccountId;
  return typeof lead === "string" && ACCOUNT_ID.test(lead)
    ? { accountId: lead, source: "component" }
    : null;
}

/** The component's lead, else the space lead. `componentName` null (an added model): the space lead only. */
async function owner(
  projectKey: string,
  componentName: string | null,
): Promise<Owner | null> {
  return ownerAs("user", projectKey, componentName);
}

/** A new work item's owner's account id, as the app (domain/apply.ts newOwner); null when there is none. */
export async function appOwnerId(
  projectKey: string,
  componentName: string | null,
): Promise<string | null> {
  return (await appOwner(projectKey, componentName))?.accountId ?? null;
}

/** The owner as the app, for the daily date check (no user context). */
export async function appOwner(
  projectKey: string,
  componentName: string | null,
): Promise<Owner | null> {
  return ownerAs("app", projectKey, componentName);
}

async function ownerAs(
  who: Who,
  projectKey: string,
  componentName: string | null,
): Promise<Owner | null> {
  if (componentName !== null) {
    const lead = await componentLead(who, projectKey, componentName);
    if (lead) return lead;
  }
  const project = await jiraAs(who).requestJira(
    route`/rest/api/3/project/${projectKey}`,
    {
      headers: { Accept: "application/json" },
    },
  );
  if (project.status === 403 || project.status === 404) return null;
  if (!project.ok) throw new JiraError("read space", project.status);
  const lead = ((await project.json()) as { lead?: { accountId?: unknown } })
    .lead?.accountId;
  return typeof lead === "string" && ACCOUNT_ID.test(lead)
    ? { accountId: lead, source: "project" }
    : null;
}

async function summary(issueKey: string): Promise<string | null> {
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary`, {
      headers: { Accept: "application/json" },
    });
  if (response.status === 403 || response.status === 404) return null;
  if (!response.ok) throw new JiraError("read work item", response.status);
  const value = ((await response.json()) as { fields?: { summary?: unknown } })
    .fields?.summary;
  return typeof value === "string" ? value : null;
}

export async function decisionRecord(
  migrationId: string,
): Promise<DecisionRecord | null> {
  return asDecisionRecord(await kvs.get(keys.decision(migrationId)));
}

const COMMENT_ID = /^[0-9]{1,20}$/;

async function commentAuthor(
  issueKey: string,
  commentId: string,
): Promise<CommentAuthor> {
  if (!COMMENT_ID.test(commentId)) return null;
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${issueKey}/comment/${commentId}`, {
      headers: { Accept: "application/json" },
    });
  if (response.status === 404) return "gone";
  if (response.status === 403) return null;
  if (!response.ok) throw new JiraError("read comment", response.status);
  const id = ((await response.json()) as { author?: { accountId?: unknown } })
    .author?.accountId;
  return typeof id === "string" && ACCOUNT_ID.test(id) ? id : null;
}

/** Whether the user has Add comments on this work item: Jira's documented check, because the comment POST
 *  documents no answer that means "not allowed". */
async function canComment(issueKey: string): Promise<boolean> {
  const response = await api
    .asUser()
    .requestJira(
      route`/rest/api/3/mypermissions?issueKey=${issueKey}&permissions=ADD_COMMENTS`,
      { headers: { Accept: "application/json" } },
    );
  if (response.status === 404) return false;
  if (!response.ok) throw new JiraError("read permissions", response.status);
  const body = (await response.json()) as {
    permissions?: { ADD_COMMENTS?: { havePermission?: unknown } };
  };
  return body.permissions?.ADD_COMMENTS?.havePermission === true;
}

const CLAIM_TTL = { unit: "MINUTES", value: 1 } as const;

async function claimDecision(migrationId: string): Promise<boolean> {
  try {
    await kvs.set(keys.decisionClaim(migrationId), 1, {
      ttl: CLAIM_TTL,
      keyPolicy: "FAIL_IF_EXISTS",
    });
    return true;
  } catch (error) {
    if (isKeyConflict(error)) return false;
    throw error;
  }
}

async function releaseDecision(migrationId: string): Promise<void> {
  await kvs.delete(keys.decisionClaim(migrationId));
}

/** As the user, so the comment is theirs and Jira applies their permissions too. */
async function postDecisionComment(
  issueKey: string,
  body: Doc,
  property: { runKey: string; decision: Decision },
): Promise<
  | { status: "posted"; id: string }
  | { status: "forbidden" | "limit" | "failed" }
> {
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        body,
        properties: [{ key: "modelpin-decision", value: property }],
      }),
    });
  if (response.status === 403 || response.status === 404)
    return { status: "forbidden" };
  if (response.status === 413) return { status: "limit" };
  if (!response.ok) return { status: "failed" };
  const id = ((await response.json()) as { id?: unknown }).id;
  return typeof id === "string"
    ? { status: "posted", id }
    : { status: "failed" };
}

async function saveDecision(
  migrationId: string,
  record: DecisionRecord,
): Promise<void> {
  await kvs.set(keys.decision(migrationId), record);
}

async function canEdit(issueKey: string): Promise<boolean> {
  const response = await api
    .asUser()
    .requestJira(
      route`/rest/api/3/mypermissions?issueKey=${issueKey}&permissions=EDIT_ISSUES`,
      { headers: { Accept: "application/json" } },
    );
  if (response.status === 404) return false;
  if (!response.ok) throw new JiraError("read permissions", response.status);
  const body = (await response.json()) as {
    permissions?: { EDIT_ISSUES?: { havePermission?: unknown } };
  };
  return body.permissions?.EDIT_ISSUES?.havePermission === true;
}

/**
 * "Move SUP-4 to v2.3" (domain/move.ts), as the user: PUT /rest/api/3/issue/{key} with `update.fixVersions`, which
 * removes only the late versions and keeps any other. Documented answers (Forge MCP, 10 Nov 2026): 204; 400 when
 * the user can't edit a field; 404 when they can't see the work item; 409 for a conflicting update; 422 for a
 * configuration problem. The endpoint doesn't check screens.
 */
async function setFixVersions(
  issueKey: string,
  remove: string[],
  add: string | null,
): Promise<"done" | "forbidden" | "rejected" | "conflict" | "gone" | "failed"> {
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${issueKey}`, {
      method: "PUT",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        update: {
          fixVersions: [
            ...remove.map((id) => ({ remove: { id } })),
            ...(add ? [{ add: { id: add } }] : []),
          ],
        },
      }),
    });
  if (response.status === 204 || response.status === 200) return "done";
  // Edit issues was checked just before, so a 400 most likely means Jira won't take this field change.
  if (response.status === 400) return "rejected";
  if (response.status === 403) return "forbidden";
  if (response.status === 404) return "gone";
  if (response.status === 409) return "conflict";
  return "failed";
}

export const panelPorts: PanelPorts = {
  canBrowse,
  migrationForIssue,
  migrationIdFromProperty,
  migrationById,
  sameWorkItem,
  releases,
  fixVersions,
  storedKeys,
  owner,
  summary,
  runRecord,
  checkruns,
  decisionRecord,
  commentAuthor,
  nowMs: () => Date.now(),
};

export const decisionPorts: DecisionPorts = {
  canBrowse,
  migrationForIssue,
  migrationIdFromProperty,
  migrationById,
  sameWorkItem,
  runRecord,
  checkruns,
  decisionRecord,
  canComment,
  commentAuthor,
  claimDecision,
  releaseDecision,
  postDecisionComment,
  saveDecision,
  nowMs: () => Date.now(),
};

export const movePorts: MovePorts = {
  canBrowse,
  migrationForIssue,
  migrationIdFromProperty,
  migrationById,
  sameWorkItem,
  runRecord,
  storedKeys,
  releases,
  fixVersions,
  canEdit,
  setFixVersions,
  nowMs: () => Date.now(),
};
