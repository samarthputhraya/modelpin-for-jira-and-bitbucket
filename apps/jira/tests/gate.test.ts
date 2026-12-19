import { readFileSync } from "fs";
import { resolve } from "path";
import { describe, expect, it } from "vitest";
import {
  signatureHeaderValue,
  type DecisionQuery,
} from "@modelpin/contract";
import type { DecisionRecord } from "../src/domain/decision";
import { gateAnswer } from "../src/domain/gate";
import {
  makeIngest,
  type IngestPorts,
  type WebTriggerRequest,
} from "../src/domain/ingest";
import type { CheckrunRow, MigrationRow } from "../src/domain/migration";

const SECRET = "0123456789abcdef".repeat(4);
const NOW_MS = 1_794_211_200_000;
const RUN = "a".repeat(64);
const COMMIT = "7fd1a60e3b2c4d5e6f708192a3b4c5d6e7f80912";

const fixtures = JSON.parse(
  readFileSync(
    resolve(
      __dirname,
      "..",
      "..",
      "..",
      "packages",
      "contract",
      "fixtures",
      "decision-queries.json",
    ),
    "utf8",
  ),
) as { valid: DecisionQuery[] };

const query = (over: Partial<DecisionQuery> = {}): DecisionQuery => ({
  ...fixtures.valid[0],
  sent_at: new Date(NOW_MS).toISOString().replace(/\.\d{3}Z$/, "Z"),
  commit: COMMIT,
  run_key: RUN,
  ...over,
});

const record = (over: Partial<DecisionRecord> = {}): DecisionRecord => ({
  decision: "go",
  at: NOW_MS - 60_000,
  runKey: RUN,
  fromModel: "claude-sonnet-4-5-20250929",
  toModel: "claude-sonnet-5-5",
  commentId: "10001",
  ...over,
});

const migration = (latestRunKey = RUN) =>
  ({ latestRunKey }) as unknown as MigrationRow;
const run = (over: Partial<CheckrunRow> = {}) =>
  ({ runKey: RUN, commit: COMMIT, ...over }) as CheckrunRow;

describe("gateAnswer: a go opens the gate only on the check it was recorded on", () => {
  it("go on the latest check, on this commit, to this model", () => {
    expect(gateAnswer(query(), record(), migration(), run())).toBe("go");
  });

  it("no-go and pin both keep it shut, and say a person decided", () => {
    expect(
      gateAnswer(query(), record({ decision: "no-go" }), migration(), run()),
    ).toBe("no-go");
    expect(
      gateAnswer(query(), record({ decision: "pin" }), migration(), run()),
    ).toBe("no-go");
  });

  it("none when no decision, no migration or no run is stored", () => {
    expect(gateAnswer(query(), null, migration(), run())).toBe("none");
    expect(gateAnswer(query(), record(), null, run())).toBe("none");
    expect(gateAnswer(query(), record(), migration(), null)).toBe("none");
  });

  it("none when the report is from another run than the one decided on, even on the same commit", () => {
    expect(
      gateAnswer(query({ run_key: "c".repeat(64) }), record(), migration(), run()),
    ).toBe("none");
  });

  it("none when a newer check arrived after the go", () => {
    expect(
      gateAnswer(query(), record(), migration("b".repeat(64)), run()),
    ).toBe("none");
  });

  it("none for another commit, even with the same models", () => {
    expect(
      gateAnswer(
        query({ commit: "1".repeat(40) }),
        record(),
        migration(),
        run(),
      ),
    ).toBe("none");
    expect(
      gateAnswer(query(), record(), migration(), run({ commit: undefined })),
    ).toBe("none");
  });

  it("none for a go on a switch to another model", () => {
    expect(
      gateAnswer(query({ to_model: "gpt-6" }), record(), migration(), run()),
    ).toBe("none");
  });
});

function signed(body: string, secret = SECRET): WebTriggerRequest {
  return {
    body,
    headers: {
      "x-modelpin-signature": [
        signatureHeaderValue(secret, String(NOW_MS / 1000), body),
      ],
    },
  };
}

