import { describe, expect, it } from "vitest";
import { spaceAfterLoad, workTypeAfterLoad } from "../src/domain/worktype";

const KAN = [
  { id: "10001", name: "Epic" },
  { id: "10003", name: "Task" },
  { id: "10004", name: "Bug" },
];

describe("setup: the work type after a space's work types load", () => {
  it("picks Task when nothing is chosen (a first pick)", () => {
    expect(workTypeAfterLoad(KAN, null)).toEqual({ id: "10003", name: "Task" });
  });

  it("keeps a choice the space has (a saved default, on opening Setup)", () => {
    expect(workTypeAfterLoad(KAN, "10004")).toBeUndefined();
  });

  it("replaces the old space's work type when the space changes (6 Dec 2026: Work type left empty)", () => {
    // Support bot's Task (10010) still held when another team-managed space's work types arrive.
    expect(workTypeAfterLoad(KAN, "10010")).toEqual({
      id: "10003",
      name: "Task",
    });
  });

  it("takes the first work type when the space has no Task", () => {
    expect(
      workTypeAfterLoad(
        [
          { id: "7", name: "Story" },
          { id: "8", name: "Bug" },
        ],
        "1",
      ),
    ).toEqual({ id: "7", name: "Story" });
  });

  it("changes nothing when the space has no work types", () => {
    expect(workTypeAfterLoad([], null)).toBeUndefined();
    expect(workTypeAfterLoad([], "10003")).toBeUndefined();
  });
});

describe("setup: the space chosen once the list loads (Harsha's test, 11 Dec 2026)", () => {
  const MT = { key: "MT", name: "Modelpin test" };
  const loaded = (
    projects: { key: string; name: string; service?: boolean }[],
    complete = true,
  ) => ({
    projects,
    loading: false,
    complete,
  });

  it("chooses the site's only space when nothing is chosen", () => {
    expect(spaceAfterLoad(loaded([MT]), null)).toEqual(MT);
  });

  it("keeps a saved or picked space", () => {
    expect(spaceAfterLoad(loaded([MT]), "MT")).toBeUndefined();
    expect(spaceAfterLoad(loaded([MT]), "OLD")).toBeUndefined();
  });

  it("leaves the choice open with two spaces, while loading, or when the list was cut short", () => {
    expect(
      spaceAfterLoad(loaded([MT, { key: "KAN", name: "Kanban" }]), null),
    ).toBeUndefined();
    expect(
      spaceAfterLoad({ projects: [], loading: true, complete: true }, null),
    ).toBeUndefined();
    expect(spaceAfterLoad(loaded([MT], false), null)).toBeUndefined();
    expect(spaceAfterLoad(loaded([]), null)).toBeUndefined();
  });

  it("never chooses a service space by itself: its comments reach customers", () => {
    expect(
      spaceAfterLoad(loaded([{ ...MT, service: true }]), null),
    ).toBeUndefined();
  });
});
