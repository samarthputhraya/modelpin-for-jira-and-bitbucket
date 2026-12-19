import { readFileSync } from "fs";
import { resolve } from "path";
import { describe, expect, it } from "vitest";
import { switchNoteNodes, watchDescription } from "../src/domain/adf";
import { retiringAnswer } from "../src/domain/agent";
import { REGISTRY_MODELS } from "../src/domain/registry-data";
import { findModel, registryModel } from "../src/domain/registry";
import type { RetiringRow, RetiringView } from "../src/domain/retiring";
import watchJson from "../src/sample/watch/event.json";
import {
  notePlain,
  SWITCH_NOTE_MODELS,
  switchNotes,
} from "../src/domain/switch-notes";

const NOW = Date.UTC(2026, 10, 29);

describe("switch notes", () => {
  // A watch event names the successor from the registry of the Modelpin version the pipeline runs. 0.5.8's names
  // gpt-6.2-sol where 0.5.5 and 0.5.7's named gpt-6-sol and gpt-6.1-sol, and pipelines on those versions still send
  // them (the in-app sample's watch, apps/jira/src/sample/watch/event.json, names gpt-6-sol), so all three count.
  it("covers only models the registry knows and some Modelpin registry names as a successor", () => {
    const earlier = ["0.5.5", "0.5.7"].flatMap((version) =>
      (
        JSON.parse(
          readFileSync(
            resolve(
              __dirname,
              "../../../scripts/registry",
              `models-${version}.json`,
            ),
            "utf8",
          ),
        ) as { models: { replacement_id: string | null }[] }
      ).models.map((m) => m.replacement_id),
    );
    const successors = new Set([
      ...REGISTRY_MODELS.map((m) => m.replacementId),
      ...earlier,
      ...watchJson.watch.models.map((m) => m.replacement_id),
    ]);
    for (const model of SWITCH_NOTE_MODELS) {
      expect(findModel(model)?.id, model).toBe(model);
      expect(successors.has(model), model).toBe(true);
    }
  });

  it("gives every set a source, a read date and notes with no empty part", () => {
    for (const model of SWITCH_NOTE_MODELS) {
      const set = switchNotes(model)!;
      expect(set.sourceUrl).toMatch(/^https:\/\//);
      expect(set.read).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(set.notes.length).toBeGreaterThan(0);
      for (const note of set.notes) {
        expect(note.length).toBeGreaterThan(0);
        for (const part of note)
          expect(
            ("code" in part ? part.code : part.text).length,
          ).toBeGreaterThan(0);
        expect(notePlain(note)).toMatch(/[.:]$/);
      }
    }
  });

  it("tells every OpenAI successor to send max_completion_tokens, which each one was seen to need", () => {
    for (const model of SWITCH_NOTE_MODELS.filter((m) =>
      m.startsWith("gpt-"),
    )) {
      const set = switchNotes(model)!;
      expect(set.tested).toBe(true);
      expect(notePlain(set.notes[0]!)).toBe(
        "Chat Completions returns HTTP 400 when a request to this model sends `max_tokens`: send `max_completion_tokens` instead.",
      );
    }
    // gpt-6.1-sol and gpt-6.2-sol refuse reasoning_effort "none", so neither is told to set it.
    for (const model of ["gpt-6.1-sol", "gpt-6.2-sol"])
      expect(switchNotes(model)!.notes.map(notePlain).join(" ")).not.toContain(
        'reasoning_effort: "none"',
      );
  });

  // docs/switch-notes-check/gpt-6.2-sol.md: four requests on 6 Dec 2026, each refused with HTTP 400.
  it("gives gpt-5's successor in Modelpin 0.5.8, gpt-6.2-sol, the notes its requests showed, read 6 Dec", () => {
    expect(registryModel("gpt-5", NOW).replacement_id).toBe("gpt-6.2-sol");
    const set = switchNotes("gpt-6.2-sol")!;
    expect(set.read).toBe("2026-12-06");
    expect(set.sourceUrl).toBe(
      "https://developers.openai.com/api/docs/models/gpt-6.2-sol",
    );
    expect(set.notes.map(notePlain)).toEqual(
      switchNotes("gpt-6.1-sol")!.notes.map(notePlain),
    );
  });

  it("has none for a model with no recorded notes, and says nothing rather than guess", () => {
    expect(switchNotes("gemini-4-hydrogen")).toBeNull();
    expect(switchNotes(null)).toBeNull();
    expect(switchNoteNodes("gemini-4-hydrogen")).toEqual([]);
  });

  it("puts the notes and their source in the work item for gpt-4o, after the facts table", () => {
    const model = registryModel("gpt-4o", NOW);
    expect(model.replacement_id).toBe("gpt-6-luna");
    const doc = watchDescription("added:abc", model, NOW);
    const types = doc.content.map((n) => n.type);
    const at = types.indexOf("table");
    expect(types.slice(at, at + 3)).toEqual([
      "table",
      "paragraph",
      "bulletList",
    ]);
    const json = JSON.stringify(doc);
    expect(json).toContain(
      "Besides the model ID, these request changes are recorded for the switch to ",
    );
    expect(json).toContain(
      '"href":"https://developers.openai.com/api/docs/models/gpt-6-luna"',
    );
    expect(json).toContain(
      ", read 29 Nov 2026. Each HTTP 400 below was also seen on a test request that day. Modelpin didn't check which of these your code sends:",
    );
    expect(json).toContain('"text":"max_completion_tokens"');
  });

  it("gives the agent the notes in plain text with their source", () => {
    const row = {
      model: "gpt-4o",
      status: { text: "Deprecated", appearance: "moved" },
      successor: "gpt-6-luna",
      repository: "support-bot",
      sample: false,
      retires: "14 Jan 2027",
      left: "46 days left",
      retiresNote: null,
      daysLeft: 46,
      vendorPage: null,
      mustShip: null,
      mustShipSource: null,
      owner: null,
      ownerNote: null,
      workItem: "SUP-6",
      outcome: { text: "Not checked yet", appearance: "default" },
      resolved: false,
      addedSpace: null,
    } as unknown as RetiringRow;
    const other = {
      ...row,
      model: "my-model",
      successor: null,
    } as unknown as RetiringRow;
    const view: RetiringView = {
      grid: null,
      summary: "",
      rows: [row, other],
      hiddenResolved: 0,
      capped: false,
    };
    const answer = retiringAnswer(view, null, () => null) as {
      models: {
        model: string;
        switchChanges?: {
          changes: string[];
          source: string;
          sourceUrl: string;
        };
      }[];
      rules: string[];
    };
    const luna = answer.models[0]!
      .switchChanges! as (typeof answer.models)[0]["switchChanges"] & {
      appliesTo: string;
    };
    // The notes say "this model": the answer names which one, next to the retiring model's own id.
    expect(luna.appliesTo).toBe("Requests sent to gpt-6-luna, the successor");
    expect(luna.changes[0]).toContain("`max_completion_tokens`");
    expect(luna.source).toBe(
      "OpenAI's gpt-6-luna model page, read 2026-11-29; each HTTP 400 was also seen on a test request that day",
    );
    expect(answer.models[1]!.switchChanges).toBeUndefined();
  });
});
