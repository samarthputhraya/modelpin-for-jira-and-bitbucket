// Folding the Retiring models table's rows, in the frontend too: this module imports types only, so the page's
// bundle doesn't pull in the domain's server-side code.

import type { RetiringRow } from "./retiring";

const NOT_IN_REGISTRY = "Not in registry";

/**
 * The table's rows with the models the registry doesn't list and nobody opened a work item for folded away unless
 * `show`, and how many were: they never get a date or a work item, and one scan's handful filled the table with "Not
 * known", "No space yet" and "No work item yet" (fresh-site test, 15 Nov 2026). The summary above the table still
 * counts them, and one with a work item (a check's, say) always stays.
 */
export function foldUnlisted(
  rows: RetiringRow[],
  show: boolean,
): { rows: RetiringRow[]; hidden: number } {
  if (show) return { rows, hidden: 0 };
  const kept = rows.filter(
    (r) => r.status.text !== NOT_IN_REGISTRY || r.workItem !== null,
  );
  return { rows: kept, hidden: rows.length - kept.length };
}
