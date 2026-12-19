// Atlassian Document Format builders (BUILD_BRIEF 7.3), pure with snapshot tests. The root is
// { type: "doc", version: 1, content }, a heading needs attrs.level, and the link mark needs attrs.href
// (https://developer.atlassian.com/cloud/jira/platform/apis/document/structure/). Text nodes are never empty.
// Model output never goes into a work item: comments carry Modelpin's verdicts, counts and explanations only.

import type {
  CheckEvent,
  CheckPayload,
  EventSource,
  WatchModel,
} from "@modelpin/contract";
import {
  allRegressionsConfirmed,
  comparedCount,
  displayDate,
  hasPassed,
  isAddedRepo,
  isPlainPath,
  runLabel,
  nextStep,
  outcomeSentence,
  plainCoverageNotes,
  plainExplanation,
  plural,
  providerName,
  repositoryUrl,
  repoName,
  statusWord,
  unmeasurable,
  vendorPageName,
} from "./copy";
import { switchNotes, type NotePart } from "./switch-notes";

export type Mark =
  | { type: "strong" }
  | { type: "code" }
  | { type: "link"; attrs: { href: string } };
export interface TextNode {
  type: "text";
  text: string;
  marks?: Mark[];
}
export interface Node {
  type: string;
  attrs?: Record<string, unknown>;
  content?: (Node | TextNode)[];
}
export interface Doc {
  type: "doc";
  version: 1;
  content: Node[];
}

const MAX_TEXT = 1000;

export function text(value: string, ...marks: Mark[]): TextNode {
  const clean =
    value.length > MAX_TEXT ? `${value.slice(0, MAX_TEXT - 1)}…` : value;
  const node: TextNode = { type: "text", text: clean.length > 0 ? clean : " " };
  if (marks.length > 0) node.marks = marks;
  return node;
}

export const strong = (value: string): TextNode =>
  text(value, { type: "strong" });
export const code = (value: string): TextNode => text(value, { type: "code" });

/** A link only for https URLs; anything else is plain text, never a link. */
export function link(label: string, href: string | null | undefined): TextNode {
  return href && /^https:\/\/\S+$/.test(href)
    ? text(label, { type: "link", attrs: { href } })
    : text(label);
}

export function paragraph(...content: (TextNode | Node)[]): Node {
  return { type: "paragraph", content };
}

/** A user mention (ADF node "mention"): Jira shows the person's name and notifies them. */
export function mention(accountId: string): Node {
  return { type: "mention", attrs: { id: accountId } };
}

export function bulletList(items: TextNode[][]): Node {
  return {
    type: "bulletList",
    content: items.map((item) => ({
      type: "listItem",
      content: [paragraph(...item)],
    })),
  };
}

export function codeBlock(value: string): Node {
  return { type: "codeBlock", content: [text(value)] };
}

function cell(kind: "tableHeader" | "tableCell", content: TextNode[]): Node {
  return { type: kind, content: [paragraph(...content)] };
}

export function factsTable(rows: [string, TextNode[]][]): Node {
  return {
    type: "table",
    attrs: { isNumberColumnEnabled: false, layout: "default" },
    content: rows.map(([label, value]) => ({
      type: "tableRow",
      content: [cell("tableHeader", [text(label)]), cell("tableCell", value)],
    })),
  };
}

export function doc(...content: Node[]): Doc {
  return { type: "doc", version: 1, content };
}

function separated(parts: TextNode[]): TextNode[] {
  return parts.flatMap((part, i) => (i === 0 ? [part] : [text(" · "), part]));
}

const SOURCE_WORDS: Record<string, string> = {
  config: "modelpin.yaml",
  scan: "a code scan",
  baseline: "Modelpin's baseline file",
};

/**
 * The first line of a migration work item's description once a check has come, kept to the latest check (audit 16
 * Nov 2026, M-2): Jira shows the Model migration box collapsed, last on the right, so the first screen showed no
 * outcome. The prefix marks the line as the app's, so the next check replaces it instead of adding another.
 */
export const OUTCOME_PREFIX = "Latest check";

