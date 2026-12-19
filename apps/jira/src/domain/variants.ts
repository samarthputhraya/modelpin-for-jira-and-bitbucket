// The live check's three prompts and their words. No Node imports: the page bundles this module
// (frontend/live.tsx), while domain/live.ts uses Node's crypto.

/**
 * The demo repository's branches: the prompt as first written, with two stricter rules, or with the first prompt's
 * rules as steps to take in turn (added 15 Nov 2026, after 10 clean repeat checks on each replacement; docs/LIVE_RUNS.md).
 */
export const LIVE_VARIANTS = ["main", "fixed-prompt", "explicit-rules"] as const;
export type LiveVariant = (typeof LIVE_VARIANTS)[number];

/** Each prompt's one set of words: the dialog's choice, the result's prompt line, and a table heading's short form. */
export const VARIANT_LABELS: Record<
  LiveVariant,
  { choice: string; prompt: string; short: string }
> = {
  main: {
    choice: "As first written",
    prompt: "Prompt as first written",
    short: "as first written",
  },
  "fixed-prompt": {
    choice: "With two stricter rules",
    prompt: "Prompt with two stricter rules",
    short: "two stricter rules",
  },
  "explicit-rules": {
    choice: "With the rules as steps in order",
    prompt: "Prompt with the rules as steps in order",
    short: "rules as steps in order",
  },
};

/** "the prompt with the rules as steps in order": the prompt line inside a sentence ("…, on the prompt as first
 *  written"). A live check's work item holds checks of every prompt, so each result says which one it was. */
export function promptPhrase(variant: LiveVariant): string {
  const label = VARIANT_LABELS[variant].prompt;
  return `the ${label.charAt(0).toLowerCase()}${label.slice(1)}`;
}
