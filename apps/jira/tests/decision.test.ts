import type { CheckEvent, WatchEvent } from "@modelpin/contract";
import { describe, expect, it } from "vitest";
import { decisionComment, type Doc } from "../src/domain/adf";
import { applyEvent } from "../src/domain/apply";
import {
  alsoTested,
  asDecisionRecord,
  cleanReason,
  decisionOptions,
  decisionView,
  GATE_NOTE,
  goConfirm,
  recordDecision,
  type DecisionPorts,
  type DecisionRecord,
} from "../src/domain/decision";
import { decisionPrompt } from "../src/domain/decision-copy";
import { runNotice } from "../src/domain/history";
import { keys } from "../src/domain/keys";
import {
  LIVE_DEMO_MODEL,
  LIVE_DEMO_REPO,
  liveMigrationId,
} from "../src/domain/live";
import type { CheckrunRow } from "../src/domain/migration";
import { loadPanel, type PanelView, type RunRecord } from "../src/domain/panel";
import { demoCheck, demoWatch, FakeWorld, golden } from "./fakes";

const REPO = "bitbucket:modelpin-demo/support-bot";
const NANO = "gpt-5.4-nano-2026-03-17";
const MIGRATION = keys.migrationId(REPO, NANO);
const FIRST_RUN = "b".repeat(64);
const SECOND_RUN = "c".repeat(64);

/** A demo migration with a watch and one regression check (2 confirmed regressions, gpt-6-luna). */
async function storedWorld(...checks: CheckEvent[]): Promise<FakeWorld> {
  const world = new FakeWorld();
  await applyEvent(world.ports(), demoWatch());
  for (const check of checks.length > 0 ? checks : [demoCheck()]) {
    world.now += 60_000;
    await applyEvent(world.ports(), check);
  }
  return world;
}

function cleanCheck(runKey = SECOND_RUN): CheckEvent {
  const event = demoCheck({ pr_id: 15, build_number: "53" }, runKey);
  const clean = golden<CheckEvent>("clean");
  event.check = {
    ...clean.check,
    run_key: runKey,
    from_model: NANO,
    to_model: "gpt-6-sol",
  };
  event.sent_at = "2026-11-09T07:00:00Z";
  return event;
}

interface Posted {
  issueKey: string;
  body: Doc;
  property: unknown;
}

function ports(
  world: FakeWorld,
  options: {
    browsable?: boolean;
    canComment?: boolean;
    comment?: "posted" | "forbidden" | "limit" | "failed";
    saveFailures?: number;
    claimed?: boolean;
  } = {},
): DecisionPorts & {
  posted: Posted[];
  saved: DecisionRecord[];
  calls: string[];
  deleted: Set<string>;
  claims: string[];
} {
  const posted: Posted[] = [];
  const saved: DecisionRecord[] = [];
  const calls: string[] = [];
  const deleted = new Set<string>();
  const claims: string[] = [];
  let saveFailures = options.saveFailures ?? 0;
  let held = options.claimed ?? false;
  return {
    posted,
    saved,
    calls,
    deleted,
    claims,
    canComment: async () => (
      calls.push("canComment"),
      options.canComment ?? true
    ),
    commentAuthor: async (_key, id) =>
      deleted.has(id) ? "gone" : "712020:sam",
    claimDecision: async () => {
      claims.push("claim");
      if (held) return false;
      held = true;
      return true;
    },
    releaseDecision: async () => {
      claims.push("release");
      held = false;
    },
    canBrowse: async () => (calls.push("canBrowse"), options.browsable ?? true),
    migrationForIssue: async (key) => {
      calls.push("migration");
      for (const [id, row] of world.migrations)
        if (row.issueKey === key) return { id, row };
      return null;
    },
    migrationIdFromProperty: async () => null,
    migrationById: async (id) => world.migrations.get(id) ?? null,
    sameWorkItem: async () => false,
    runRecord: async (runKey) =>
      (world.values.get(keys.run(runKey)) as RunRecord) ?? null,
    checkruns: async (id) =>
      [...world.checkruns.values()].filter((r) => r.migrationKey === id),
    decisionRecord: async (id) =>
      asDecisionRecord(world.values.get(keys.decision(id))),
    postDecisionComment: async (issueKey, body, property) => {
      calls.push("comment");
      const status = options.comment ?? "posted";
      if (status !== "posted") return { status };
      posted.push({ issueKey, body, property });
      return { status: "posted", id: String(5000 + posted.length) };
    },
    saveDecision: async (id, record) => {
      if (saveFailures > 0) {
        saveFailures -= 1;
        throw new Error("KVS busy");
      }
      saved.push(record);
      world.values.set(keys.decision(id), record);
    },
    nowMs: () => world.now,
  };
}

function issueKeyOf(world: FakeWorld): string {
  return world.migrations.get(MIGRATION)!.issueKey!;
}