function ports(over: Partial<IngestPorts> = {}) {
  const state = {
    logs: [] as Record<string, unknown>[],
    nonces: 0,
    stored: 0,
    healthWrites: 0,
    asked: [] as DecisionQuery[],
  };
  const p: IngestPorts = {
    secret: async () => SECRET,
    anyMapping: async () => false,
    isMapped: async () => false,
    claimNonce: async () => {
      state.nonces += 1;
      return "claimed";
    },
    releaseNonce: async () => undefined,
    storeEvent: async () => {
      state.stored += 1;
    },
    enqueue: async () => undefined,
    readHealth: async () => undefined,
    writeHealth: async () => {
      state.healthWrites += 1;
    },
    decisionFor: async (q) => {
      state.asked.push(q);
      return "go";
    },
    log: (entry) => state.logs.push(entry),
    nowMs: () => NOW_MS,
    ...over,
  };
  return { p, state };
}

describe("ingest: the decision query", () => {
  it("answers decision-go and writes nothing: no nonce, no event, no Health", async () => {
    const { p, state } = ports();
    const body = JSON.stringify(query());
    expect(await makeIngest(p)(signed(body))).toEqual({
      outputKey: "decision-go",
    });
    expect(state.asked).toEqual([query()]);
    expect([state.nonces, state.stored, state.healthWrites]).toEqual([0, 0, 0]);
    expect(state.logs).toEqual([
      {
        op: "ingest",
        output: "decision-go",
        eventId: query().event_id,
        kind: "decision-query",
        bytes: Buffer.byteLength(body),
      },
    ]);
  });

  it("gives a retry of the same body the same answer", async () => {
    const { p } = ports({ decisionFor: async () => "no-go" });
    const ingest = makeIngest(p);
    const request = signed(JSON.stringify(query()));
    expect(await ingest(request)).toEqual({ outputKey: "decision-no-go" });
    expect(await ingest(request)).toEqual({ outputKey: "decision-no-go" });
  });

  it("answers decision-none when nothing is recorded", async () => {
    const { p } = ports({ decisionFor: async () => "none" });
    expect(await makeIngest(p)(signed(JSON.stringify(query())))).toEqual({
      outputKey: "decision-none",
    });
  });

  it("refuses a query signed with another secret, before reading anything", async () => {
    const { p, state } = ports();
    expect(
      await makeIngest(p)(signed(JSON.stringify(query()), "f".repeat(64))),
    ).toEqual({ outputKey: "unauthorized" });
    expect(state.asked).toEqual([]);
  });

  it("refuses a query with an extra field, or dated in the future", async () => {
    const { p, state } = ports();
    const extra = { ...query(), check: {} };
    expect(await makeIngest(p)(signed(JSON.stringify(extra)))).toEqual({
      outputKey: "bad-request",
    });
    const future = query({ sent_at: "9999-12-31T23:59:59Z" });
    expect(await makeIngest(p)(signed(JSON.stringify(future)))).toEqual({
      outputKey: "bad-request",
    });
    expect(state.asked).toEqual([]);
  });

  it("refuses an unmapped repository once one is mapped", async () => {
    const { p, state } = ports({
      anyMapping: async () => true,
      isMapped: async () => false,
    });
    expect(await makeIngest(p)(signed(JSON.stringify(query())))).toEqual({
      outputKey: "unmapped",
    });
    expect(state.asked).toEqual([]);
  });

  it("refuses a query about the live demo's repository", async () => {
    const { p, state } = ports();
    const demo = query({ repo_key: "github:samarthputhraya/support-bot" });
    expect(await makeIngest(p)(signed(JSON.stringify(demo)))).toEqual({
      outputKey: "unauthorized",
    });
    expect(state.asked).toEqual([]);
  });

  it("answers error when the read fails, so the relay says so", async () => {
    const { p } = ports({
      decisionFor: async () => {
        throw new Error("storage");
      },
    });
    expect(await makeIngest(p)(signed(JSON.stringify(query())))).toEqual({
      outputKey: "error",
    });
  });
});
