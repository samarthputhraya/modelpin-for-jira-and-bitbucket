// What else the switch to a vendor-named successor changes in a request, beyond the model id. Each set is read from
// the vendor page it names, on the day it gives; the OpenAI sets were also sent as requests that day
// (docs/OUTREACH.md, 29 Nov 2026, 08:40 and 09:45 IST, and docs/outreach-round7/tis-check/; gpt-6.2-sol on 6 Dec 2026,
// docs/switch-notes-check/gpt-6.2-sol.md). A successor with no set here gets none: the work item says nothing rather
// than guess. Pure: no Forge imports.

export type NotePart = { text: string } | { code: string };

export interface SwitchNotes {
  /** The successor's model id, as the registry names it. */
  model: string;
  notes: NotePart[][];
  /** The vendor page each note was read from. */
  sourceName: string;
  sourceUrl: string;
  /** ISO date the page was read. */
  read: string;
  /** True when the HTTP 400s in the notes were also seen on requests sent that day. */
  tested: boolean;
}

const t = (text: string): NotePart => ({ text });
const c = (code: string): NotePart => ({ code });
const NONE = 'reasoning_effort: "none"';

const READ = "2026-11-29";
const OPENAI_MODELS = "https://developers.openai.com/api/docs/models/";

const MAX_TOKENS: NotePart[] = [
  t("Chat Completions returns HTTP 400 when a request to this model sends "),
  c("max_tokens"),
  t(": send "),
  c("max_completion_tokens"),
  t(" instead."),
];

const TEMPERATURE_WITH_NONE: NotePart[] = [
  t("A "),
  c("temperature"),
  t(
    " other than 1 returns HTTP 400 at the default reasoning effort. To keep sending ",
  ),
  c("temperature"),
  t(", set "),
  c(NONE),
  t(
    ", and test the replacement with that setting: a check at another effort doesn't measure it.",
  ),
];

const TEMPERATURE_WITHOUT_NONE: NotePart[] = [
  t("A "),
  c("temperature"),
  t(
    " other than 1 returns HTTP 400 at the default reasoning effort, and this model refuses ",
  ),
  c("none"),
  t(" for "),
  c("reasoning_effort"),
  t(" (HTTP 400 too), so leave "),
  c("temperature"),
  t(" out."),
];

const TOOLS_ONLY_WITH_NONE: NotePart[] = [
  t("Function calling (tool calling) in Chat Completions works only with "),
  c(NONE),
  t("; OpenAI's page says to use the Responses API for tools."),
];

const TOOLS_NEED_RESPONSES: NotePart[] = [
  t(
    "Tool calling requires the Responses API, so move requests that send tools off Chat Completions.",
  ),
];

function openai(
  model: string,
  notes: NotePart[][],
  read: string = READ,
): SwitchNotes {
  return {
    model,
    notes,
    sourceName: `OpenAI's ${model} model page`,
    sourceUrl: `${OPENAI_MODELS}${model}`,
    read,
    tested: true,
  };
}

const ANTHROPIC_SAMPLING: NotePart[] = [
  t("This model returns HTTP 400 for a "),
  c("temperature"),
  t(", "),
  c("top_p"),
  t(" or "),
  c("top_k"),
  t(" other than the default, and API version "),
  c("2026-10-21"),
  t(" removes them: leave them out."),
];

function anthropic(model: string): SwitchNotes {
  return {
    model,
    notes: [ANTHROPIC_SAMPLING],
    sourceName: "Anthropic's model deprecations page",
    sourceUrl:
      "https://platform.claude.com/docs/en/about-claude/model-deprecations",
    read: READ,
    tested: false,
  };
}

const PREFILL: NotePart[] = [
  t("A request that ends with a "),
  c("model"),
  t(" turn (a prefilled reply) returns HTTP 400: drop that last turn."),
];