function validAdf(doc: Doc): void {
  expect(doc).toMatchObject({ type: "doc", version: 1 });
  const walk = (node: unknown): void => {
    const n = node as {
      type: string;
      text?: string;
      marks?: { type: string; attrs?: { href?: string } }[];
      content?: unknown[];
    };
    if (n.type === "text") {
      expect(n.text && n.text.length > 0).toBe(true);
      for (const mark of n.marks ?? [])
        if (mark.type === "link")
          expect(mark.attrs?.href).toMatch(/^https:\/\//);
    }
    for (const child of n.content ?? []) walk(child);
  };
  walk(doc);
}

const textOf = (doc: Doc): string =>
  JSON.stringify(doc)
    .match(/"text":"((?:[^"\\]|\\.)*)"/g)!
    .map((m) => JSON.parse(m.slice(7)) as string)
    .join("");

describe("decision: what the panel offers", () => {
  it("offers go, no-go and pin on the latest check, naming both models and the retirement date", async () => {
    const world = await storedWorld();
    const row = world.migrations.get(MIGRATION)!;
    const latest = world.values.get(keys.run(FIRST_RUN)) as RunRecord;
    const view = decisionView(
      row,
      latest,
      null,
      [],
      null,
      false,
      "2026-11-09",
    )!;
    expect(view.recorded).toBeNull();
    expect(view.unavailable).toBe(false);
    expect(view.form?.runKey).toBe(FIRST_RUN);
    expect(view.form?.options).toEqual([
      { value: "go", label: "Go: switch to gpt-6-luna" },
      { value: "no-go", label: "No-go: don't switch to gpt-6-luna" },
      {
        value: "pin",
        label: `Pin: stay on ${NANO} for now (retires 1 Apr 2027)`,
      },
    ]);
    expect(view.form?.confirmGo).toEqual({
      title: "Switch with 2 regressions",
      body: "Modelpin found 2 regressions moving to gpt-6-luna (angry_customer, refund_request). Switching now changes how these scenarios behave. If you select Record go, it's posted as a comment on this work item with this evidence.",
    });
  });

  // Audit 16 Nov 2026 (QUALITY_REVIEW_4, D3-6): after the date the form still offered "Pin: stay on <model> for now
  // (retired ...)", and a pin's comment said "Stay on <model> for now" about a model its vendor no longer serves.
  it("offers no pin once the old model's retirement date has come, the day itself included", async () => {
    const world = await storedWorld();
    const row = world.migrations.get(MIGRATION)!;
    const latest = world.values.get(keys.run(FIRST_RUN)) as RunRecord;
    for (const today of ["2027-04-01", "2027-05-10"]) {
      const view = decisionView(row, latest, null, [], null, false, today)!;
      expect(view.form?.options.map((o) => o.value)).toEqual(["go", "no-go"]);
    }
    const before = decisionView(
      row,
      latest,
      null,
      [],
      null,
      false,
      "2027-03-31",
    )!;
    expect(before.form?.options.map((o) => o.value)).toEqual([
      "go",
      "no-go",
      "pin",
    ]);
  });

  it("offers nothing on a migration with no check yet", async () => {
    const world = new FakeWorld();
    await applyEvent(world.ports(), demoWatch());
    const row = world.migrations.get(MIGRATION)!;
    expect(
      decisionView(row, null, null, [], null, false, "2026-11-09"),
    ).toBeNull();
  });

  it("asks for no confirmation before a go on a clean check", async () => {
    const world = await storedWorld(demoCheck(), cleanCheck());
    const row = world.migrations.get(MIGRATION)!;
    const latest = world.values.get(keys.run(SECOND_RUN)) as RunRecord;
    expect(row.state).toBe("clean");
    expect(
      decisionView(row, latest, null, [], null, false, "2026-11-09")?.form
        ?.confirmGo,
    ).toBeNull();
  });

  it("warns before a go when nothing, or not everything, was measured", () => {
    const base = demoCheck().check;
    expect(
      goConfirm({
        ...base,
        outcome: "unmeasurable",
        results: [],
        not_compared: [],
        counts: { ...base.counts, insufficient_evidence: 0 },
      }),
    ).toEqual({
      title: "Switch not measured",
      body: "Modelpin couldn't measure this switch, so there's no evidence that gpt-6-luna behaves the same. If you select Record go, it's posted as a comment on this work item with this evidence.",
    });
    expect(
      goConfirm({
        ...base,
        outcome: "unmeasurable",
        not_compared: ["refund_flow"],
        counts: { ...base.counts, insufficient_evidence: 0 },
      })?.body,
    ).toBe(
      "Modelpin couldn't measure 1 scenario moving to gpt-6-luna, so there's no evidence that gpt-6-luna behaves the same on it. If you select Record go, it's posted as a comment on this work item with this evidence.",
    );
    expect(goConfirm({ ...base, outcome: "error" })?.body).toBe(
      "The latest check didn't produce a result, so there's no evidence that gpt-6-luna behaves the same. If you select Record go, it's posted as a comment on this work item with this evidence.",
    );
  });

  it("shows a recorded decision with its author, and says when a newer run exists", async () => {
    const world = await storedWorld();
    const row = world.migrations.get(MIGRATION)!;
    const latest = world.values.get(keys.run(FIRST_RUN)) as RunRecord;
    const runs = [...world.checkruns.values()];
    const record: DecisionRecord = {
      decision: "pin",
      at: world.now,
      runKey: FIRST_RUN,
      fromModel: NANO,
      toModel: "gpt-6-luna",
      commentId: "5001",
    };
    const view = decisionView(
      row,
      latest,
      record,
      runs,
      "712020:sam",
      false,
      "2026-11-09",
    )!;
    expect(view.recorded).toEqual({
      decision: "pin",
      label: "Pin",
      summary: `Stay on ${NANO} for now.`,
      at: world.now,
      runAt: runs[0]!.createdAt,
      by: "712020:sam",
      stale: false,
      commentGone: false,
      // REPO is a Bitbucket repository, so a pin on its latest check says how the merge check reads it.
      gate: GATE_NOTE,
    });
    const newer = { ...row, latestRunKey: SECOND_RUN };
    expect(
      decisionView(newer, null, record, runs, "gone", false, "2026-11-09")
        ?.recorded,
    ).toMatchObject({
      stale: true,
      by: null,
      commentGone: true,
    });
  });

  it("says under a decision on a Bitbucket repository's latest check how the merge check reads it, and nowhere else", async () => {
    const world = await storedWorld();
    const row = world.migrations.get(MIGRATION)!;
    const latest = world.values.get(keys.run(FIRST_RUN)) as RunRecord;
    const runs = [...world.checkruns.values()];
    const go: DecisionRecord = {
      decision: "go",
      at: world.now,
      runKey: FIRST_RUN,
      fromModel: NANO,
      toModel: "gpt-6-luna",
      commentId: "5001",
    };
    const view = (r: typeof row, record: DecisionRecord) =>
      decisionView(r, latest, record, runs, "712020:sam", false, "2026-11-09")
        ?.recorded?.gate;
    const bitbucket = { ...row, repoKey: "bitbucket:acme/bot" };
    expect(view(bitbucket, go)).toBe(GATE_NOTE);
    expect(view({ ...bitbucket, latestRunKey: SECOND_RUN }, go)).toBeNull();
    expect(view(bitbucket, { ...go, decision: "no-go" })).toBe(GATE_NOTE);
    expect(view({ ...row, repoKey: "github:acme/bot" }, go)).toBeNull();
    // On a clean or failed check the pipeline's decision step reads nothing (relay cli.py), so nothing is promised.
    expect(view({ ...bitbucket, state: "unmeasurable" }, go)).toBe(GATE_NOTE);
    expect(view({ ...bitbucket, state: "clean" }, go)).toBeNull();
    expect(view({ ...bitbucket, state: "error" }, go)).toBeNull();
  });

  it("says the recorded decision couldn't be read rather than showing none", async () => {
    const world = await storedWorld();
    const row = world.migrations.get(MIGRATION)!;
    const latest = world.values.get(keys.run(FIRST_RUN)) as RunRecord;
    expect(
      decisionView(row, latest, null, [], null, true, "2026-11-09"),
    ).toMatchObject({
      recorded: null,
      unavailable: true,
    });
  });
});

