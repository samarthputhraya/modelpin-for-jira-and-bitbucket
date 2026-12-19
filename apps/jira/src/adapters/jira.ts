// Jira REST calls the consumer makes as the app (asUser() isn't available in consumers; BUILD_BRIEF 7.3).
// Endpoints and scopes were looked up with the Forge MCP on 9 Nov 2026; all need read:jira-work or write:jira-work.

import api, { route, type Route } from "@forge/api";
import { withOutcomeLine, type Doc } from "../domain/adf";
import type { CreateRequest, Settable, Target } from "../domain/apply";
import {
  changedFields,
  fillUpdate,
  retiredUpdate,
  setAccepted,
  type ChangelogEntry,
  type Fill,
  type FillField,
  type WorkItemFields,
} from "../domain/fill";
import {
  isRefusal,
  JiraRefused,
  PAGE_WAIT_MS,
  retryDelay,
  type CallKind,
} from "../domain/retry";

export class JiraError extends Error {
  constructor(
    readonly operation: string,
    readonly status: number,
  ) {
    super(`${operation} answered ${status}`);
  }
}

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

async function call(
  operation: string,
  kind: CallKind,
  url: Route,
  init: { method?: string; body?: unknown } = {},
  allowed: number[] = [],
): Promise<{ status: number; body: unknown }> {
  let waited = 0;
  for (let attempt = 1; ; attempt += 1) {
    const response = await api.asApp().requestJira(url, {
      method: init.method ?? "GET",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    if (response.ok || allowed.includes(response.status)) {
      const text = await response.text();
      return {
        status: response.status,
        body: text ? (JSON.parse(text) as unknown) : null,
      };
    }
    const wait = retryDelay(
      kind,
      response.status,
      response.headers.get("Retry-After"),
      attempt,
      Math.random(),
      waited,
    );
    if (wait === null)
      throw isRefusal(response.status)
        ? new JiraRefused(operation, response.status)
        : new JiraError(operation, response.status);
    waited += wait;
    await sleep(wait);
  }
}

type Requester = ReturnType<typeof api.asApp>;
type JiraInit = Parameters<Requester["requestJira"]>[1];
type JiraResponse = Awaited<ReturnType<Requester["requestJira"]>>;

/**
 * One request as the viewer or as the app. A read (a GET, or a POST that only reads, `read` true) is sent again on a
 * 503, and on a 429 with Retry-After, waiting at most PAGE_WAIT_MS in all (domain/retry.ts), then returned as Jira
 * last answered it; a request that changes Jira is sent once. Callers read the status as before. Production, 19 Nov 2026: Jira answered 503 to 6 of
 * 44 permission reads in an hour on one site, and the Retiring models tab, which sent each read once, failed.
 */
export async function requestAs(
  who: "user" | "app",
  url: Route,
  init: JiraInit = {},
  read = (init?.method ?? "GET").toUpperCase() === "GET",
): Promise<JiraResponse> {
  let waited = 0;
  for (let attempt = 1; ; attempt += 1) {
    const response = await (
      who === "app" ? api.asApp() : api.asUser()
    ).requestJira(url, init);
    if (!read || (response.status !== 429 && response.status !== 503))
      return response;
    const wait = retryDelay(
      "read",
      response.status,
      response.headers.get("Retry-After"),
      attempt,
      Math.random(),
      waited,
      PAGE_WAIT_MS,
    );
    if (wait === null) return response;
    waited += wait;
    await sleep(wait);
  }
}

/** Which of due date, labels and assignee the space's create screen accepts for the work type (createmeta). */
export async function settable(target: Target): Promise<Settable> {
  const fields = await createFieldIds(target);
  return {
    duedate: fields.has("duedate"),
    labels: fields.has("labels"),
    assignee: fields.has("assignee"),
  };
}

/** The field ids on the space's create screen for the work type, as the app sees them (createmeta). */
export async function createFieldIds(target: Target): Promise<Set<string>> {
  const fields = new Set<string>();
  let startAt = 0;
  for (let page = 0; page < 10; page += 1) {
    const { body } = await call(
      "createmeta",
      "read",
      route`/rest/api/3/issue/createmeta/${target.projectKey}/issuetypes/${target.issueTypeId}?startAt=${String(startAt)}&maxResults=50`,
    );
    // The spec lists the items under both `fields` and `results`.
    const data = body as {
      fields?: { fieldId?: string }[];
      results?: { fieldId?: string }[];
      total?: number;
    };
    for (const field of data.fields ?? data.results ?? [])
      if (field.fieldId) fields.add(field.fieldId);
    startAt += 50;
    if (!data.total || startAt >= data.total) break;
  }
  return fields;
}

export async function createIssue(request: CreateRequest): Promise<string> {
  const fields: Record<string, unknown> = {
    project: { key: request.target.projectKey },
    issuetype: { id: request.target.issueTypeId },
    summary: request.summary,
    description: request.description,
  };
  if (request.duedate) fields.duedate = request.duedate;
  if (request.labels) fields.labels = request.labels;
  if (request.assignee) fields.assignee = { accountId: request.assignee };
  const { body } = await call(
    "create work item",
    "create",
    route`/rest/api/3/issue`,
    {
      method: "POST",
      body: {
        fields,
        properties: [
          { key: "modelpin", value: { migrationId: request.migrationId } },
        ],
      },
    },
  );
  const key = (body as { key?: string }).key;
  if (!key) throw new JiraError("create work item", 200);
  return key;
}

/**
 * The fields anyone but an app has changed on the work item, from Jira's changelog (domain/fill.ts changedFields). Only
 * the kind of account is read; nothing of it is stored. Past 10 pages of 100, every field counts as a person's.
 */
async function changedByPeople(issueKey: string): Promise<Set<string>> {
  const entries: ChangelogEntry[] = [];
  for (let startAt = 0, page = 0; page < 10; page += 1) {
    const { body } = await call(
      "read work item history",
      "read",
      route`/rest/api/3/issue/${issueKey}/changelog?startAt=${String(startAt)}&maxResults=100`,
    );
    const history = body as {
      values?: ChangelogEntry[];
      isLast?: unknown;
    } | null;
    const values = history?.values ?? [];
    entries.push(...values);
    if (history?.isLast !== false || values.length === 0)
      return changedFields(entries, true);
    startAt += values.length;
  }
  return changedFields(entries, false);
}

/**
 * What a scan adds to a work item a check opened before the date was known (domain/fill.ts): the due date, the dated
 * title and the facts, each only while it's still the app's. The changelog is read only when something would change.
 * A field the edit screen doesn't carry is left out (setAccepted). Returns what was set.
 */
export async function fillDates(
  issueKey: string,
  fill: Fill,
): Promise<FillField[]> {
  const { body } = await call(
    "read work item",
    "read",
    route`/rest/api/3/issue/${issueKey}?fields=summary,duedate,description`,
  );
  const current = (body as { fields?: WorkItemFields } | null)?.fields ?? {};
  if (Object.keys(fillUpdate(current, fill)).length === 0) return [];
  return setAccepted(
    fillUpdate(current, fill, await changedByPeople(issueKey)),
    async (fields) => {
      await call(
        "fill work item",
        "create",
        route`/rest/api/3/issue/${issueKey}`,
        { method: "PUT", body: { fields } },
      );
    },
  );
}

/**
 * Once a work item's model has retired (domain/datecheck.ts): its title and facts as a work item opened after the date
 * has them (domain/fill.ts retiredUpdate), each only while it's still the app's. The changelog is read only when
 * something would change; a field the edit screen doesn't carry is left out. "gone" when the work item no longer exists.
 */
export async function refreshRetired(
  issueKey: string,
  input: { base: string; date: string },
): Promise<FillField[] | "gone"> {
  const read = await call(
    "read work item",
    "read",
    route`/rest/api/3/issue/${issueKey}?fields=summary,description`,
    {},
    [404],
  );
  if (read.status === 404) return "gone";
  const current =
    (read.body as { fields?: WorkItemFields } | null)?.fields ?? {};
  if (Object.keys(retiredUpdate(current, input)).length === 0) return [];
  return setAccepted(
    retiredUpdate(current, input, await changedByPeople(issueKey)),
    async (fields) => {
      await call(
        "refresh work item",
        "create",
        route`/rest/api/3/issue/${issueKey}`,
        { method: "PUT", body: { fields } },
      );
    },
  );
}

/**
 * Puts the latest check's outcome first in the work item's description, as the app (domain/apply.ts setOutcomeLine).
 * "kept" when anyone but an app has changed the description (Jira's changelog), or it isn't a document any more;
 * "gone" when the work item no longer exists.
 */
export async function setOutcomeLine(
  issueKey: string,
  line: string,
  note: string | null,
): Promise<"done" | "kept" | "gone"> {
  const read = await call(
    "read work item description",
    "read",
    route`/rest/api/3/issue/${issueKey}?fields=description`,
    {},
    [404],
  );
  if (read.status === 404) return "gone";
  const description = (
    read.body as { fields?: { description?: unknown } } | null
  )?.fields?.description as Doc | null | undefined;
  if (
    !description ||
    description.type !== "doc" ||
    !Array.isArray(description.content)
  )
    return "kept";
  if ((await changedByPeople(issueKey)).has("description")) return "kept";
  await call(
    "set work item description",
    "create",
    route`/rest/api/3/issue/${issueKey}`,
    {
      method: "PUT",
      body: {
        fields: { description: withOutcomeLine(description, line, note) },
      },
    },
  );
  return "done";
}

/** True only when Jira answers 404 for the work item: any other answer, an error included, keeps it. */
export async function workItemGone(issueKey: string): Promise<boolean> {
  if (!/^[A-Z][A-Z0-9_]+-[1-9][0-9]*$/.test(issueKey)) return false;
  const { status } = await call(
    "read work item",
    "read",
    route`/rest/api/3/issue/${issueKey}?fields=summary`,
    {},
    [404],
  );
  return status === 404;
}

/** Recovery after a crash: a work item in the space created since `sinceMs` carrying our `modelpin` property. */
export async function findCreatedIssue(
  projectKey: string,
  sinceMs: number,
  migrationId: string,
): Promise<string | null> {
  if (!/^[A-Z][A-Z0-9_]+$/.test(projectKey)) return null;
  // A relative bound: JQL reads absolute dates in the site's time zone, which the app doesn't know.
  const minutes = Math.ceil((Date.now() - sinceMs) / 60_000) + 5;
  const { body } = await call(
    "search work items",
    "read",
    route`/rest/api/3/search/jql`,
    {
      method: "POST",
      body: {
        jql: `project = "${projectKey}" AND created >= "-${minutes}m" ORDER BY created DESC`,
        fields: ["created"],
        properties: ["modelpin"],
        maxResults: 50,
      },
    },
  );
  const issues =
    (
      body as {
        issues?: {
          key: string;
          properties?: { modelpin?: { migrationId?: string } };
        }[];
      }
    ).issues ?? [];
  return (
    issues.find((i) => i.properties?.modelpin?.migrationId === migrationId)
      ?.key ?? null
  );
}

export async function addComment(
  issueKey: string,
  body: Doc,
  commentKey: string,
): Promise<string> {
  const { body: result } = await call(
    "add comment",
    "create",
    route`/rest/api/3/issue/${issueKey}/comment`,
    {
      method: "POST",
      body: {
        body,
        properties: [{ key: "modelpin-run", value: { key: commentKey } }],
      },
    },
  );
  const id = (result as { id?: string }).id;
  if (!id) throw new JiraError("add comment", 200);
  return id;
}

/** Recovery after a crash: a recent comment whose `modelpin-run` property holds the key. */
export async function findComment(
  issueKey: string,
  commentKey: string,
): Promise<string | null> {
  const { body } = await call(
    "list comments",
    "read",
    route`/rest/api/3/issue/${issueKey}/comment?orderBy=-created&maxResults=20`,
  );
  for (const comment of (body as { comments?: { id: string }[] }).comments ??
    []) {
    const { status, body: property } = await call(
      "comment property",
      "read",
      route`/rest/api/3/comment/${comment.id}/properties/modelpin-run`,
      {},
      [404],
    );
    if (
      status === 200 &&
      (property as { value?: { key?: string } }).value?.key === commentKey
    )
      return comment.id;
  }
  return null;
}

export async function projectsOf(
  issueKeys: string[],
): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for (const key of issueKeys) {
    const { status, body } = await call(
      "read work item",
      "read",
      route`/rest/api/3/issue/${key}?fields=project`,
      {},
      [403, 404],
    );
    const project = (body as { fields?: { project?: { key?: string } } } | null)
      ?.fields?.project?.key;
    if (status === 200 && project) found.set(key, project);
  }
  return found;
}

export async function linkedKeys(issueKey: string): Promise<Set<string>> {
  const { body } = await call(
    "read links",
    "read",
    route`/rest/api/3/issue/${issueKey}?fields=issuelinks`,
  );
  const links =
    (
      body as {
        fields?: {
          issuelinks?: {
            inwardIssue?: { key: string };
            outwardIssue?: { key: string };
          }[];
        };
      }
    ).fields?.issuelinks ?? [];
  return new Set(
    links
      .map((l) => l.inwardIssue?.key ?? l.outwardIssue?.key)
      .filter((k): k is string => Boolean(k)),
  );
}

export async function hasLinkType(name: string): Promise<boolean> {
  // 404 when issue linking is turned off on the site.
  const { status, body } = await call(
    "link types",
    "read",
    route`/rest/api/3/issueLinkType`,
    {},
    [404],
  );
  if (status !== 200) return false;
  return (
    (body as { issueLinkTypes?: { name: string }[] }).issueLinkTypes ?? []
  ).some((t) => t.name === name);
}

export async function link(issueKey: string, otherKey: string): Promise<void> {
  await call("link work items", "create", route`/rest/api/3/issueLink`, {
    method: "POST",
    body: {
      type: { name: "Relates" },
      inwardIssue: { key: otherKey },
      outwardIssue: { key: issueKey },
    },
  });
}