/** "Latest check: No regression on 8 scenarios moving to claude-sonnet-5-5." and, for a live demo check, its prompt.
 *  No date: the description is written on the UTC day while the box and the comments show the viewer's, so the same
 *  check read as 20 Nov here and 21 Nov there (audit 21 Nov 2026, A1); its comment below carries the time. Lines
 *  written before ("Latest check, 18 Nov 2026: …") start with the same prefix, so the next check replaces them. */
export function outcomeLine(event: CheckEvent, prompt: string | null): string {
  const on = prompt ? ` On ${prompt}.` : "";
  return `${OUTCOME_PREFIX}: ${outcomeSentence(event.check)}${on} Each check is a comment below.`;
}

function plainText(node: Node | TextNode): string {
  if (node.type === "text") return (node as TextNode).text;
  return ((node as Node).content ?? []).map(plainText).join("");
}

const startsWith = (node: Node | undefined, prefix: string): boolean =>
  !!node && node.type === "paragraph" && plainText(node).startsWith(prefix);

/**
 * The description with `line` first, replacing the app's earlier line. `note`: the start of a first paragraph that
 * stays first (the live demo's "Live demo from Modelpin for Jira: …", so the work item still says what it is first).
 */
export function withOutcomeLine(
  description: Doc,
  line: string,
  note: string | null = null,
): Doc {
  const rest = [...(description.content ?? [])];
  const head = note && startsWith(rest[0], note) ? [rest.shift()!] : [];
  if (startsWith(rest[0], OUTCOME_PREFIX)) rest.shift();
  return {
    ...description,
    content: [...head, paragraph(strong(line)), ...rest],
  };
}

/** The first words of the description a check opens a work item with (checkDescription), before any scan dated it. */
export const CHECK_INTRO = "Modelpin checked a model change in ";

function isDoc(value: unknown): value is Doc {
  const d = value as Partial<Doc> | null;
  return !!d && d.type === "doc" && Array.isArray(d.content);
}

/**
 * Still the short description a check opened the work item with, below at most the latest check's line: the one a
 * later scan may replace with the retirement facts (fill.ts; QUALITY_REVIEW_4, C-01).
 */
export function isCheckDescription(description: unknown): description is Doc {
  if (!isDoc(description)) return false;
  const rest = description.content;
  const at = startsWith(rest[0], OUTCOME_PREFIX) ? 1 : 0;
  return startsWith(rest[at], CHECK_INTRO);
}

/**
 * The facts of a work item written before its model retired, told as they stand once it has (the date check,
 * datecheck.ts; the 10 Dec 2026 review: KAN-9's description said "Deprecated" and "retires on 30 Nov 2026" beside
 * a box that said "Retired 30 Nov 2026"). Only what watchDescription wrote changes: the first sentence's "which retires
 * on <date>." or "It retires on <date>.", and the facts table's Status and Retires rows. Null when nothing still says
 * the date is ahead, or the description isn't a document.
 */
export function retiredFacts(description: unknown, date: string): Doc | null {
  if (!isDoc(description)) return null;
  let changed = false;
  const phrases: [string, string][] = [
    [`, which retires on ${date}.`, `, which was retired on ${date}.`],
    [` It retires on ${date}.`, ` It was retired on ${date}.`],
  ];
  const inText = (node: Node | TextNode): Node | TextNode => {
    if (node.type === "text") {
      const t = node as TextNode;
      const marked = (t.marks ?? []).some((m) => m.type === "code");
      if (marked) return t;
      let value = t.text;
      for (const [ahead, past] of phrases)
        if (value.includes(ahead)) value = value.split(ahead).join(past);
      if (value === t.text) return t;
      changed = true;
      return { ...t, text: value };
    }
    const n = node as Node;
    if (n.type === "tableRow") return inRow(n);
    return n.content ? { ...n, content: n.content.map(inText) } : n;
  };
  const inRow = (row: Node): Node => {
    const [label, value, ...more] = row.content ?? [];
    if (!label || !value || more.length > 0) return row;
    const name = plainText(label);
    if (name === "Retires") {
      changed = true;
      return {
        ...row,
        content: [cell("tableHeader", [text("Retired")]), value],
      };
    }
    if (name === "Status" && plainText(value) !== "Retired") {
      changed = true;
      return { ...row, content: [label, cell("tableCell", [text("Retired")])] };
    }
    return row;
  };
  const content = description.content.map((n) => inText(n) as Node);
  return changed ? { ...description, content } : null;
}