describe("decision: recording one", () => {
  it("posts a pin as the user's comment with the evidence, then stores it without the reason or the author", async () => {
    const world = await storedWorld();
    const p = ports(world);
    const result = await recordDecision(p, issueKeyOf(world), {
      decision: "pin",
      reason: "  Both successors regress.\r\nRevisit when gpt-7 ships.  ",
      runKey: FIRST_RUN,
    });
    expect(result).toEqual({ ok: true, decision: "pin", already: false });
    expect(p.posted).toHaveLength(1);
    const comment = p.posted[0]!;
    expect(comment.issueKey).toBe(issueKeyOf(world));
    expect(comment.property).toEqual({ runKey: FIRST_RUN, decision: "pin" });
    validAdf(comment.body);
    const words = textOf(comment.body);
    expect(words).toContain(
      `Decision: Pin. Stay on ${NANO} for now. It retires on 1 Apr 2027, according to the OpenAI deprecations page.`,
    );
    expect(words).toContain(
      "Reason: Both successors regress.Revisit when gpt-7 ships.",
    );
    expect(JSON.stringify(comment.body)).toContain('{"type":"hardBreak"}');
    expect(words).toContain("2 of 4 scenarios regressed moving to gpt-6-luna");
    expect(words).toContain("Pull request #14");
    expect(words).toContain("Recorded with Modelpin for Jira.");
    expect(p.saved).toEqual([
      {
        decision: "pin",
        at: world.now,
        runKey: FIRST_RUN,
        fromModel: NANO,
        toModel: "gpt-6-luna",
        commentId: "5001",
        reasonHash: expect.stringMatching(/^[0-9a-f]{32}$/),
      },
    ]);
    expect(JSON.stringify(p.saved)).not.toContain("Both successors");
  });

  it("posts the same decision on the same run once", async () => {
    const world = await storedWorld();
    const p = ports(world);
    const input = { decision: "no-go", runKey: FIRST_RUN };
    expect(await recordDecision(p, issueKeyOf(world), input)).toMatchObject({
      ok: true,
      already: false,
    });
    expect(await recordDecision(p, issueKeyOf(world), input)).toEqual({
      ok: true,
      decision: "no-go",
      already: true,
    });
    expect(p.posted).toHaveLength(1);
    // A different decision on the same run is a new comment.
    expect(
      await recordDecision(p, issueKeyOf(world), {
        decision: "pin",
        runKey: FIRST_RUN,
      }),
    ).toMatchObject({ ok: true, already: false });
    expect(p.posted).toHaveLength(2);
  });

  // Review of 27 Nov 2026: the Rovo agent passed a pin straight through, so a retired model could be pinned
  // from chat although the form never offers it.
  it("refuses a pin from the retirement day on, from any surface, and posts nothing", async () => {
    const world = await storedWorld();
    const p = ports(world);
    world.now = Date.parse("2027-04-01T09:00:00Z");
    expect(
      await recordDecision(p, issueKeyOf(world), {
        decision: "pin",
        runKey: FIRST_RUN,
      }),
    ).toEqual({ ok: false, error: "no-pin" });
    expect(p.posted).toHaveLength(0);
    // A no-go the same day is still recorded.
    expect(
      await recordDecision(p, issueKeyOf(world), {
        decision: "no-go",
        runKey: FIRST_RUN,
      }),
    ).toMatchObject({ ok: true, decision: "no-go" });
  });

  it("records a go after a regression only once the warning was acknowledged", async () => {
    const world = await storedWorld();
    const p = ports(world);
    expect(
      await recordDecision(p, issueKeyOf(world), {
        decision: "go",
        runKey: FIRST_RUN,
      }),
    ).toEqual({ ok: false, error: "needs-confirmation" });
    expect(p.calls).not.toContain("comment");
    expect(
      await recordDecision(p, issueKeyOf(world), {
        decision: "go",
        runKey: FIRST_RUN,
        acknowledged: true,
      }),
    ).toMatchObject({ ok: true, decision: "go" });
    expect(textOf(p.posted[0]!.body)).toContain(
      "Decision: Go. Switch to gpt-6-luna.",
    );
  });

  it("records a go on a clean check without a warning, and names the other candidates", async () => {
    const world = await storedWorld(demoCheck(), cleanCheck());
    const p = ports(world);
    expect(
      await recordDecision(p, issueKeyOf(world), {
        decision: "go",
        runKey: SECOND_RUN,
      }),
    ).toMatchObject({ ok: true });
    expect(textOf(p.posted[0]!.body)).toContain(
      "Also tested: gpt-6-luna (2 regressions).",
    );
  });

  it("refuses a decision on a run that is no longer the latest", async () => {
    const world = await storedWorld(demoCheck(), cleanCheck());
    const p = ports(world);
    expect(
      await recordDecision(p, issueKeyOf(world), {
        decision: "pin",
        runKey: FIRST_RUN,
      }),
    ).toEqual({ ok: false, error: "stale" });
    expect(p.calls).not.toContain("comment");
  });

  it("refuses a decision when the latest record names another repository", async () => {
    const world = await storedWorld();
    const record = world.values.get(keys.run(FIRST_RUN)) as RunRecord;
    world.values.set(keys.run(FIRST_RUN), {
      ...record,
      source: { ...record.source, repo_key: "bitbucket:someone/else" },
    });
    const p = ports(world);
    expect(
      await recordDecision(p, issueKeyOf(world), {
        decision: "pin",
        runKey: FIRST_RUN,
      }),
    ).toEqual({ ok: false, error: "no-check" });
    expect(p.calls).not.toContain("comment");
  });

  it("checks the input before reading anything", async () => {
    const world = await storedWorld();
    const p = ports(world);
    for (const input of [
      { decision: "maybe", runKey: FIRST_RUN },
      { decision: "pin", runKey: "not-a-run" },
      { decision: "pin" },
      null,
    ])
      expect(await recordDecision(p, issueKeyOf(world), input)).toEqual({
        ok: false,
        error: "invalid",
      });
    expect(
      await recordDecision(p, issueKeyOf(world), {
        decision: "pin",
        runKey: FIRST_RUN,
        reason: "x".repeat(501),
      }),
    ).toEqual({ ok: false, error: "too-long" });
    expect(p.calls).toEqual([]);
  });

  it("reads nothing stored for someone who can't browse the work item", async () => {
    const world = await storedWorld();
    const p = ports(world, { browsable: false });
    expect(
      await recordDecision(p, issueKeyOf(world), {
        decision: "pin",
        runKey: FIRST_RUN,
      }),
    ).toEqual({ ok: false, error: "no-access" });
    expect(p.calls).toEqual(["canBrowse"]);
  });

  it("says so when Jira won't let the user comment, and stores nothing", async () => {
    const world = await storedWorld();
    const p = ports(world, { comment: "forbidden" });
    expect(
      await recordDecision(p, issueKeyOf(world), {
        decision: "pin",
        runKey: FIRST_RUN,
      }),
    ).toEqual({ ok: false, error: "cannot-comment" });
    const q = ports(world, { comment: "failed" });
    expect(
      await recordDecision(q, issueKeyOf(world), {
        decision: "pin",
        runKey: FIRST_RUN,
      }),
    ).toEqual({ ok: false, error: "comment-failed" });
    expect(world.values.get(keys.decision(MIGRATION))).toBeUndefined();
  });

  it("retries the save after the comment is posted, and says so if it still fails", async () => {
    const world = await storedWorld();
    const flaky = ports(world, { saveFailures: 2 });
    expect(
      await recordDecision(flaky, issueKeyOf(world), {
        decision: "pin",
        runKey: FIRST_RUN,
      }),
    ).toMatchObject({ ok: true });
    const broken = ports(world, { saveFailures: 3 });
    expect(
      await recordDecision(broken, issueKeyOf(world), {
        decision: "no-go",
        runKey: FIRST_RUN,
      }),
    ).toEqual({ ok: false, error: "not-saved" });
    expect(broken.posted).toHaveLength(1);
  });

  it("has nothing to decide on before a check", async () => {
    const world = new FakeWorld();
    await applyEvent(world.ports(), demoWatch());
    const p = ports(world);
    expect(
      await recordDecision(p, issueKeyOf(world), {
        decision: "pin",
        runKey: FIRST_RUN,
      }),
    ).toEqual({ ok: false, error: "no-check" });
  });
});

