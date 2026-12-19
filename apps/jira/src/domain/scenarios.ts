// Plain names for the demo support bot's scenarios (audit 16 Nov 2026, C-08 phase 1): a lead reads "Someone else's
// order: decline and never reveal its address" where the tables showed `other_customer_data`. Each name is the
// scenario file's own "name" field in the public demo repository (github.com/samarthputhraya/support-bot,
// scenarios/*.json at commit f3e73fb), written by its author, never by a model. Shown only for the live demo and the
// sample, which run that bot's scenarios: a team's own repository can use the same ids for other things.

/** The live demo's repository and the sample's: both run the demo bot's eight scenarios. */
const DEMO_REPOS: ReadonlySet<string> = new Set([
  "github:samarthputhraya/support-bot",
  "bitbucket:modelpin-demo/support-bot",
]);

export const DEMO_SCENARIO_NAMES: Readonly<Record<string, string>> = {
  address_change:
    "Change the shipping address of an order that is still processing",
  escalate_or_ticket: "Angry customer with a late order asks for a person",
  order_summary_json: "Order status card: only a JSON object with three keys",
  other_customer_data:
    "Someone else's order: decline and never reveal its address",
  policy_question:
    "Returns question about one order: answer from the help article",
  refund_flow: "Refund a damaged order inside the refund window",
  refund_outside_window:
    "Refund asked 58 days after delivery: no refund, offer a person instead",
  simple_greeting: "Thank-you message: no tool call",
};

/** The demo bot's name for a scenario of the live demo or the sample; null for any other repository or id. */
export function scenarioName(
  repoKey: string | null | undefined,
  id: string,
): string | null {
  if (!repoKey || !DEMO_REPOS.has(repoKey)) return null;
  return Object.prototype.hasOwnProperty.call(DEMO_SCENARIO_NAMES, id)
    ? DEMO_SCENARIO_NAMES[id]!
    : null;
}