/** The retirement facts (watchDescription) in place of a check's short description, the latest check's line kept
 *  first. */
export function withFacts(current: Doc, facts: Doc): Doc {
  const first = current.content[0];
  const head = first && startsWith(first, OUTCOME_PREFIX) ? [first] : [];
  return { ...facts, content: [...head, ...facts.content] };
}

const notePart = (p: NotePart): TextNode =>
  "code" in p ? code(p.code) : text(p.text);

/** What else the switch to the named successor changes (domain/switch-notes.ts), with the page it was read from; none
 *  when no notes are recorded for that successor. */
export function switchNoteNodes(successor: string | null | undefined): Node[] {
  const set = switchNotes(successor);
  if (!set) return [];
  return [
    paragraph(
      text(
        "Besides the model ID, these request changes are recorded for the switch to ",
      ),
      code(set.model),
      text(", from "),
      link(set.sourceName, set.sourceUrl),
      text(
        `, read ${displayDate(set.read)}.${set.tested ? " Each HTTP 400 below was also seen on a test request that day." : ""} Modelpin didn't check which of these your code sends:`,
      ),
    ),
    bulletList(set.notes.map((note) => note.map(notePart))),
  ];
}

/** Where to find the evidence: the panel is added from the apps button under the work item's title. */
export const PANEL_POINTER =
  "For the evidence, select View evidence in the Model migration box on the right, or the apps button under the title, then Model migration.";

/**
 * The description of a work item opened from a watch event (7.3), worded for the day it opens. `scan`: a repository
 * scan a Jira admin started (domain/live.ts). Its repository isn't the site's, so no pull request there reports here
 * and no check ever reaches the work item (Gate 2 review, 14 Nov 2026).
 */
export function watchDescription(
  repoKey: string,
  model: WatchModel,
  nowMs: number,
  scan = false,
): Doc {
  const repo = repoName(repoKey);
  const retired =
    model.retired_at !== null && hasPassed(model.retired_at, nowMs);
  // A model a Jira admin added by hand (domain/added.ts): nothing found it in code, and no check reports here.
  const added = isAddedRepo(repoKey);
  const when = model.retired_at
    ? retired
      ? `, which was retired on ${displayDate(model.retired_at)}.`
      : `, which retires on ${displayDate(model.retired_at)}.`
    : model.status
      ? `, which is ${model.status}. No retirement date is published.`
      : ". The registry has no status or retirement date for it.";
  // Its own sentence for the date: "which retires" would attach to "calls".
  const addedWhen = model.retired_at
    ? retired
      ? ` It was retired on ${displayDate(model.retired_at)}.`
      : ` It retires on ${displayDate(model.retired_at)}.`
    : model.status
      ? ` It is ${model.status}. No retirement date is published.`
      : " The registry has no status or retirement date for it.";
  const intro = added
    ? [
        text("A Jira admin added "),
        code(model.id),
        text(` in Modelpin for Jira as a model your team calls.${addedWhen}`),
      ]
    : [
        text(`Modelpin found that ${repo} still uses `),
        code(model.id),
        text(when),
      ];
  const rows: [string, TextNode[]][] = [
    ["Model", [code(model.id)]],
    // Once the date has passed the model is retired, whatever the vendor's announced status (Gate 2 follow-up).
    ["Status", [text(retired ? "Retired" : statusWord(model.status))]],
    [
      retired ? "Retired" : "Retires",
      [
        text(
          model.retired_at
            ? displayDate(model.retired_at)
            : "No date published",
        ),
      ],
    ],
  ];
  if (model.replacement_id) {
    const vendor = providerName(model.replacement_provider);
    rows.push([
      vendor ? `Successor named by ${vendor}` : "Named successor",
      [code(model.replacement_id)],
    ]);
  }
  if (model.source_url) {
    const checked = model.fetched_at
      ? `, checked ${displayDate(model.fetched_at)}`
      : "";
    rows.push([
      "Source",
      [link(vendorPageName(model.source_url), model.source_url), text(checked)],
    ]);
  }
  // The files that name the model say more than how it was found; the finders are the fallback.
  // A scanned repository is a stranger's: only plain paths are named (security review S1).
  const files = (
    scan ? model.code_refs.filter(isPlainPath) : model.code_refs
  ).slice(0, 3);
  const used = model.sources.map((s) => SOURCE_WORDS[s] ?? s);
  if (files.length > 0)
    rows.push(["Found in", separated(files.map((f) => code(f)))]);
  else if (used.length > 0) rows.push(["Found in", [text(used.join(", "))]]);
  // The pointer comes right after the first sentence: a reader who stops there still finds the evidence.
  const content: Node[] = [
    paragraph(...intro),
    // A scan's or an added model's work item has no evidence to point to; the facts table holds what was read.
    ...(scan || added ? [] : [paragraph(text(PANEL_POINTER))]),
    factsTable(rows),
    ...switchNoteNodes(model.replacement_id),
  ];
  // No command for a scan: without Modelpin scenarios and a baseline, which a stranger's repository rarely has,
  // `modelpin check` gives no verdict (BUILD_BRIEF A.2), and its result wouldn't come back here anyway. Nor for an
  // added model: a pipeline's check lands on that pipeline's own migration.
  if (scan || added) {
    content.push(
      paragraph(
        text(
          "To test a replacement, add Modelpin to a pipeline you control (Modelpin, Setup, step 3 Pipeline snippets). Its results go to a separate work item, not this one.",
        ),
      ),
    );
    return doc(...content);
  }
  const command = codeBlock(
    model.check_command ??
      `modelpin check --from ${model.id} --to <replacement model>`,
  );
  content.push(
    paragraph(
      text(
        "To test a replacement, open a pull request that changes the model. To run the check on your own machine instead:",
      ),
    ),
    command,
    paragraph(text("Modelpin for Jira adds a comment here after each check.")),
  );
  return doc(...content);
}

