// The CI to App B event contract, schema v1 (BUILD_BRIEF 5).

/** Value of the event's `schema` field. */
export const SCHEMA_ID = "modelpin.atlassian/v1";

/** The web trigger rejects larger bodies with 413 (5.1, 7.2). */
export const MAX_BODY_BYTES = 190_000;
/** The relay keeps each body under this by truncating (5.2). */
export const RELAY_MAX_BODY_BYTES = 180_000;
/** A reused event_id within this window is a duplicate (5.1). */
export const NONCE_TTL_MINUTES = 15;

export * from "./types";
export * from "./signature";
export { validateEvent, type ValidationResult } from "./validate";
export * from "./decision-query";
