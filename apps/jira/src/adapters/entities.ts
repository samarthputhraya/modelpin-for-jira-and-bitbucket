// The `migration` and `checkrun` Custom Entities (BUILD_BRIEF 7.5, docs/DESIGN_SPEC.md 7) and the plain KVS
// values the consumer keeps. Queries always paginate.

import { kvs, Sort } from "@forge/kvs";
import type { CheckrunRow, MigrationRow } from "../domain/migration";
import { compact } from "../domain/migration";

export const MIGRATION = "migration";
export const CHECKRUN = "checkrun";
const PAGE = 100;

export async function getMigration(
  id: string,
): Promise<MigrationRow | undefined> {
  return kvs.entity<MigrationRow>(MIGRATION).get(id);
}

export async function putMigration(
  id: string,
  row: MigrationRow,
): Promise<void> {
  await kvs.entity<MigrationRow>(MIGRATION).set(id, compact(row));
}

export async function listMigrations(
  repoKey: string,
): Promise<{ id: string; row: MigrationRow }[]> {
  const found: { id: string; row: MigrationRow }[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 50; page += 1) {
    let query = kvs
      .entity<MigrationRow>(MIGRATION)
      .query()
      .index("by-repo", { partition: [repoKey] })
      .limit(PAGE);
    if (cursor) query = query.cursor(cursor);
    const result = await query.getMany();
    for (const item of result.results)
      found.push({ id: item.key, row: item.value });
    cursor = result.nextCursor;
    if (!cursor) break;
  }
  return found;
}

/** The newest migrations (at most 200), with their ids: what the daily date check reads (domain/datecheck.ts). */
export async function newestMigrations(): Promise<
  { id: string; row: MigrationRow }[]
> {
  const found: { id: string; row: MigrationRow }[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 2; page += 1) {
    let query = kvs
      .entity<MigrationRow>(MIGRATION)
      .query()
      .index("by-updated")
      .sort(Sort.DESC)
      .limit(100);
    if (cursor) query = query.cursor(cursor);
    const result = await query.getMany();
    for (const item of result.results)
      found.push({ id: item.key, row: item.value });
    cursor = result.nextCursor;
    if (!cursor) break;
  }
  return found;
}

export async function getCheckrun(
  key: string,
): Promise<CheckrunRow | undefined> {
  return kvs.entity<CheckrunRow>(CHECKRUN).get(key);
}

export async function putCheckrun(
  key: string,
  row: CheckrunRow,
): Promise<void> {
  await kvs.entity<CheckrunRow>(CHECKRUN).set(key, compact(row));
}

export async function putValue(key: string, value: unknown): Promise<void> {
  await kvs.set(key, value);
}

export async function getMarker(
  key: string,
): Promise<Record<string, unknown> | undefined> {
  const value = await kvs.get<Record<string, unknown>>(key);
  return value && typeof value === "object" ? value : undefined;
}

export async function setMarker(
  key: string,
  value: Record<string, unknown>,
): Promise<void> {
  await kvs.set(key, value);
}

export async function deleteMarker(key: string): Promise<void> {
  await kvs.delete(key);
}
