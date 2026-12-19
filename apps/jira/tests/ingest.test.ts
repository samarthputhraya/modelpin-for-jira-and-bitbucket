import { readFileSync } from "fs";
import { resolve } from "path";
import { describe, expect, it } from "vitest";
import { signatureHeaderValue, type ModelpinEvent } from "@modelpin/contract";
import type { Health } from "../src/domain/health";
import { asHealth } from "../src/domain/health";
import {
  makeIngest,
  type IngestPorts,
  type WebTriggerRequest,
} from "../src/domain/ingest";

const SECRET = "0123456789abcdef".repeat(4);
const NOW_MS = 1_794_211_200_000;
const NOW_S = String(NOW_MS / 1000);
const GOLDEN = resolve(
  __dirname,
  "..",
  "..",
  "..",
  "relay",
  "tests",
  "fixtures",
  "events",
);

function golden(name: string): ModelpinEvent {
  return JSON.parse(
    readFileSync(resolve(GOLDEN, name, "event.json"), "utf8"),
  ) as ModelpinEvent;
}

function signed(
  body: string,
  opts: { t?: string; secret?: string; headerName?: string } = {},
): WebTriggerRequest {
  const header = signatureHeaderValue(
    opts.secret ?? SECRET,
    opts.t ?? NOW_S,
    body,
  );
  return {
    body,
    headers: {
      [opts.headerName ?? "x-modelpin-signature"]: [header],
      "content-type": ["application/json"],
    },
  };
}

interface Fake extends IngestPorts {
  logs: Record<string, unknown>[];
  stored: string[];
  queued: string[];
  nonces: Set<string>;
  health: Health | undefined;
  healthWrites: number;
}

interface Setup {
  mapped?: string[];
  mappedCount?: number;
  secretValue?: string | null;
}

function ports(overrides: Partial<IngestPorts> & Setup = {}): Fake {
  const { mapped, mappedCount, secretValue, ...portOverrides } = overrides;
  const fake: Fake = {
    logs: [],
    stored: [],
    queued: [],
    nonces: new Set(),
    health: undefined,
    healthWrites: 0,
    secret: async () => (secretValue === undefined ? SECRET : secretValue),
    anyMapping: async () => (mappedCount ?? 0) > 0,
    isMapped: async (repoKey) => (mapped ?? []).includes(repoKey),
    claimNonce: async (id) => {
      if (fake.nonces.has(id)) return "exists";
      fake.nonces.add(id);
      return "claimed";
    },
    releaseNonce: async (id) => {
      fake.nonces.delete(id);
    },
    storeEvent: async (event) => {
      fake.stored.push(event.event_id);
    },
    enqueue: async (id) => {
      fake.queued.push(id);
    },
    readHealth: async () => fake.health,
    writeHealth: async (health) => {
      fake.health = health;
      fake.healthWrites += 1;
    },
    decisionFor: async () => "none",
    log: (entry) => fake.logs.push(entry),
    nowMs: () => NOW_MS,
  };
  return Object.assign(fake, portOverrides);
}

describe("ingest: sent_at", () => {
  it("rejects an event dated in the future, so it can't freeze later watches", async () => {
    const event = { ...golden("watch"), sent_at: "9999-12-31T23:59:59Z" };
    const p = ports();
    expect(await makeIngest(p)(signed(JSON.stringify(event)))).toEqual({
      outputKey: "bad-request",
    });
    expect(p.stored).toEqual([]);
    expect(p.nonces.size).toBe(0);
  });

  it("allows a sender clock up to 300 s ahead", async () => {
    const ahead = new Date(NOW_MS + 299_000)
      .toISOString()
      .replace(/\.\d{3}Z$/, "Z");
    const event = { ...golden("watch"), sent_at: ahead };
    expect(await makeIngest(ports())(signed(JSON.stringify(event)))).toEqual({
      outputKey: "accepted",
    });
  });
});

