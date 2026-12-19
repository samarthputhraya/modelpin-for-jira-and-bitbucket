// Which space and work type Setup's pickers (step 4's default, step 5's mapping) show once the spaces, then a
// space's work types, load. Pure, so the frontend's rule is tested here.

import type { ProjectOption, WorkTypeOption } from "../shared/setup";

/**
 * The space to choose by itself once the list loads: the site's only space, when nothing is chosen yet and the whole
 * list was read (Harsha's test, 11 Dec 2026: with one space on the site, step 4 still asked for it). Not a service
 * space: there Modelpin's comments reach customers, so that choice stays the admin's, under the picker's warning.
 */
export function spaceAfterLoad(
  spaces: {
    projects: readonly ProjectOption[];
    loading: boolean;
    complete: boolean;
  },
  current: string | null,
): ProjectOption | undefined {
  if (current || spaces.loading || !spaces.complete) return undefined;
  const [only, ...rest] = spaces.projects;
  return only && rest.length === 0 && !only.service ? only : undefined;
}

/**
 * The work type to switch to after `workTypes` (the chosen space's) load: undefined keeps `current`, which that
 * space has. Otherwise its "Task", else its first. A choice the new space doesn't have is replaced, so switching
 * spaces never leaves the field empty with Save off (seen 6 Dec 2026, from a saved default to another space).
 */
export function workTypeAfterLoad(
  workTypes: readonly WorkTypeOption[],
  current: string | null,
): WorkTypeOption | undefined {
  if (current && workTypes.some((w) => w.id === current)) return undefined;
  return workTypes.find((w) => w.name === "Task") ?? workTypes[0];
}
