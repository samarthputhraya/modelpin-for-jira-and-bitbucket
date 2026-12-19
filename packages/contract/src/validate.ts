// Validates a parsed event against the v1 schema with the precompiled validator (src/generated, DECISIONS,
// 9 Nov 2026). Error strings carry JSON paths and ajv's message only, never instance values.

import validate from "./generated/validate-event";
import type { ModelpinEvent } from "./types";

export type ValidationResult =
  { ok: true; event: ModelpinEvent } | { ok: false; errors: string[] };

export function validateEvent(value: unknown): ValidationResult {
  if (validate(value)) return { ok: true, event: value as ModelpinEvent };
  const errors = (validate.errors ?? []).map(
    (e) => `${e.instancePath || "/"} ${e.message ?? "is invalid"}`,
  );
  return { ok: false, errors: errors.length > 0 ? errors : ["/ is invalid"] };
}
