// Signature helpers for the X-Modelpin-Signature header (BUILD_BRIEF 5.1). Pure: Node's crypto only, no Forge
// packages, so App B's domain code can use them.
//
//   X-Modelpin-Signature: t=<unix seconds>,v1=<hex>   v1 = HMAC_SHA256(secret, "<t>.<raw body>")
//
// The HMAC key is the UTF-8 bytes of the secret exactly as the Setup tab shows it (64 hex characters), not the
// decoded bytes, so the value a user pastes into CI is the key on both sides (DECISIONS, 9 Nov 2026).

import { createHmac, timingSafeEqual } from "crypto";

export const SIGNATURE_HEADER = "x-modelpin-signature";
export const TIMESTAMP_WINDOW_SECONDS = 300;

/** Parts are checked against these patterns before anything is decoded (5.1). */
const T_PATTERN = /^[0-9]{10}$/;
const V1_PATTERN = /^[0-9a-f]{64}$/;

export interface SignatureParts {
  t: string;
  v1: string;
}

/**
 * Parses `t=<10 digits>,v1=<64 lowercase hex>`, in that order, with nothing else. Anything else is null: the
 * format is fixed, so a lenient parser would only widen what an attacker can send.
 */
export function parseSignatureHeader(
  value: string | null | undefined,
): SignatureParts | null {
  if (typeof value !== "string") return null;
  const parts = value.split(",");
  if (parts.length !== 2) return null;
  const [tPart, vPart] = parts as [string, string];
  if (!tPart.startsWith("t=") || !vPart.startsWith("v1=")) return null;
  const t = tPart.slice(2);
  const v1 = vPart.slice(3);
  if (!T_PATTERN.test(t) || !V1_PATTERN.test(v1)) return null;
  return { t, v1 };
}

/** Hex HMAC-SHA256 of "<t>.<body>", keyed with the secret string's UTF-8 bytes. */
export function computeSignature(
  secret: string,
  t: string,
  body: string,
): string {
  return createHmac("sha256", Buffer.from(secret, "utf8"))
    .update(Buffer.from(`${t}.${body}`, "utf8"))
    .digest("hex");
}

/** The header value the relay sends. */
export function signatureHeaderValue(
  secret: string,
  t: string,
  body: string,
): string {
  return `t=${t},v1=${computeSignature(secret, t, body)}`;
}

export type SignatureCheck = "ok" | "malformed" | "stale" | "mismatch";

/**
 * Checks the header against the body. `nowSeconds` is passed in so the check stays pure. The comparison runs on
 * two 32-byte buffers: both hex strings passed the 64-character pattern, so `timingSafeEqual` never throws.
 */
export function verifySignature(
  secret: string,
  headerValue: string | null | undefined,
  body: string,
  nowSeconds: number,
  windowSeconds: number = TIMESTAMP_WINDOW_SECONDS,
): SignatureCheck {
  const parts = parseSignatureHeader(headerValue);
  if (parts === null) return "malformed";
  if (Math.abs(nowSeconds - Number(parts.t)) > windowSeconds) return "stale";
  const expected = Buffer.from(computeSignature(secret, parts.t, body), "hex");
  const given = Buffer.from(parts.v1, "hex");
  return timingSafeEqual(expected, given) ? "ok" : "mismatch";
}

/**
 * Forge web trigger headers arrive as `Record<string, string[]>` with unpredictable letter case (S1: lowercased in
 * practice). Returns the first value of the named header, or null.
 */
export function findHeader(
  headers: Record<string, string[] | string | undefined> | null | undefined,
  name: string,
): string | null {
  if (!headers) return null;
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== wanted) continue;
    if (Array.isArray(value))
      return typeof value[0] === "string" ? value[0] : null;
    return typeof value === "string" ? value : null;
  }
  return null;
}