describe("ingest: accepted and duplicate", () => {
  it("accepts a signed check event, stores it and queues only its id", async () => {
    const event = golden("regression");
    const p = ports();
    expect(await makeIngest(p)(signed(JSON.stringify(event)))).toEqual({
      outputKey: "accepted",
    });
    expect(p.stored).toEqual([event.event_id]);
    expect(p.queued).toEqual([event.event_id]);
    expect(asHealth(p.health).lastEventKind).toBe("check");
  });

  it("accepts a watch event and a pretty-printed body (the bytes are signed as sent)", async () => {
    const body = JSON.stringify(golden("watch"), null, 2);
    expect(await makeIngest(ports())(signed(body))).toEqual({
      outputKey: "accepted",
    });
  });

  it("finds the header in any letter case", async () => {
    const body = JSON.stringify(golden("clean"));
    expect(
      await makeIngest(ports())(
        signed(body, { headerName: "X-Modelpin-Signature" }),
      ),
    ).toEqual({ outputKey: "accepted" });
  });

  it("answers a replay of the same event id with duplicate and processes nothing again", async () => {
    const body = JSON.stringify(golden("clean"));
    const p = ports();
    const ingest = makeIngest(p);
    await ingest(signed(body));
    const replay = await ingest(
      signed(body, { t: String(NOW_MS / 1000 - 30) }),
    );
    expect(replay).toEqual({ outputKey: "duplicate" });
    expect(p.stored).toHaveLength(1);
    expect(p.queued).toHaveLength(1);
  });
});

describe("ingest: rejected before anything is stored", () => {
  const body = JSON.stringify(golden("regression"));

  it.each([
    [
      "a wrong signature",
      signed(body, { secret: "f".repeat(64) }),
      "unauthorized",
      "bad-signature",
    ],
    [
      "a missing header",
      { body, headers: {} },
      "unauthorized",
      "malformed-signature",
    ],
    [
      "a malformed header",
      { body, headers: { "x-modelpin-signature": ["t=1,v1=abc"] } },
      "unauthorized",
      "malformed-signature",
    ],
    [
      "a timestamp 301 s old",
      signed(body, { t: String(NOW_MS / 1000 - 301) }),
      "unauthorized",
      "stale-signature",
    ],
    ["no body", { headers: {} }, "bad-request", "no-body"],
    [
      "a body over 190,000 bytes",
      signed("x".repeat(190_001)),
      "too-large",
      "too-large",
    ],
    [
      "a signed body that isn't JSON",
      signed("not json"),
      "bad-request",
      "not-json",
    ],
    [
      "a signed body that fails the schema",
      signed(JSON.stringify({ schema: "modelpin.atlassian/v1" })),
      "bad-request",
      "schema",
    ],
    [
      "a sample event (loaded only from inside the app)",
      signed(JSON.stringify({ ...golden("clean"), sample: true })),
      "bad-request",
      "sample",
    ],
  ] as [string, WebTriggerRequest, string, string][])(
    "%s",
    async (_name, request, output, reason) => {
      const p = ports();
      expect(await makeIngest(p)(request)).toEqual({ outputKey: output });
      expect(p.stored).toEqual([]);
      expect(p.queued).toEqual([]);
      expect(p.nonces.size).toBe(0);
      expect(p.logs[0]).toMatchObject({ op: "ingest", output, reason });
    },
  );

  it("answers unauthorized while no secret has been created", async () => {
    const p = ports({ secretValue: null });
    expect(await makeIngest(p)(signed(body))).toEqual({
      outputKey: "unauthorized",
    });
    expect(p.logs[0]).toMatchObject({ reason: "no-secret" });
  });

  it("measures the 190,000-byte cap in UTF-8 bytes, not characters", async () => {
    const p = ports();
    expect(await makeIngest(p)(signed("é".repeat(95_001)))).toEqual({
      outputKey: "too-large",
    });
  });

  it("logs no event id, kind or content before the signature is verified", async () => {
    const p = ports();
    await makeIngest(p)(signed(body, { secret: "f".repeat(64) }));
    expect(Object.keys(p.logs[0] ?? {}).sort()).toEqual([
      "op",
      "output",
      "reason",
    ]);
  });
});

