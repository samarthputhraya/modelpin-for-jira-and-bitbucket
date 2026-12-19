// Finding the migration behind a work item, shared by the panel (domain/panel.ts) and the decision control
// (domain/decision.ts). BUILD_BRIEF 7.6 read rule: the browse check runs as the user before anything stored is
// read, so a user who can't see the work item learns nothing, not even whether it is a migration.

import type { MigrationRow } from "./migration";
import type { RunRecord } from "./panel";

export const ISSUE_KEY = /^[A-Z][A-Z0-9_]+-[1-9][0-9]*$/;

const MIGRATION_ID = /^m:[0-9a-f]{32}$/;

export interface LookupPorts {
  /** Whether the calling user can browse the work item (asUser). */
  canBrowse(issueKey: string): Promise<boolean>;
  migrationForIssue(
    issueKey: string,
  ): Promise<{ id: string; row: MigrationRow } | null>;
  /** The migration id in the work item's own `modelpin` property (read as the user): found after a move, when
   *  the work item's key no longer matches the stored one. Anyone who can edit the work item can change it, so
   *  it is only a hint (see `sameWorkItem`). */
  migrationIdFromProperty(issueKey: string): Promise<string | null>;
  migrationById(id: string): Promise<MigrationRow | null>;
  /** Whether `storedKey`, read as the user, is the work item now at `currentKey` (Jira resolves a moved work
   *  item's old key to its new one). False when the user can't browse it. */
  sameWorkItem(storedKey: string, currentKey: string): Promise<boolean>;
}

export type Lookup =
  | { ok: true; issueKey: string; id: string; row: MigrationRow }
  | { ok: false; error: "invalid" | "no-access" | "not-migration" };

export async function findMigration(
  ports: LookupPorts,
  issueKey: unknown,
): Promise<Lookup> {
  if (typeof issueKey !== "string" || !ISSUE_KEY.test(issueKey))
    return { ok: false, error: "invalid" };
  if (!(await ports.canBrowse(issueKey)))
    return { ok: false, error: "no-access" };
  const found = await ports.migrationForIssue(issueKey);
  // The index can lag a write by a moment; the row read by its key is current (apply.ts does the same).
  if (found)
    return {
      ok: true,
      issueKey,
      id: found.id,
      row: (await ports.migrationById(found.id)) ?? found.row,
    };
  const id = await ports.migrationIdFromProperty(issueKey);
  const row =
    id && MIGRATION_ID.test(id) ? await ports.migrationById(id) : null;
  // The property is only a hint: the row must belong to this very work item, checked as the user, so a
  // property copied onto another work item shows nothing (security review, 9 Nov 2026).
  const bound =
    row?.issueKey && ISSUE_KEY.test(row.issueKey)
      ? await ports.sameWorkItem(row.issueKey, issueKey)
      : false;
  return row && id && bound
    ? { ok: true, issueKey, id, row }
    : { ok: false, error: "not-migration" };
}

/** Only a record from this migration's own repository and model is used: the panel, getRun, the decision and the
 *  move all check it (security reviews, 10 Nov 2026). */
export function belongsTo(record: RunRecord, row: MigrationRow): boolean {
  return (
    record.source.repo_key === row.repoKey &&
    record.check.from_model === row.currentModel
  );
}