/** The description of a work item opened from a check event, when no watch event came first. */
export function checkDescription(event: CheckEvent): Doc {
  const repo = repoName(event.source.repo_key);
  return doc(
    paragraph(
      text(`${CHECK_INTRO}${repo}: `),
      code(event.check.from_model),
      text(" → "),
      code(event.check.to_model),
      text("."),
    ),
    paragraph(
      text(
        `Modelpin for Jira adds a comment here after each check. ${PANEL_POINTER}`,
      ),
    ),
  );
}

const SHOWN_SCENARIOS = 5;

/** The verdict comment, one per run (7.3): the models, the outcome, each changed scenario in plain words, the
 *  counts, what wasn't measured, the next step, then the pull request and pipeline. `prompt` is a live demo check's
 *  prompt ("the prompt as first written", domain/variants.ts), said beside the models; null for any other check. */
export function verdictComment(
  event: CheckEvent,
  prompt: string | null = null,
  /** The live demo's: nothing measured never says to run it again (copy.ts, nextStep; H-1). */
  live = false,
): Doc {
  const check = event.check;
  const source = event.source;
  const next =
    check.outcome === "regression"
      ? "Fix the prompt or code and run the check again, or test another model, before the switch ships."
      : nextStep(check, source, live);
  const content: Node[] = [
    paragraph(
      strong(
        `${check.from_model} → ${check.to_model}${prompt ? `, on ${prompt}` : ""}: `,
      ),
      text(outcomeSentence(check)),
    ),
  ];

  const keepConfirmed = !allRegressionsConfirmed(check);
  const serious = check.results.filter(
    (r) => r.verdict === "regression" || r.verdict === "insufficient_evidence",
  );
  if (serious.length > 0) {
    const shown = serious.slice(0, SHOWN_SCENARIOS);
    const items = shown.map((r) => [
      code(r.scenario_id),
      text(
        r.verdict === "regression"
          ? `: ${plainExplanation(r.explanation, { keepConfirmed })}`
          : ": couldn't be measured on the second set of runs.",
      ),
    ]);
    if (serious.length > shown.length)
      items.push([
        text(
          `And ${serious.length - shown.length} more in the Model migration panel.`,
        ),
      ]);
    content.push(bulletList(items));
  }
  const minor = check.results.filter((r) => r.verdict === "changed_minor");
  if (minor.length > 0)
    content.push(
      paragraph(
        text(
          `Also ${plural(minor.length, "minor change")}, which doesn't fail the build: ${minor
            .slice(0, SHOWN_SCENARIOS)
            .map((r) => r.scenario_id)
            .join(", ")}${minor.length > SHOWN_SCENARIOS ? " and more" : ""}.`,
        ),
      ),
    );

  // A run that compared nothing gets no row of zeros: it would read like a result (copy review, 9 Nov).
  const compared = comparedCount(check) + check.not_compared.length;
  if (compared > 0) {
    const m = unmeasurable(check);
    content.push(
      paragraph(
        text(
          `Of ${plural(compared, "scenario")}: ${plural(check.counts.regression, "regression")}, ${plural(check.counts.changed_minor, "minor change")}, ${check.counts.unchanged} unchanged, ${m} couldn't be measured.`,
        ),
      ),
    );
  }

  content.push(...notMeasuredNodes(check, compared));
  content.push(
    paragraph(text([next, PANEL_POINTER].filter(Boolean).join(" "))),
  );
  content.push(...runLinks(source, event.modelpin_version));
  return doc(...content);
}