describe("ingest: the unmapped-repository rule", () => {
  const event = golden("regression");
  const body = JSON.stringify(event);

  it("does not apply while nothing is mapped", async () => {
    expect(await makeIngest(ports({ mappedCount: 0 }))(signed(body))).toEqual({
      outputKey: "accepted",
    });
  });

  it("rejects an unmapped repository once one is mapped, and records it for the Map button", async () => {
    const p = ports({ mappedCount: 1, mapped: ["bitbucket:other/repo"] });
    expect(await makeIngest(p)(signed(body))).toEqual({
      outputKey: "unmapped",
    });
    expect(p.stored).toEqual([]);
    expect(asHealth(p.health).unmapped).toEqual([
      { repoKey: event.source.repo_key, at: NOW_MS },
    ]);
  });

  it("accepts a mapped repository", async () => {
    const p = ports({ mappedCount: 1, mapped: [event.source.repo_key] });
    expect(await makeIngest(p)(signed(body))).toEqual({
      outputKey: "accepted",
    });
  });
});

describe("ingest: storage failures", () => {
  const body = JSON.stringify(golden("regression"));

  it("releases the nonce when storing fails, so the relay's retry is not a duplicate", async () => {
    let failures = 1;
    const p = ports({
      storeEvent: async () => {
        if (failures-- > 0) throw new Error("kvs down");
      },
    });
    const ingest = makeIngest(p);
    expect(await ingest(signed(body))).toEqual({ outputKey: "error" });
    expect(p.nonces.size).toBe(0);
    expect(await ingest(signed(body))).toEqual({ outputKey: "accepted" });
  });

  it("releases the nonce when queueing fails", async () => {
    const p = ports({
      enqueue: async () => {
        throw new Error("queue down");
      },
    });
    expect(await makeIngest(p)(signed(body))).toEqual({ outputKey: "error" });
    expect(p.nonces.size).toBe(0);
  });

  it("answers error when the nonce can't be written for another reason", async () => {
    const p = ports({
      claimNonce: async () => {
        throw new Error("rate limited");
      },
    });
    expect(await makeIngest(p)(signed(body))).toEqual({ outputKey: "error" });
    expect(p.stored).toEqual([]);
  });

  it("answers error when the secret or the mapping can't be read", async () => {
    expect(
      await makeIngest(
        ports({ secret: async () => Promise.reject(new Error("x")) }),
      )(signed(body)),
    ).toEqual({
      outputKey: "error",
    });
    expect(
      await makeIngest(
        ports({ anyMapping: async () => Promise.reject(new Error("x")) }),
      )(signed(body)),
    ).toEqual({
      outputKey: "error",
    });
  });

  it("still accepts when the health record can't be written", async () => {
    const p = ports({
      writeHealth: async () => {
        throw new Error("x");
      },
    });
    expect(await makeIngest(p)(signed(body))).toEqual({
      outputKey: "accepted",
    });
  });
});

describe("ingest: health writes for rejections anyone can cause are throttled", () => {
  it("writes at most once a minute for bad signatures", async () => {
    const body = JSON.stringify(golden("regression"));
    let now = NOW_MS;
    const p = ports({ nowMs: () => now });
    const ingest = makeIngest(p);
    const bad = () =>
      signed(body, {
        secret: "f".repeat(64),
        t: String(Math.floor(now / 1000)),
      });
    await ingest(bad());
    now += 10_000;
    await ingest(bad());
    expect(p.healthWrites).toBe(1);
    now += 60_000;
    await ingest(bad());
    expect(p.healthWrites).toBe(2);
    expect(asHealth(p.health).rejected["bad-signature"]?.count).toBe(2);
  });
});
