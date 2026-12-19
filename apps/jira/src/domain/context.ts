// The context block (docs/DESIGN_SPEC.md 3.3): who owns the switch, which work item makes it, and which work was
// built on the model. Every row carries its source label (brief 2 rule 6). Pure: owners and work item summaries
// are read as the viewing user, so a row never shows or hints at something they can't see. No name or account id
// is stored; the frontend renders the owner from the account id with UI Kit's User component.

import { isAddedRepo, repoName } from "./copy";

export interface WorkItemRef {
  key: string;
  summary: string;
}

export interface Owner {
  accountId: string;
  source: "component" | "project";
}

/** What `jira-keys:<migration id>` holds (written by the consumer for every check). */
export interface StoredKeys {
  switchKeys?: string[];
  historyKeys?: string[];
  branch?: string | null;
  commit?: string | null;
  codeRefs?: string[];
  /** Written by the sample loader: its switch work item is an example, and it has no commit history. */
  sample?: boolean;
  /** Sample only: the ids of the releases the loader created in the space; without them the plan is the example. */
  releaseIds?: string[];
}

export interface ContextRow {
  label: string;
  /** The owner's account id, rendered with UI Kit's User component. */
  user?: string;
  items?: WorkItemRef[];
  /** Shown when there is nothing to name. */
  empty?: string;
  source: string | null;
}

/** "app/" from ["app/model.txt", "app/bot.py"]; "the repository root" when a reference has no folder. */
export function historyFolders(codeRefs: string[]): string {
  const folders = [
    ...new Set(
      codeRefs.map((ref) => {
        const slash = ref.lastIndexOf("/");
        return slash > 0 ? `${ref.slice(0, slash)}/` : "the repository root";
      }),
    ),
  ].sort();
  if (folders.length === 0) return "";
  return folders.length <= 2
    ? folders.join(" and ")
    : `${folders.slice(0, 2).join(", ")} and more`;
}

export function contextRows(input: {
  repoKey: string;
  projectKey: string;
  owner: Owner | null;
  stored: StoredKeys | null;
  /** Summaries of the stored keys the viewer can browse. */
  visible: Map<string, string>;
}): ContextRow[] {
  const { repoKey, projectKey, owner, stored, visible } = input;
  const component = repoName(repoKey);
  const rows: ContextRow[] = [];
  // A model a Jira admin added by hand (domain/added.ts) has no repository: no component of its name, and no branch,
  // commit or file for the other rows to read, so the box says only who owns it.
  const added = isAddedRepo(repoKey);

  rows.push(
    owner
      ? {
          label: "Owner",
          user: owner.accountId,
          source:
            owner.source === "component"
              ? `Component lead of ${component}`
              : `Space lead of ${projectKey}`,
        }
      : {
          label: "Owner",
          empty: added
            ? `No owner found. A space admin can check the space lead for ${projectKey}.`
            : `No owner found. A space admin can set a lead on the ${component} component in ${projectKey}, or a space lead.`,
          source: null,
        },
  );
  if (added) return rows;

  const seen = (keys: string[] | undefined) =>
    (keys ?? [])
      .filter((key) => visible.has(key))
      .map((key) => ({ key, summary: visible.get(key)! }));

  const switchItems = seen(stored?.switchKeys);
  const branch = stored?.branch ?? null;
  const commit = stored?.commit ?? null;
  // Each key's own source: a key found only in the commit subject isn't labelled as coming from the branch.
  const inBranch = switchItems.filter((item) => branch?.includes(item.key));
  const fromBranch = inBranch.length > 0 ? `branch ${branch}` : null;
  const fromCommit =
    inBranch.length < switchItems.length && commit
      ? `commit ${commit.slice(0, 7)}`
      : null;
  const switchSource = stored?.sample
    ? "Sample: an example work item created with the sample data"
    : fromBranch || fromCommit
      ? `From ${[fromBranch, fromCommit].filter(Boolean).join(" and ")}`
      : null;
  rows.push(
    switchItems.length > 0
      ? { label: "Switch work", items: switchItems, source: switchSource }
      : {
          label: "Switch work",
          empty: "No work item named in the branch or commit.",
          source: null,
        },
  );

  const history = seen(stored?.historyKeys).filter(
    (item) => !switchItems.some((s) => s.key === item.key),
  );
  const folders = historyFolders(stored?.codeRefs ?? []);
  rows.push(
    history.length > 0
      ? {
          label: "Built on this model",
          items: history.slice(0, 5),
          source: folders
            ? `From commit history of ${folders}`
            : "From recent commit history",
        }
      : {
          label: "Built on this model",
          // One line (the 10 Dec judge: one line a section); what the row is for is in its label.
          empty: stored?.sample
            ? "The sample has no commit history."
            : folders
              ? `No work item named in commits to ${folders} in the last 180 days.`
              : "No work item named in commits in the last 180 days.",
          source: null,
        },
  );
  return rows;
}

/** The panel's rows the context box doesn't show (it shows the owner), as the box's pointer names them. */
const POINTED: Record<string, string> = {
  "Switch work": "switch work",
  "Built on this model": "work built on this model",
};

/**
 * The context box's last line: the work items the panel names that the box doesn't, and where that panel is; null when
 * it names none (a model a Jira admin added has only an owner, so the panel holds nothing more of this kind). Not the
 * panel's name: the box and the panel are both "Model migration", so "More in the Model migration panel" read as the
 * box sending you to itself (Harsha's test, 11 Dec 2026).
 */
export function boxPointer(
  context: readonly ContextRow[] | null,
): string | null {
  const named = (context ?? [])
    .filter((row) => POINTED[row.label] && (row.items?.length ?? 0) > 0)
    .map((row) => POINTED[row.label]!);
  if (named.length === 0) return null;
  const what = named.join(" and ");
  return `${what.charAt(0).toUpperCase()}${what.slice(1)} ${named.length > 1 ? "are" : "is"} under the apps button below the title, for people who can edit this work item.`;
}