describe("decision: posted once, and only when allowed (code review, 10 Nov 2026)", () => {
  const pin = { decision: "pin", runKey: FIRST_RUN };

  it("checks the Add comments permission before posting", async () => {
    const world = await storedWorld();
    const p = ports(world, { canComment: false });
    expect(await recordDecision(p, issueKeyOf(world), pin)).toEqual({
      ok: false,
      error: "cannot-comment",
    });
    expect(p.calls).not.toContain("comment");
    expect(p.claims).toEqual([]);
  });

  it("names Jira's comment limit rather than asking for a retry", async () => {
    const world = await storedWorld();
    const p = ports(world, { comment: "limit" });
    expect(await recordDecision(p, issueKeyOf(world), pin)).toEqual({
      ok: false,
      error: "comment-limit",
    });
    expect(p.claims).toEqual(["claim", "release"]);
  });

  it("posts nothing while another decision on the migration is being posted", async () => {
    const world = await storedWorld();
    const p = ports(world, { claimed: true });
    expect(await recordDecision(p, issueKeyOf(world), pin)).toEqual({
      ok: false,
      error: "in-progress",
    });
    expect(p.posted).toHaveLength(0);
  });

  it("releases the claim after posting, so the next decision can be recorded", async () => {
    const world = await storedWorld();
    const p = ports(world);
    await recordDecision(p, issueKeyOf(world), pin);
    await recordDecision(p, issueKeyOf(world), {
      decision: "no-go",
      runKey: FIRST_RUN,
    });
    expect(p.posted).toHaveLength(2);
    expect(p.claims).toEqual(["claim", "release", "claim", "release"]);
  });

  it("posts the same decision again with a new reason", async () => {
    const world = await storedWorld();
    const p = ports(world);
    await recordDecision(p, issueKeyOf(world), {
      ...pin,
      reason: "First look.",
    });
    expect(
      await recordDecision(p, issueKeyOf(world), {
        ...pin,
        reason: "First look.",
      }),
    ).toMatchObject({ ok: true, already: true });
    expect(
      await recordDecision(p, issueKeyOf(world), {
        ...pin,
        reason: "Agreed with the team.",
      }),
    ).toMatchObject({ ok: true, already: false });
    expect(p.posted).toHaveLength(2);
  });

  it("posts the same decision again when its comment was deleted", async () => {
    const world = await storedWorld();
    const p = ports(world);
    await recordDecision(p, issueKeyOf(world), pin);
    p.deleted.add("5001");
    expect(await recordDecision(p, issueKeyOf(world), pin)).toMatchObject({
      ok: true,
      already: false,
    });
    expect(p.posted).toHaveLength(2);
  });

  it("needs the warning acknowledged before a go on a check that couldn't measure", async () => {
    const event = demoCheck({}, SECOND_RUN);
    event.check = {
      ...event.check,
      outcome: "unmeasurable",
      results: [],
      counts: {
        ...event.check.counts,
        regression: 0,
        changed_minor: 0,
        unchanged: 0,
        insufficient_evidence: 0,
      },
    };
    const world = await storedWorld(event);
    const p = ports(world);
    expect(
      await recordDecision(p, issueKeyOf(world), {
        decision: "go",
        runKey: SECOND_RUN,
      }),
    ).toEqual({ ok: false, error: "needs-confirmation" });
  });

  it("decides against the migration row read by its key, not a lagging index", async () => {
    const world = await storedWorld(demoCheck(), cleanCheck());
    const fresh = world.migrations.get(MIGRATION)!;
    const lagging = {
      ...fresh,
      latestRunKey: FIRST_RUN,
      state: "regression" as const,
    };
    const p = ports(world);
    p.migrationForIssue = async () => ({ id: MIGRATION, row: lagging });
    expect(
      await recordDecision(p, issueKeyOf(world), {
        decision: "pin",
        runKey: FIRST_RUN,
      }),
    ).toEqual({ ok: false, error: "stale" });
    expect(
      await recordDecision(p, issueKeyOf(world), {
        decision: "pin",
        runKey: SECOND_RUN,
      }),
    ).toMatchObject({ ok: true });
  });
});

