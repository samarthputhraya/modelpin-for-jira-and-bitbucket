import { readFileSync } from "fs";
import { resolve } from "path";
import { describe, expect, it } from "vitest";
import {
  computeSignature,
  findHeader,
  parseSignatureHeader,
  signatureHeaderValue,
  validateEvent,
  verifySignature,
} from "../src";

interface Vector {
  name: string;
  secret: string;
  timestamp: string;
  body: string;
  body_utf8_bytes: number;
  expected_v1: string;
}
interface HeaderCase {
  name: string;
  header: string | null;
  valid: boolean;
}

const fixtures = resolve(__dirname, "..", "fixtures");
const vectors = (
  JSON.parse(readFileSync(resolve(fixtures, "hmac-vectors.json"), "utf8")) as {
    vectors: Vector[];
  }
).vectors;
const headerCases = (
  JSON.parse(
    readFileSync(resolve(fixtures, "signature-headers.json"), "utf8"),
  ) as { cases: HeaderCase[] }
).cases;

describe("HMAC vectors", () => {
  it("cover an ASCII body, an event-shaped body and a body with an accented letter and an emoji", () => {
    expect(vectors.map((v) => v.name)).toEqual([
      "ascii",
      "event-shaped",
      "non-ascii",
    ]);
    const nonAscii = vectors.find((v) => v.name === "non-ascii")!;
    expect(nonAscii.body).toMatch(/é/);
    expect(nonAscii.body).toMatch(/🚀/u);
    expect(nonAscii.body_utf8_bytes).toBeGreaterThan(nonAscii.body.length);
  });

  it.each(vectors)("$name reproduces expected_v1", (v) => {
    expect(Buffer.byteLength(v.body, "utf8")).toBe(v.body_utf8_bytes);
    expect(computeSignature(v.secret, v.timestamp, v.body)).toBe(v.expected_v1);
    const header = signatureHeaderValue(v.secret, v.timestamp, v.body);
    expect(verifySignature(v.secret, header, v.body, Number(v.timestamp))).toBe(
      "ok",
    );
  });

  it("the event-shaped body is a valid v1 event", () => {
    const v = vectors.find((x) => x.name === "event-shaped")!;
    expect(validateEvent(JSON.parse(v.body))).toMatchObject({ ok: true });
  });
});

describe("signature header format", () => {
  it.each(headerCases)("$name: valid=$valid", (c) => {
    expect(parseSignatureHeader(c.header) !== null).toBe(c.valid);
  });
});

describe("verifySignature", () => {
  const v = vectors[0]!;
  const t = Number(v.timestamp);
  const header = signatureHeaderValue(v.secret, v.timestamp, v.body);

  it("accepts a timestamp up to 300 seconds away in either direction", () => {
    expect(verifySignature(v.secret, header, v.body, t + 300)).toBe("ok");
    expect(verifySignature(v.secret, header, v.body, t - 300)).toBe("ok");
  });

  it("rejects a timestamp more than 300 seconds away as stale", () => {
    expect(verifySignature(v.secret, header, v.body, t + 301)).toBe("stale");
    expect(verifySignature(v.secret, header, v.body, t - 301)).toBe("stale");
  });

  it("rejects a changed body, a changed timestamp and a different secret", () => {
    expect(verifySignature(v.secret, header, v.body + " ", t)).toBe("mismatch");
    const otherT = String(t + 1);
    expect(
      verifySignature(v.secret, `t=${otherT},v1=${v.expected_v1}`, v.body, t),
    ).toBe("mismatch");
    expect(verifySignature("f".repeat(64), header, v.body, t)).toBe("mismatch");
  });

  it("rejects malformed and missing headers before computing anything", () => {
    for (const c of headerCases.filter((x) => !x.valid)) {
      expect(verifySignature(v.secret, c.header, v.body, t)).toBe("malformed");
    }
  });

  it("keys the HMAC with the secret string's UTF-8 bytes, not its decoded hex", () => {
    const decodedKey = Buffer.from(v.secret, "hex").toString("latin1");
    expect(computeSignature(decodedKey, v.timestamp, v.body)).not.toBe(
      v.expected_v1,
    );
  });
});

describe("findHeader", () => {
  it("finds a header in any letter case and returns its first value", () => {
    expect(
      findHeader(
        { "X-Modelpin-Signature": ["a", "b"] },
        "x-modelpin-signature",
      ),
    ).toBe("a");
    expect(
      findHeader({ "x-modelpin-signature": ["a"] }, "X-Modelpin-Signature"),
    ).toBe("a");
    expect(
      findHeader({ "X-MODELPIN-SIGNATURE": "a" }, "x-modelpin-signature"),
    ).toBe("a");
  });

  it("returns null when the header is missing or empty", () => {
    expect(
      findHeader(
        { "content-type": ["application/json"] },
        "x-modelpin-signature",
      ),
    ).toBeNull();
    expect(
      findHeader({ "x-modelpin-signature": [] }, "x-modelpin-signature"),
    ).toBeNull();
    expect(findHeader(undefined, "x-modelpin-signature")).toBeNull();
  });
});