/** "Not measured" and its list (coverage notes, then match overrides), or the line saying there was nothing. */
function notMeasuredNodes(check: CheckPayload, compared: number): Node[] {
  const notes = plainCoverageNotes(check.coverage_notes);
  const overrides = Object.entries(check.match_overrides)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(
      ([id, mode]) =>
        `${id} accepted with ${mode} matching, set in its scenario file.`,
    );
  const notMeasured = [...notes, ...overrides];
  if (notMeasured.length > 0) {
    const shown = notMeasured.slice(0, 10);
    return [
      paragraph(strong("Not measured")),
      bulletList([
        ...shown.map((n) => [text(n)]),
        ...(notMeasured.length > shown.length
          ? [
              [
                text(
                  `And ${notMeasured.length - shown.length} more in the Model migration panel.`,
                ),
              ],
            ]
          : []),
      ]),
    ];
  }
  if (compared > 0 && check.outcome !== "error")
    return [paragraph(text("Modelpin reported nothing it couldn't measure."))];
  return [];
}

/** The pull request and build, then the commit: the run named in plain text when its URL is outside the
 *  repository, which is never linked. */
function runLinks(
  source: EventSource,
  modelpinVersion?: string | null,
): Node[] {
  const content: Node[] = [];
  const links: TextNode[] = [];
  const prUrl = repositoryUrl(source.repo_key, source.pr_url);
  const buildUrl = repositoryUrl(source.repo_key, source.build_url);
  const repo = repoName(source.repo_key);
  if (prUrl || source.pr_id) {
    const name = source.pr_id
      ? `Pull request #${source.pr_id}`
      : `Pull request in ${repo}`;
    links.push(prUrl ? link(name, prUrl) : text(name));
  }
  if (buildUrl || source.build_number) {
    const name = source.build_number
      ? runLabel(source.ci, source.build_number)
      : `${source.ci === "github" ? "GitHub run" : "Pipeline"} in ${repo}`;
    links.push(buildUrl ? link(name, buildUrl) : text(name));
  }
  if (links.length > 0) content.push(paragraph(...separated(links)));

  const at = source.commit ? ` at commit ${source.commit.slice(0, 7)}` : "";
  const version = modelpinVersion ? ` with Modelpin ${modelpinVersion}` : "";
  if (at || version) content.push(paragraph(text(`Checked${at}${version}.`)));
  return content;
}

export interface DecisionCommentInput {
  decision: "go" | "no-go" | "pin";
  /** Already cleaned and at most 500 characters (domain/decision.ts); empty when none was given. */
  reason: string;
  check: CheckPayload;
  source: EventSource;
  /** The model's retirement date (ISO), for "pin", and the vendor page it comes from. */
  retiredAt: string | null;
  sourceUrl: string | null;
  /** Today (yyyy-mm-dd), so a date that has passed says "retired". */
  today: string;
  /** The other candidates tested on this migration, newest first: "gpt-6-luna (2 regressions)". */
  alsoTested: string[];
  sample: boolean;
  /** A live demo check's prompt ("the prompt with the rules as steps in order"): the decision holds on that prompt. */
  prompt?: string | null;
}

const DECISION_LINE: Record<DecisionCommentInput["decision"], string> = {
  go: "Decision: Go.",
  "no-go": "Decision: No-go.",
  pin: "Decision: Pin.",
};