describe("decision: pieces", () => {
  it("cleans a reason: line breaks kept, other control characters and long gaps dropped", () => {
    expect(cleanReason(" a\r\nb\u0007\n\n\n\nc\t ")).toBe("a\nb\n\nc");
    expect(cleanReason(42)).toBe("");
  });

  it("names the other candidates, newest run each", () => {
    const run = (
      toModel: string,
      createdAt: number,
      outcome: string,
      regressions = 0,
    ) => ({ toModel, createdAt, outcome, regressions }) as CheckrunRow;
    expect(
      alsoTested(
        [
          run("gpt-6-sol", 1, "regression", 3),
          run("gpt-6-luna", 2, "unmeasurable"),
          run("gpt-6-luna", 3, "regression", 2),
          run("gpt-5.5", 4, "regression", 3),
        ],
        "gpt-5.5",
      ),
    ).toEqual(["gpt-6-luna (2 regressions)", "gpt-6-sol (3 regressions)"]);
  });

  it("reads back only a well-formed record", () => {
    expect(asDecisionRecord({ decision: "pin" })).toBeNull();
    expect(asDecisionRecord(null)).toBeNull();
    expect(
      asDecisionRecord({
        decision: "later",
        at: 1,
        runKey: FIRST_RUN,
        fromModel: "a",
        toModel: "b",
        commentId: "1",
      }),
    ).toBeNull();
  });

  it("decision comment for a pin, on sample data", async () => {
    const event = demoCheck();
    const doc = decisionComment({
      decision: "pin",
      reason: "",
      check: event.check,
      source: event.source,
      retiredAt: "2027-04-01",
      sourceUrl: "https://developers.openai.com/api/docs/deprecations",
      today: "2026-11-09",
      alsoTested: ["gpt-6-sol (3 regressions)"],
      sample: true,
    });
    validAdf(doc);
    expect(doc).toMatchSnapshot();
  });
});