const SETS: readonly SwitchNotes[] = [
  openai("gpt-6-luna", [
    MAX_TOKENS,
    TEMPERATURE_WITH_NONE,
    TOOLS_ONLY_WITH_NONE,
  ]),
  openai("gpt-6-sol", [
    MAX_TOKENS,
    TEMPERATURE_WITH_NONE,
    TOOLS_ONLY_WITH_NONE,
  ]),
  openai("gpt-6.1-terra", [
    MAX_TOKENS,
    TEMPERATURE_WITH_NONE,
    TOOLS_NEED_RESPONSES,
  ]),
  openai("gpt-6.1-sol", [
    MAX_TOKENS,
    TEMPERATURE_WITHOUT_NONE,
    TOOLS_NEED_RESPONSES,
  ]),
  // Modelpin 0.5.8's successor for gpt-5, gpt-5-pro, gpt-5.1, o3 and o3-pro.
  openai(
    "gpt-6.2-sol",
    [MAX_TOKENS, TEMPERATURE_WITHOUT_NONE, TOOLS_NEED_RESPONSES],
    "2026-12-06",
  ),
  openai("gpt-5.6-terra", [MAX_TOKENS, TEMPERATURE_WITH_NONE]),
  openai("gpt-5.6-sol", [MAX_TOKENS, TEMPERATURE_WITH_NONE]),
  openai("gpt-5.6-luna", [MAX_TOKENS, TEMPERATURE_WITH_NONE]),
  anthropic("claude-sonnet-5-5"),
  anthropic("claude-opus-5-5"),
  anthropic("claude-opus-4-8"),
  {
    model: "gemini-3.8-flash",
    notes: [
      [
        t("Replace "),
        c("thinking_budget"),
        t(" with "),
        c("thinking_level"),
        t(" set to "),
        c("low"),
        t(", "),
        c("medium"),
        t(" or "),
        c("high"),
        t("; "),
        c("minimal"),
        t(" returns an error on this model."),
      ],
      [
        t("Leave "),
        c("temperature"),
        t(", "),
        c("top_p"),
        t(", "),
        c("top_k"),
        t(" and "),
        c("candidate_count"),
        t(
          " out of requests: Google's guide says to remove them for this model.",
        ),
      ],
      PREFILL,
    ],
    sourceName: "Google's What's new in Gemini 3.8 Flash page",
    sourceUrl:
      "https://ai.google.dev/gemini-api/docs/whats-new-gemini-3.8#migrate-to-gemini-3-8-flash",
    read: READ,
    tested: false,
  },
  {
    model: "gemini-3.5-flash-lite",
    notes: [
      [
        t("For agents that call tools, set "),
        c("thinking_level"),
        t(" to "),
        c("medium"),
        t(" or "),
        c("high"),
        t(", as Google's guide says: this model's default is "),
        c("minimal"),
        t("."),
      ],
      [
        t("This model ignores "),
        c("temperature"),
        t(", "),
        c("top_p"),
        t(" and "),
        c("top_k"),
        t(
          ", and Google says later models will return HTTP 400 for them: leave them out.",
        ),
      ],
      PREFILL,
    ],
    sourceName:
      "Google's What's new in Gemini 3.6 Flash and 3.5 Flash-Lite page",
    sourceUrl:
      "https://ai.google.dev/gemini-api/docs/whats-new-gemini-3.6#migrate-to-gemini-3-5-flash-lite",
    read: READ,
    tested: false,
  },
];

const BY_MODEL = new Map(SETS.map((s) => [s.model, s]));

/** The notes for a successor, or null when none are recorded for it. */
export function switchNotes(
  successor: string | null | undefined,
): SwitchNotes | null {
  return successor ? (BY_MODEL.get(successor) ?? null) : null;
}

/** Every successor with notes, for tests and the registry cross-check. */
export const SWITCH_NOTE_MODELS: readonly string[] = SETS.map((s) => s.model);

/** One note as plain text, code spans in backticks (the agent's and Automation's form). */
export function notePlain(note: NotePart[]): string {
  return note.map((p) => ("code" in p ? `\`${p.code}\`` : p.text)).join("");
}
