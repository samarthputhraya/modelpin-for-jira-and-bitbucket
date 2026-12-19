// Release B, "Add a model your team calls" (QUALITY_REVIEW_4, C-02): a model looked up in the app's copy of
// Modelpin 0.5.8's registry data (5 Dec 2026), read against the calendar exactly as 0.5.8's `modelpin watch` reads it
// (modelpin/watcher/__init__.py: get_model, effective_status with NOTICE_DAYS = 90, days_remaining, affected;
// modelpin/cli.py: _watch_check_command).

import { readFileSync } from "fs";
import { resolve } from "path";
import { describe, expect, it } from "vitest";
import { REGISTRY_MODELS, REGISTRY_VERSION } from "../src/domain/registry-data";
import { findModel, registryModel } from "../src/domain/registry";

const day = (iso: string) => Date.parse(`${iso}T12:00:00Z`);

describe("the app's copy of Modelpin's registry", () => {
  it("is Modelpin 0.5.8's, every entry with its vendor page and the day it was read", () => {
    expect(REGISTRY_VERSION).toBe("0.5.8");
    expect(REGISTRY_MODELS.length).toBe(107);
    for (const entry of REGISTRY_MODELS) {
      expect(entry.sourceUrl).toMatch(/^https:\/\//);
      expect(entry.fetchedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});

describe("a date that falls while judges judge", () => {
  // Modelpin 0.5.8 (5 Dec 2026): Anthropic deprecated Claude Opus 4.5 on 23 Nov 2026, retiring 22 Jan 2027.
  it("dates Claude Opus 4.5, by id or alias, with its successor", () => {
    const model = registryModel("claude-opus-4-5", day("2027-01-10"));
    expect(model).toMatchObject({
      known: true,
      status: "deprecated",
      retired_at: "2027-01-22",
      days_remaining: 12,
      affected: true,
      replacement_id: "claude-opus-5-5",
    });
    expect(findModel("claude-opus-4-5-20251101")?.id).toBe(
      "claude-opus-4-5-20251101",
    );
  });
});

describe("finding a model", () => {
  it("by its id or any alias the vendor lists, as typed or in capitals, around spaces", () => {
    expect(findModel("claude-sonnet-4-5-20250929")?.id).toBe(
      "claude-sonnet-4-5-20250929",
    );
    expect(findModel("claude-sonnet-4-5")?.id).toBe(
      "claude-sonnet-4-5-20250929",
    );
    expect(findModel("  GPT-4o ")?.id).toBe("gpt-4o-2024-08-06");
    expect(findModel("gpt-3.5-turbo")?.id).toBe("gpt-3.5-turbo-0125");
  });

  it("finds nothing for an id the registry doesn't list, or nothing typed", () => {
    expect(findModel("my-fine-tune-v2")).toBeNull();
    expect(findModel("   ")).toBeNull();
  });
});

describe("the model as a scan would report it", () => {
  it("inside its notice window: affected, with the days left, the successor and the check to run", () => {
    const model = registryModel("claude-opus-4-5", day("2026-12-10"));
    expect(model).toMatchObject({
      id: "claude-opus-4-5",
      known: true,
      status: "deprecated",
      effective_status: "deprecated",
      retired_at: "2027-01-22",
      days_remaining: 43,
      affected: true,
      replacement_id: "claude-opus-5-5",
      replacement_provider: "anthropic",
      source_url:
        "https://platform.claude.com/docs/en/about-claude/model-deprecations",
      fetched_at: "2026-12-03",
      check_command:
        "modelpin check --from claude-opus-4-5 --to claude-opus-5-5",
      sources: [],
      code_refs: [],
    });
  });

  it("retired once the date has come, whatever the vendor's row says", () => {
    // gpt-5-2025-08-07: the row says deprecated, retiring 11 Dec 2026.
    expect(registryModel("gpt-5-2025-08-07", day("2026-12-11"))).toMatchObject({
      status: "deprecated",
      effective_status: "retired",
      days_remaining: 0,
    });
    expect(registryModel("gpt-5-2025-08-07", day("2026-12-16"))).toMatchObject({
      effective_status: "retired",
      days_remaining: -5,
    });
  });

  it("an active model with a date: active until 90 days before it, then inside its notice window", () => {
    // gemini-3.1-flash-lite: active, retires 7 May 2027.
    expect(
      registryModel("gemini-3.1-flash-lite", day("2026-11-18")),
    ).toMatchObject({ effective_status: "active", affected: false });
    expect(
      registryModel("gemini-3.1-flash-lite", day("2027-02-06")),
    ).toMatchObject({ effective_status: "deprecated", affected: true });
  });

  it("an active model with no date published: not affected, no days", () => {
    expect(registryModel("gpt-5.6-sol", day("2026-11-18"))).toMatchObject({
      known: true,
      effective_status: "active",
      retired_at: null,
      days_remaining: null,
      affected: false,
    });
  });

  it("no check for a model that makes images", () => {
    // gemini-2.5-flash-image: active, retires 15 Mar 2027, so inside its window from mid-December.
    const model = registryModel("gemini-2.5-flash-image", day("2027-01-10"));
    expect(model.affected).toBe(true);
    expect(model.check_command).toBeNull();
  });

  it("a model the registry doesn't list is unknown, never affected", () => {
    expect(registryModel("my-fine-tune-v2", day("2026-11-18"))).toMatchObject({
      id: "my-fine-tune-v2",
      known: false,
      status: null,
      retired_at: null,
      affected: false,
      check_command: null,
    });
  });
});

// Modelpin's own answers (scripts/registry_snapshot.py runs `assess` and `_watch_check_command` in Modelpin 0.5.8;
// 0.5.3's rules give the same 432, 6 Dec 2026):
// every id and alias, on 18 Nov 2026, 10 Jan 2027 and 2 Apr 2027.
describe("against Modelpin itself", () => {
  const golden = JSON.parse(
    readFileSync(
      resolve(__dirname, "fixtures", "registry-golden.json"),
      "utf8",
    ),
  ) as {
    day: string;
    id: string;
    effective_status: string | null;
    days_remaining: number | null;
    affected: boolean;
    replacement_id: string | null;
    replacement_provider: string | null;
    check_command: string | null;
  }[];

  // One test, not 432, so the suite's count stays a count of behaviours.
  it("gives the same status, days, successor and check for every id and alias on three days", () => {
    expect(golden.length).toBe(432);
    const differing = golden.filter((g) => {
      const model = registryModel(g.id, day(g.day));
      return (
        JSON.stringify({
          effective_status: model.effective_status,
          days_remaining: model.days_remaining,
          affected: model.affected,
          replacement_id: model.replacement_id,
          replacement_provider: model.replacement_provider,
          check_command: model.check_command,
        }) !==
        JSON.stringify({
          effective_status: g.effective_status,
          days_remaining: g.days_remaining,
          affected: g.affected,
          replacement_id: g.replacement_id,
          replacement_provider: g.replacement_provider,
          check_command: g.check_command,
        })
      );
    });
    expect(differing.map((g) => `${g.day} ${g.id}`)).toEqual([]);
  });
});