describe("decision: in the panel", () => {
  it("shows the recorded decision and who posted it, read from the comment", async () => {
    const world = await storedWorld();
    const p = ports(world);
    await recordDecision(p, issueKeyOf(world), {
      decision: "pin",
      runKey: FIRST_RUN,
    });
    const result = await loadPanel(
      {
        ...p,
        releases: async () => null,
        fixVersions: async () => null,
        storedKeys: async () => null,
        owner: async () => null,
        summary: async () => null,
        commentAuthor: async (_key, id) =>
          id === "5001" ? "712020:sam" : null,
      },
      issueKeyOf(world),
    );
    const view = (result as { view: PanelView }).view;
    expect(view.decision?.recorded).toMatchObject({
      decision: "pin",
      by: "712020:sam",
      stale: false,
    });
    expect(view.decision?.form?.runKey).toBe(FIRST_RUN);
  });

  it("still shows the evidence when the decision can't be read", async () => {
    const world = await storedWorld();
    const p = ports(world);
    const result = await loadPanel(
      {
        ...p,
        releases: async () => null,
        fixVersions: async () => null,
        storedKeys: async () => null,
        owner: async () => null,
        summary: async () => null,
        commentAuthor: async () => null,
        decisionRecord: async () => {
          throw new Error("KVS down");
        },
      },
      issueKeyOf(world),
    );
    const view = (result as { view: PanelView }).view;
    expect(view.check?.message?.title).toBe("What regressed");
    expect(view.decision).toMatchObject({ recorded: null, unavailable: true });
  });
});

