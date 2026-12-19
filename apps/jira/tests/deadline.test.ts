import { describe, expect, it } from "vitest";
import { deadline, isoDate } from "../src/domain/deadline";

const MODEL = "gpt-5.4-nano-2026-03-17";
const TODAY = "2026-11-09";
const v = (name: string, releaseDate: string, released = false) => ({
  name,
  releaseDate,
  released,
});

describe("release deadline", () => {
  it("names the last release before retirement", () => {
    const due = deadline(
      "SUP",
      MODEL,
      "2027-04-01",
      [v("v2.3", "2027-03-15"), v("v2.4", "2027-04-20")],
      [],
      TODAY,
    );
    expect(due.sentence).toBe(
      `The switch must ship by v2.3 (15 Mar 2027), the last SUP release before ${MODEL} retires on 1 Apr 2027.`,
    );
    expect(due.late).toEqual([]);
  });

  it("counts a release on the retirement day as after it", () => {
    const due = deadline(
      "SUP",
      MODEL,
      "2027-04-01",
      [v("v2.3", "2027-04-01")],
      [],
      TODAY,
    );
    expect(due.sentence).toBe(
      `No release is planned in SUP before ${MODEL} retires on 1 Apr 2027. Add one so the switch can ship in time.`,
    );
    expect(due.strip.find((i) => i.label === "v2.3")?.lozenge?.text).toBe(
      "Ships after retirement",
    );
  });

  // Audit 16 Nov 2026 (M-8): a space that plans no releases (a new Kanban space, every judge's) got no sentence and no
  // next action; the due date is then what the switch has to meet.
  it("ignores released and past releases, and points to the due date without any", () => {
    const due = deadline(
      "SUP",
      MODEL,
      "2027-04-01",
      [v("v2.1", "2026-12-01", true), v("v1.9", "2026-01-01")],
      [],
      TODAY,
    );
    expect(due.sentence).toBe(
      `No release is planned in SUP, so the switch is due by 1 Apr 2027, when ${MODEL} retires.`,
    );
    expect(due.strip.map((i) => i.label)).toEqual([
      "Today",
      `${MODEL} retires`,
    ]);
  });

  it("says nothing about releases once the model has retired", () => {
    const due = deadline(
      "SUP",
      MODEL,
      "2026-10-01",
      [v("v2.3", "2027-03-15")],
      [],
      TODAY,
    );
    expect(due.sentence).toBeNull();
  });

  // C3, U7: the strip said "<model> retires" on a date that had passed.
  it("labels the date retired from the retirement day on, retires before it", () => {
    const label = (retiredAt: string) =>
      deadline("SUP", MODEL, retiredAt, [], [], TODAY).strip.find(
        (i) => i.strong,
      )?.label;
    expect(label("2026-10-01")).toBe(`${MODEL} retired`);
    expect(label(TODAY)).toBe(`${MODEL} retired`);
    expect(label("2026-11-10")).toBe(`${MODEL} retires`);
  });

  it("warns about switch work planned after retirement, with its source", () => {
    const due = deadline(
      "SUP",
      MODEL,
      "2027-04-01",
      [v("v2.3", "2027-03-15"), v("v2.4", "2027-04-20")],
      [
        {
          key: "SUP-4",
          fixVersions: [{ name: "v2.4", releaseDate: "2027-04-20" }],
        },
        {
          key: "SUP-5",
          fixVersions: [{ name: "v2.3", releaseDate: "2027-03-15" }],
        },
        { key: "SUP-6", fixVersions: [{ name: "Someday", releaseDate: null }] },
      ],
      TODAY,
    );
    expect(due.late.map((l) => l.source)).toEqual([
      "From the fix version of SUP-4",
    ]);
    // Without Jira's version id there's nothing to move into, so no move is offered.
    expect(due.late[0]?.move).toBeNull();
    const withIds = deadline(
      "SUP",
      MODEL,
      "2027-04-01",
      [
        { id: "10100", ...v("v2.3", "2027-03-15") },
        { id: "10101", ...v("v2.4", "2027-04-20") },
      ],
      [
        {
          key: "SUP-4",
          fixVersions: [
            { id: "10101", name: "v2.4", releaseDate: "2027-04-20" },
          ],
        },
      ],
      TODAY,
    );
    expect(withIds.late[0]?.move).toEqual({
      issueKey: "SUP-4",
      from: "v2.4",
      to: "v2.3",
    });
    // After the retirement date there's no release left to move to.
    expect(
      deadline(
        "SUP",
        MODEL,
        "2027-04-01",
        [{ id: "10101", ...v("v2.4", "2027-04-20") }],
        [
          {
            key: "SUP-4",
            fixVersions: [
              { id: "10101", name: "v2.4", releaseDate: "2027-04-20" },
            ],
          },
        ],
        TODAY,
      ).late[0]?.move,
    ).toBeNull();
    // Said once, with the gap in days; the strip notes the switch under its release instead of repeating it.
    expect(due.lateSentence).toBe(
      "But SUP-4, which makes the switch, is planned for v2.4, 19 days after it retires.",
    );
    expect(due.strip.at(-1)?.when).toBe("20 Apr 2027");
    expect(due.strip.at(-1)?.note).toBe("SUP-4, the switch");
  });

  it("notes switch work planned in time under its release, so after Move the note moves with it", () => {
    const due = deadline(
      "SUP",
      MODEL,
      "2027-04-01",
      [v("v2.3", "2027-03-15"), v("v2.4", "2027-04-20")],
      [
        {
          key: "SUP-4",
          fixVersions: [{ name: "v2.3", releaseDate: "2027-03-15" }],
        },
      ],
      TODAY,
    );
    expect(due.late).toEqual([]);
    expect(due.strip.find((i) => i.label === "v2.3")?.note).toBe(
      "SUP-4, the switch",
    );
    expect(due.strip.find((i) => i.label === "v2.4")?.note).toBeUndefined();
  });

  it("says whose plan it is, and a sample never asks for a release in the space", () => {
    const only = [v("v2.4", "2027-04-20")];
    expect(deadline("SUP", MODEL, "2027-04-01", only, [], TODAY).plan).toBe(
      false,
    );
    const sample = deadline(
      "SUP",
      MODEL,
      "2027-04-01",
      only,
      [],
      TODAY,
      "space",
    );
    expect(sample.plan).toBe("space");
    // The sample reads only its own releases, so the space may well have one: it never says "Add one".
    expect(sample.sentence).toBe(
      `No sample release is planned before ${MODEL} retires on 1 Apr 2027.`,
    );
    expect(
      deadline("SUP", MODEL, "2027-04-01", only, [], TODAY, "example").caption,
    ).toBe("From the sample's example releases");
  });

  it("reads both date forms the versions API documents", () => {
    expect(isoDate("2027-03-15")).toBe("2027-03-15");
    expect(isoDate(Date.UTC(2027, 2, 15))).toBe("2027-03-15");
    expect(isoDate("15/Mar/27")).toBeNull();
    expect(isoDate(undefined)).toBeNull();
  });
});