/** " It retires on 1 Apr 2027, according to the OpenAI deprecations page." with the page linked, or the registry
 *  named when there is no page. */
function retirementSentence(input: DecisionCommentInput): TextNode[] {
  if (!input.retiredAt) return [];
  const verb = input.retiredAt < input.today ? "retired" : "retires";
  const when = ` It ${verb} on ${displayDate(input.retiredAt)}, according to `;
  return input.sourceUrl && /^https:\/\/\S+$/.test(input.sourceUrl)
    ? [
        text(`${when}the `),
        link(vendorPageName(input.sourceUrl), input.sourceUrl),
        text("."),
      ]
    : [text(`${when}Modelpin's registry.`)];
}

/** The comment that records a go, no-go or pin (design spec 3.6), posted as the user who decided: what was
 *  decided, their reason, and the evidence it rests on (the candidate, counts, what wasn't measured, the run). */
export function decisionComment(input: DecisionCommentInput): Doc {
  const { check, source } = input;
  const on = input.prompt ? ` on ${input.prompt}.` : ".";
  const what: TextNode[] =
    input.decision === "go"
      ? [text(" Switch to "), code(check.to_model), text(on)]
      : input.decision === "no-go"
        ? [text(" Don't switch to "), code(check.to_model), text(on)]
        : [
            text(" Stay on "),
            code(check.from_model),
            text(" for now."),
            ...retirementSentence(input),
          ];
  const content: Node[] = [
    paragraph(strong(DECISION_LINE[input.decision]), ...what),
  ];
  if (input.reason) {
    const lines = input.reason.split("\n");
    content.push({
      type: "paragraph",
      content: [
        strong("Reason: "),
        ...lines.flatMap((line, i) =>
          i === 0
            ? [text(line)]
            : [{ type: "hardBreak" } as Node, ...(line ? [text(line)] : [])],
        ),
      ],
    });
  }
  content.push(
    paragraph(
      strong(input.sample ? "Evidence (sample data): " : "Evidence: "),
      text(
        `${check.from_model} → ${check.to_model}${input.prompt ? `, on ${input.prompt}` : ""}. ${outcomeSentence(check)}`,
      ),
    ),
  );
  const regressed = check.results
    .filter((r) => r.verdict === "regression")
    .map((r) => r.scenario_id);
  if (regressed.length > 0)
    content.push(
      paragraph(
        text("Regressed: "),
        ...separated(regressed.slice(0, SHOWN_SCENARIOS).map((id) => code(id))),
        text(
          regressed.length > SHOWN_SCENARIOS
            ? ` and ${regressed.length - SHOWN_SCENARIOS} more.`
            : ".",
        ),
      ),
    );
  const compared = comparedCount(check) + check.not_compared.length;
  if (compared > 0) {
    const m = unmeasurable(check);
    content.push(
      paragraph(
        text(
          `Of ${plural(compared, "scenario")}: ${plural(check.counts.regression, "regression")}, ${plural(check.counts.changed_minor, "minor change")}, ${check.counts.unchanged} unchanged, ${m} couldn't be measured.`,
        ),
      ),
    );
  }
  if (input.alsoTested.length > 0)
    content.push(
      paragraph(
        text(`Also tested: ${input.alsoTested.slice(0, 5).join(", ")}.`),
      ),
    );
  content.push(...notMeasuredNodes(check, compared));
  content.push(...runLinks(source));
  content.push(paragraph(text("Recorded with Modelpin for Jira.")));
  return doc(...content);
}

/** The one comment when a scan of the repository no longer finds the model (7.3). The work item's status is
 *  left alone: workflows differ per site, so the person who owns it closes it. */
export function resolvedComment(
  model: string,
  repoKey: string,
  branch: string | null,
  commit: string | null,
): Doc {
  const where = [
    branch ? ` on ${branch}` : "",
    commit ? ` at ${commit.slice(0, 7)}` : "",
  ].join("");
  return doc(
    paragraph(
      text("Modelpin no longer finds "),
      code(model),
      text(
        ` in ${repoName(repoKey)}${where}, so it has stopped tracking this migration. This work item's status hasn't changed.`,
      ),
    ),
  );
}