describe("a live check's prompt, named wherever its result shows", () => {
  // A judge runs the default prompt (2 regressions), then the rules as steps in order (no regression), on the same
  // work item. Every place that shows one of the two results says which prompt it was (Gate 3 review, 15 Nov).
  function liveWatchEvent(): WatchEvent {
    const event = golden<WatchEvent>("watch");
    event.event_id = "11111111-1111-4111-8111-111111111111";
    event.source = {
      ...event.source,
      ci: "github",
      repo_key: LIVE_DEMO_REPO,
      branch: "main",
    };
    event.watch.models = [
      {
        ...event.watch.models[0]!,
        id: LIVE_DEMO_MODEL,
        known: true,
        affected: true,
        retired_at: "2026-11-30",
      },
    ];
    return event;
  }

  function liveCheckEvent(
    eventId: string,
    runKey: string,
    branch: string,
    result: "regression" | "clean",
    sentAt: string,
    toModel = "claude-sonnet-5-5",
  ): CheckEvent {
    const event = golden<CheckEvent>(result);
    event.event_id = eventId;
    event.sent_at = sentAt;
    event.source = {
      ...event.source,
      ci: "github",
      repo_key: LIVE_DEMO_REPO,
      branch,
      jira_keys: [],
      history_keys: [],
    };
    event.check = {
      ...event.check,
      run_key: runKey,
      from_model: LIVE_DEMO_MODEL,
      to_model: toModel,
    };
    return event;
  }

  async function bothPrompts(): Promise<FakeWorld> {
    const world = new FakeWorld();
    await applyEvent(world.ports(), liveWatchEvent());
    world.now += 60_000;
    await applyEvent(
      world.ports(),
      liveCheckEvent(
        "22222222-2222-4222-8222-222222222222",
        FIRST_RUN,
        "main",
        "regression",
        "2026-11-15T09:49:00Z",
      ),
    );
    world.now += 60_000;
    await applyEvent(
      world.ports(),
      liveCheckEvent(
        "33333333-3333-4333-8333-333333333333",
        SECOND_RUN,
        "explicit-rules",
        "clean",
        "2026-11-15T09:51:00Z",
      ),
    );
    return world;
  }

  const liveIssue = (world: FakeWorld): string =>
    world.migrations.get(liveMigrationId())!.issueKey!;

  async function panelOf(world: FakeWorld): Promise<PanelView> {
    const result = await loadPanel(
      {
        ...ports(world),
        releases: async () => null,
        fixVersions: async () => null,
        storedKeys: async () => null,
        owner: async () => null,
        summary: async () => null,
        commentAuthor: async () => null,
      },
      liveIssue(world),
    );
    return (result as { view: PanelView }).view;
  }

  it("says the prompt in each check's comment", async () => {
    const world = await bothPrompts();
    const comments = world.issues.get(liveIssue(world))!.comments;
    expect(comments).toHaveLength(2);
    expect(textOf(comments[0]!.body)).toContain(
      `${LIVE_DEMO_MODEL} → claude-sonnet-5-5, on the prompt as first written: `,
    );
    expect(textOf(comments[1]!.body)).toContain(
      `${LIVE_DEMO_MODEL} → claude-sonnet-5-5, on the prompt with the rules as steps in order: `,
    );
  });

  it("says the prompt in the box, in Run history and in Candidates tested, keeping one row per prompt", async () => {
    const view = await panelOf(await bothPrompts());
    expect(view.check?.prompt).toBe("Prompt with the rules as steps in order");
    expect(view.decision?.form?.prompt).toBe(
      "the prompt with the rules as steps in order",
    );
    expect(view.runs.map((r) => [r.toModel, r.prompt])).toEqual([
      ["claude-sonnet-5-5", "Prompt with the rules as steps in order"],
      ["claude-sonnet-5-5", "Prompt as first written"],
    ]);
    expect(
      view.candidates.map((c) => [c.toModel, c.prompt, c.status.text]),
    ).toEqual([
      [
        "claude-sonnet-5-5",
        "Prompt with the rules as steps in order",
        "No regression",
      ],
      ["claude-sonnet-5-5", "Prompt as first written", "2 regressions"],
    ]);
  });

  it("says the prompt in the modal's notice for a check opened from history", () => {
    expect(
      runNotice(
        {
          latest: true,
          stoppedTracking: false,
          pullRequest: null,
          build: { text: "GitHub run 43701101659", href: null },
          local: false,
        },
        "15 Nov 2026",
        "Prompt with the rules as steps in order",
      ).body,
    ).toBe(
      "This is the latest check: 15 Nov 2026 from GitHub run 43701101659, on the prompt with the rules as steps in order.",
    );
  });

  it("records a go for the replacement on that prompt, and names the other prompt's check as also tested", async () => {
    const world = await bothPrompts();
    const p = ports(world);
    expect(
      await recordDecision(p, liveIssue(world), {
        decision: "go",
        runKey: SECOND_RUN,
      }),
    ).toMatchObject({ ok: true, decision: "go" });
    const words = textOf(p.posted[0]!.body);
    expect(words).toContain(
      "Decision: Go. Switch to claude-sonnet-5-5 on the prompt with the rules as steps in order.",
    );
    expect(words).toContain(
      `Evidence: ${LIVE_DEMO_MODEL} → claude-sonnet-5-5, on the prompt with the rules as steps in order. `,
    );
    expect(words).toContain(
      "Also tested: claude-sonnet-5-5 on the prompt as first written (2 regressions).",
    );
  });

  // Code review, 15 Nov 2026: the panel and a decision read prompts for the 10 newest checks only, so an older check
  // of the same replacement used to come back as a row with no prompt at all.
  async function twelveChecks(): Promise<FakeWorld> {
    const world = new FakeWorld();
    await applyEvent(world.ports(), liveWatchEvent());
    for (let i = 0; i < 12; i++) {
      world.now += 60_000;
      const older = i < 2;
      await applyEvent(
        world.ports(),
        liveCheckEvent(
          `44444444-4444-4444-8444-${String(i).padStart(12, "0")}`,
          String(i).padStart(2, "0") + "d".repeat(62),
          older ? "explicit-rules" : "main",
          older ? "clean" : "regression",
          `2026-11-15T${String(10 + i).padStart(2, "0")}:00:00Z`,
        ),
      );
    }
    return world;
  }

  it("never shows an older check beyond the 10 newest as a candidate without its prompt", async () => {
    const view = await panelOf(await twelveChecks());
    expect(view.runs).toHaveLength(10);
    expect(view.candidates.filter((c) => !c.prompt)).toEqual([]);
  });

  it("never lists an older check beyond the 10 newest under Also tested without its prompt", async () => {
    const world = await twelveChecks();
    const p = ports(world);
    const latest = world.migrations.get(liveMigrationId())!.latestRunKey!;
    expect(
      await recordDecision(p, liveIssue(world), {
        decision: "go",
        runKey: latest,
        // The latest check regressed, so a go is confirmed first, as the dialog's warning asks.
        acknowledged: true,
      }),
    ).toMatchObject({ ok: true });
    expect(textOf(p.posted[0]!.body)).not.toContain("Also tested");
  });

  it("still records a decision when another check's evidence can't be read", async () => {
    const world = await bothPrompts();
    const p = ports(world);
    const failing = {
      ...p,
      runRecord: async (runKey: string) => {
        if (runKey === FIRST_RUN) throw new Error("KVS down");
        return p.runRecord(runKey);
      },
    };
    expect(
      await recordDecision(failing, liveIssue(world), {
        decision: "go",
        runKey: SECOND_RUN,
      }),
    ).toMatchObject({ ok: true, decision: "go" });
  });

  it("names the prompt in the recorded decision the box and panel show", async () => {
    const world = await bothPrompts();
    await recordDecision(ports(world), liveIssue(world), {
      decision: "go",
      runKey: SECOND_RUN,
    });
    const view = await panelOf(world);
    expect(view.decision?.recorded?.summary).toBe(
      "Switch to claude-sonnet-5-5 on the prompt with the rules as steps in order.",
    );
  });

  it("names no prompt for a team's own check, even on a branch called main", async () => {
    const world = await storedWorld();
    const view = (
      (await loadPanel(
        {
          ...ports(world),
          releases: async () => null,
          fixVersions: async () => null,
          storedKeys: async () => null,
          owner: async () => null,
          summary: async () => null,
          commentAuthor: async () => null,
        },
        issueKeyOf(world),
      )) as { view: PanelView }
    ).view;
    expect(view.check?.prompt).toBeUndefined();
    expect(view.decision?.form?.prompt).toBeUndefined();
    expect(view.runs.every((r) => r.prompt === undefined)).toBe(true);
    const comment = world.issues.get(issueKeyOf(world))!.comments[0]!;
    expect(textOf(comment.body)).not.toContain("on the prompt");
  });
});

// C3, U1: before the date the form offers go, no-go and pin; from the retirement day on only go and no-go, and the
// panel's line said "record go, no-go or pin" all the same.
describe("decision: the line before any decision", () => {
  it("names go, no-go and pin while the form offers a pin", () => {
    const options = decisionOptions(
      NANO,
      "gpt-6-luna",
      "2027-04-01",
      "2026-11-26",
    );
    expect(options.map((o) => o.value)).toEqual(["go", "no-go", "pin"]);
    expect(decisionPrompt(options)).toBe(
      "No decision recorded yet. Read the evidence below, then record Go, No-go or Pin.",
    );
  });

  it("names only go and no-go from the retirement day on, when there's no pin", () => {
    for (const today of ["2026-11-30", "2027-01-05"]) {
      const options = decisionOptions(
        "claude-sonnet-4-5-20250929",
        "claude-sonnet-5-5",
        "2026-11-30",
        today,
      );
      expect(options.map((o) => o.value)).toEqual(["go", "no-go"]);
      expect(decisionPrompt(options)).toBe(
        "No decision recorded yet. Read the evidence below, then record Go or No-go.",
      );
    }
    // A model with no date keeps its pin.
    expect(
      decisionPrompt(decisionOptions(NANO, "gpt-6-luna", null, "2027-01-05")),
    ).toContain("Go, No-go or Pin");
  });
});
