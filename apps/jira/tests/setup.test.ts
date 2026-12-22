import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import { emptyHealth, withNote, withRejection } from "../src/domain/health";
import {
  healthView,
  joinWords,
  leftOutFields,
  makeSetup,
  REPO_KEY_PATTERN,
  repositoryRows,
  type SetupPorts,
  type StoredConfig,
  type StoredMapping,
} from "../src/domain/setup";
import {
  BITBUCKET_SNIPPET,
  GITHUB_SNIPPET,
  modelFileLine,
} from "../src/domain/snippets";

const URL = "https://example.invalid/x1/trigger-url";
const REPO = "bitbucket:modelpin-demo/support-bot";

class FakeSetup {
  admin = true;
  secret: string | null = null;
  config: StoredConfig = {};
  health: unknown = undefined;
  mappings = new Map<string, StoredMapping>();
  recent: { repoKey: string; at: number }[] | null = [];
  fields = new Set(["summary", "duedate", "labels", "assignee"]);
  logs: Record<string, unknown>[] = [];
  writes: string[] = [];
  calls: string[] = [];
  counter = 0;

  ports(): SetupPorts {
    const track = (name: string) => this.calls.push(name);
    return {
      isAdmin: async () => this.admin,
      webTriggerUrl: async () => (track("webTriggerUrl"), URL),
      secretExists: async () => (track("secretExists"), this.secret !== null),
      secretCreatedAt: async () => (this.secret ? 1_700_000_000_000 : null),
      storeSecret: async (value, mode) => {
        if (mode === "create" && this.secret !== null) return "exists";
        this.writes.push("secret");
        this.secret = value;
        return "stored";
      },
      randomSecret: () => (this.counter += 1).toString(16).padStart(64, "0"),
      readConfig: async () => (track("readConfig"), { ...this.config }),
      writeConfig: async (config) => {
        this.writes.push("config");
        this.config = config;
      },
      readHealth: async () => (track("readHealth"), this.health),
      listMappings: async () => [...this.mappings.values()],
      putMapping: async (m) => {
        this.writes.push("mapping");
        this.mappings.set(m.repoKey, m);
      },
      deleteMapping: async (repoKey) => {
        this.writes.push("unmap");
        this.mappings.delete(repoKey);
      },
      recentRepositories: async () => this.recent,
      projects: async () => ({
        projects: [
          { key: "SUP", name: "Support bot" },
          { key: "OPS", name: "Operations" },
        ],
        complete: true,
      }),
      project: async (key) =>
        ({
          SUP: { key: "SUP", name: "Support bot" },
          OPS: { key: "OPS", name: "Operations" },
        })[key] ?? null,
      workTypes: async (key) =>
        key === "SUP" || key === "OPS"
          ? [
              { id: "10001", name: "Task" },
              { id: "10002", name: "Story" },
            ]
          : null,
      createFields: async () => this.fields,
      nowMs: () => 1_800_000_000_000,
      log: (entry) => this.logs.push(entry),
    };
  }
}

function setup() {
  const fake = new FakeSetup();
  return { fake, actions: makeSetup(fake.ports()) };
}

describe("setup: only Jira admins", () => {
  it("shows a non-admin no URL, secret state or health", async () => {
    const { fake, actions } = setup();
    fake.admin = false;
    fake.secret = "a".repeat(64);
    expect(await actions.getSetup()).toEqual({ ok: true, isAdmin: false });
    expect(fake.calls).toEqual([]);
  });

  it("refuses every action for a non-admin and writes nothing", async () => {
    const { fake, actions } = setup();
    fake.admin = false;
    const results = [
      await actions.revealUrl(),
      await actions.createSecret(),
      await actions.rotateSecret(),
      await actions.listProjects(),
      await actions.listWorkTypes({ projectKey: "SUP" }),
      await actions.saveDefaults({ projectKey: "SUP", issueTypeId: "10001" }),
      await actions.saveMapping({
        repoKey: REPO,
        projectKey: "SUP",
        issueTypeId: "10001",
      }),
      await actions.removeMapping({ repoKey: REPO }),
    ];
    for (const result of results)
      expect(result).toEqual({ ok: false, error: "not-admin" });
    expect(fake.writes).toEqual([]);
    expect(fake.calls).toEqual([]);
    expect(fake.logs.every((l) => l.outcome === "not-admin")).toBe(true);
  });

  it("fails closed when the permission check throws", async () => {
    const fake = new FakeSetup();
    const actions = makeSetup({
      ...fake.ports(),
      isAdmin: async () => {
        throw new Error("Jira unavailable");
      },
    });
    await expect(actions.getSetup()).rejects.toThrow();
    await expect(actions.revealUrl()).rejects.toThrow();
    expect(fake.writes).toEqual([]);
  });
});

describe("setup: URL and secret", () => {
  it("reveals the URL only on request and never logs it", async () => {
    const { fake, actions } = setup();
    expect(await actions.revealUrl()).toEqual({ ok: true, url: URL });
    expect(JSON.stringify(fake.logs)).not.toContain("example.invalid");
  });

  it("creates a secret once, shows it once and never logs it", async () => {
    const { fake, actions } = setup();
    const created = await actions.createSecret();
    expect(created.ok).toBe(true);
    const secret = (created as { secret: string }).secret;
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    expect(fake.secret).toBe(secret);
    expect(await actions.createSecret()).toEqual({
      ok: false,
      error: "exists",
    });
    expect(fake.secret).toBe(secret);
    const view = await actions.getSetup();
    expect(JSON.stringify(view)).not.toContain(secret);
    expect(view).toMatchObject({
      secret: { exists: true, createdAt: 1_700_000_000_000 },
    });
    expect(JSON.stringify(fake.logs)).not.toContain(secret);
  });

  it("rotates to a new secret", async () => {
    const { fake, actions } = setup();
    await actions.createSecret();
    const first = fake.secret;
    const rotated = await actions.rotateSecret();
    expect(rotated.ok).toBe(true);
    expect(fake.secret).not.toBe(first);
    expect((rotated as { secret: string }).secret).toBe(fake.secret);
  });

  it("refuses a malformed generated secret", async () => {
    const fake = new FakeSetup();
    const actions = makeSetup({ ...fake.ports(), randomSecret: () => "short" });
    await expect(actions.createSecret()).rejects.toThrow();
    expect(fake.secret).toBeNull();
  });
});

describe("setup: default space and work type", () => {
  it("rejects malformed input before calling Jira", async () => {
    const { fake, actions } = setup();
    for (const args of [
      { projectKey: "sup", issueTypeId: "10001" },
      { projectKey: "SUP", issueTypeId: "10001; DROP" },
      { projectKey: "SUP" },
      {},
    ])
      expect(await actions.saveDefaults(args)).toEqual({
        ok: false,
        error: "invalid",
      });
    expect(await actions.listWorkTypes({ projectKey: "../x" })).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(fake.writes).toEqual([]);
  });

  it("refuses a space or work type the admin can't create in", async () => {
    const { fake, actions } = setup();
    expect(
      await actions.saveDefaults({ projectKey: "NOPE", issueTypeId: "10001" }),
    ).toEqual({
      ok: false,
      error: "not-found",
    });
    expect(
      await actions.saveDefaults({ projectKey: "SUP", issueTypeId: "99999" }),
    ).toEqual({
      ok: false,
      error: "not-found",
    });
    expect(fake.writes).toEqual([]);
  });

  it("stores the default with names and the fields left out", async () => {
    const { fake, actions } = setup();
    fake.config = { defaultLeftOut: ["labels"] };
    fake.fields = new Set(["summary", "labels"]);
    const result = await actions.saveDefaults({
      projectKey: "SUP",
      issueTypeId: "10001",
    });
    expect(result).toEqual({
      ok: true,
      defaults: {
        projectKey: "SUP",
        projectName: "Support bot",
        issueTypeId: "10001",
        issueTypeName: "Task",
        leftOut: ["duedate", "assignee"],
      },
    });
    expect(fake.config.defaultProjectKey).toBe("SUP");
  });
});

describe("setup: repository mapping", () => {
  it("maps and unmaps without touching the stored config", async () => {
    const { fake, actions } = setup();
    fake.config = { defaultProjectKey: "SUP", defaultIssueTypeId: "10001" };
    expect(
      await actions.saveMapping({
        repoKey: REPO,
        projectKey: "OPS",
        issueTypeId: "10002",
      }),
    ).toEqual({ ok: true, mappingCount: 1 });
    expect(fake.config).toEqual({
      defaultProjectKey: "SUP",
      defaultIssueTypeId: "10001",
    });
    expect(fake.mappings.get(REPO)).toEqual({
      repoKey: REPO,
      projectKey: "OPS",
      issueTypeId: "10002",
      updatedAt: 1_800_000_000_000,
    });
    expect(await actions.removeMapping({ repoKey: REPO })).toEqual({
      ok: true,
      mappingCount: 0,
    });
    expect(fake.writes).toEqual(["mapping", "unmap"]);
  });

  it("rejects a repository key the schema wouldn't accept", async () => {
    const { fake, actions } = setup();
    for (const repoKey of [
      "support-bot",
      "bitbucket:a/b/c",
      "gitlab:a/b",
      "",
      `local:${"x".repeat(201)}`,
    ])
      expect(
        await actions.saveMapping({
          repoKey,
          projectKey: "SUP",
          issueTypeId: "10001",
        }),
      ).toEqual({
        ok: false,
        error: "invalid",
      });
    expect(await actions.removeMapping({ repoKey: "../x" })).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(fake.writes).toEqual([]);
  });

  it("uses the schema's repo_key pattern", () => {
    const schema = JSON.parse(
      readFileSync(
        join(
          __dirname,
          "../../../packages/contract/schema/modelpin-event.v1.schema.json",
        ),
        "utf8",
      ),
    ) as {
      $defs: { source: { properties: { repo_key: { pattern: string } } } };
    };
    expect(REPO_KEY_PATTERN.source).toBe(
      new RegExp(schema.$defs.source.properties.repo_key.pattern).source,
    );
  });

  it("lists repositories with where their results go", () => {
    const recent = [
      { repoKey: "github:acme/api", at: 30 },
      { repoKey: REPO, at: 20 },
    ];
    const unmapped = [{ repoKey: "bitbucket:acme/new", at: 40 }];
    expect(repositoryRows([], recent, [], "SUP")).toEqual([
      {
        repoKey: "github:acme/api",
        projectKey: "SUP",
        status: "default",
        lastSeenAt: 30,
      },
      { repoKey: REPO, projectKey: "SUP", status: "default", lastSeenAt: 20 },
    ]);
    const mapping = {
      repoKey: REPO,
      projectKey: "OPS",
      issueTypeId: "1",
      updatedAt: 5,
    };
    expect(repositoryRows([mapping], recent, unmapped, "SUP")).toEqual([
      {
        repoKey: "bitbucket:acme/new",
        projectKey: null,
        status: "rejected",
        lastSeenAt: 40,
      },
      {
        repoKey: "github:acme/api",
        projectKey: null,
        status: "rejected",
        lastSeenAt: 30,
      },
      { repoKey: REPO, projectKey: "OPS", status: "mapped", lastSeenAt: 20 },
    ]);
    // The live demo's repository is never shown as rejected or offered for mapping.
    expect(
      repositoryRows(
        [mapping],
        [{ repoKey: "github:samarthputhraya/support-bot", at: 50 }],
        [],
        "SUP",
      )[0],
    ).toEqual({
      repoKey: "github:samarthputhraya/support-bot",
      projectKey: null,
      status: "live",
      lastSeenAt: 50,
    });
    // A model a Jira admin added isn't a repository: it isn't listed.
    expect(
      repositoryRows(
        [],
        [{ repoKey: "added:SUP", at: 60 }, ...recent],
        [],
        "SUP",
      ).map((row) => row.repoKey),
    ).toEqual(["github:acme/api", REPO]);
    const unseen = { ...mapping, repoKey: "bitbucket:acme/quiet" };
    expect(repositoryRows([unseen], [], [], undefined)[0]).toEqual({
      repoKey: "bitbucket:acme/quiet",
      projectKey: "OPS",
      status: "mapped",
      lastSeenAt: null,
    });
  });
});

describe("setup: health", () => {
  it("groups reasons by what they mean and marks throttled counts", () => {
    let health = emptyHealth();
    health = withRejection(health, "bad-signature", 10);
    health = withRejection(health, "stale-signature", 20);
    health = withRejection(health, "schema", 30);
    health = withRejection(health, "unmapped", 40, "bitbucket:acme/new");
    health = withNote(health, "fields-left-out", 50, "duedate,labels");
    health = withNote(health, "no-default-space", 60);
    health = { ...health, lastEventAt: 5, lastEventKind: "check" };
    const view = healthView(health);
    expect(view.lastEvent).toEqual({ at: 5, kind: "check" });
    expect(view.lastError).toEqual({
      at: 40,
      label: "Repository not mapped to a space",
    });
    expect(view.rejected).toEqual([
      {
        label: "Repository not mapped to a space",
        next: "Map it in step 5.",
        count: 1,
        atLeast: false,
        lastAt: 40,
      },
      {
        label: "Not a valid Modelpin event",
        next: "Check that the pipeline installs modelpin-relay 0.2.1 as in step 3.",
        count: 1,
        atLeast: false,
        lastAt: 30,
      },
      {
        label: "Signature check failed",
        next: "If the pipeline is for this site, set its MODELPIN_WEBHOOK_SECRET to the current secret from step 2. If it's for another site, set its MODELPIN_WEBHOOK_URL to that site's URL.",
        count: 2,
        atLeast: true,
        lastAt: 20,
      },
    ]);
    expect(view.unmapped).toEqual([{ repoKey: "bitbucket:acme/new", at: 40 }]);
    expect(view.notes.map((n) => n.label)).toEqual([
      "No default space was set, so Modelpin couldn't create a work item. Choose one in step 4; Modelpin tries again on that repository's next result.",
      "Modelpin created a work item without a due date and labels, because those fields aren't on the space's create screen. A space admin can add them.",
    ]);
  });

  it("names Jira's status in a refusal note, and only a status", () => {
    const view = healthView(
      withNote(
        withNote(emptyHealth(), "create-refused", 1, "400"),
        "comment-refused",
        2,
        "<b>x</b>",
      ),
    );
    expect(view.notes[0]!.label).not.toContain("<b>");
    expect(view.notes[0]!.label).not.toContain("status");
    expect(view.notes[1]!.label).toBe(
      "Jira refused to create a work item (status 400), so a migration has no work item yet. Check that the space's create screen has no required field Modelpin doesn't fill. Modelpin tries again on the repository's next result; a model added by hand is tried again when it's added again.",
    );
  });

  it("says a work item was created unassigned when Jira wouldn't assign its owner", () => {
    const view = healthView(
      withNote(emptyHealth(), "assignee-refused", 1, "400"),
    );
    expect(view.notes.map((n) => n.label)).toEqual([
      "Jira wouldn't assign a new work item to its owner (status 400), so Modelpin created it unassigned. Check that the component lead or space lead can be assigned work items in that space.",
    ]);
  });

  // A failed scheduled date check left no trace but a log line.
  it("says when the daily date check couldn't finish, and what to do", () => {
    const view = healthView(
      withNote(emptyHealth(), "date-check-failed", 1, "TypeError"),
    );
    expect(view.notes.map((n) => n.label)).toEqual([
      "The daily date check couldn't finish, so some reminders may not have been posted. It runs again tomorrow; Check dates now on the Retiring models tab runs it now.",
    ]);
  });

  // A repository scan opens at most 5 work items, but its note said the limit was 10.
  it("names the cap a deferred note was written under, and none for a note from before", () => {
    const view = healthView(
      withNote(
        withNote(emptyHealth(), "work-items-deferred", 1, "2:5"),
        "work-items-deferred",
        2,
        "5",
      ),
    );
    expect(view.notes.map((n) => n.label).sort()).toEqual([
      "One scan reported more retiring models than Modelpin opens work items for at once (5), so 2 weren't opened yet. The next scan opens the next ones.",
      "One scan reported more retiring models than Modelpin opens work items for at once, so 5 weren't opened yet. The next scan opens the next ones.",
    ]);
  });

  it("joins words the way the copy reads", () => {
    expect(joinWords([])).toBe("");
    expect(joinWords(["a"])).toBe("a");
    expect(joinWords(["a", "b"])).toBe("a and b");
    expect(joinWords(["a", "b", "c"])).toBe("a, b and c");
  });

  it("says when the repository list may be incomplete", async () => {
    const { fake, actions } = setup();
    fake.recent = null;
    expect(await actions.getSetup()).toMatchObject({
      repositoriesComplete: false,
    });
    fake.recent = [];
    expect(await actions.getSetup()).toMatchObject({
      repositoriesComplete: true,
    });
  });

  it("reads a missing or malformed record as empty", () => {
    for (const stored of [undefined, null, "x", { rejected: 5, notes: "x" }]) {
      const view = healthView(stored);
      expect(view).toEqual({
        lastEvent: null,
        lastError: null,
        rejected: [],
        unmapped: [],
        notes: [],
      });
    }
  });

  it("lists the create-screen fields left out, in a fixed order", () => {
    expect(leftOutFields(new Set(["assignee", "summary"]))).toEqual([
      "duedate",
      "labels",
    ]);
    expect(leftOutFields(new Set(["duedate", "labels", "assignee"]))).toEqual(
      [],
    );
  });
});

describe("CI snippets", () => {
  // The spec lives in the working repository's docs/, which the public copy of the source leaves out.
  const briefPath = join(__dirname, "../../../docs/BUILD_BRIEF.md");
  function briefBitbucketBlock(): string {
    const brief = readFileSync(briefPath, "utf8");
    const start = brief.indexOf("### 8.3 Pipeline snippets");
    const block = brief.slice(start).match(/```yaml\n([\s\S]*?)```/);
    return block![1]!;
  }
  const stripComment = (line: string) => line.replace(/\s+#.*$/, "").trimEnd();

  it.skipIf(!existsSync(briefPath))(
    "has every command of the brief's Bitbucket snippet",
    () => {
      const expected = briefBitbucketBlock()
        .split("\n")
        .map(stripComment)
        .filter((l) => l.trim().startsWith("- ") || l.includes(":"));
      const actual = new Set(BITBUCKET_SNIPPET.split("\n").map(stripComment));
      for (const line of expected) expect(actual).toContain(line);
    },
  );

  // Harsha's test, 11 Dec 2026: the Bitbucket snippet pinned relay 0.2.1 and the GitHub one 0.1.2 on the same page.
  it("pins one relay version in every step of both snippets", () => {
    for (const snippet of [BITBUCKET_SNIPPET, GITHUB_SNIPPET]) {
      const pins = [...snippet.matchAll(/modelpin-relay==([0-9.]+)/g)].map(
        (m) => m[1],
      );
      expect(pins.length).toBeGreaterThan(0);
      expect(new Set(pins)).toEqual(new Set(["0.2.1"]));
    }
  });

  it("highlights the one line to edit", () => {
    for (const snippet of [BITBUCKET_SNIPPET, GITHUB_SNIPPET]) {
      const line = snippet.split("\n")[modelFileLine(snippet) - 1]!;
      expect(line).toContain("MODELPIN_MODEL_FILE");
      expect(line).toContain("edit:");
    }
  });

  it("pins every action, Modelpin's own included, to a commit SHA and keeps expressions out of run lines", () => {
    const uses = GITHUB_SNIPPET.split("\n").filter((l) => l.includes("uses: "));
    // checkout and setup-python in both jobs, and Modelpin's action in the check job
    expect(uses).toHaveLength(5);
    for (const line of uses) expect(line).toMatch(/@[0-9a-f]{40}\s/);
    // Only the check's job may write to the pull request; the workflow and the scan job read only.
    const [head, checkJob = "", scanJob = ""] = GITHUB_SNIPPET.split(
      /\n  (?=modelpin(?:-watch)?:\n)/,
    );
    expect(head).not.toContain("pull-requests: write");
    expect(checkJob).toContain("pull-requests: write");
    expect(scanJob).not.toContain("pull-requests: write");
    const runBlocks = GITHUB_SNIPPET.split(/\n\s+- /).filter((s) =>
      s.includes("run: |"),
    );
    for (const block of runBlocks) {
      const run = block.slice(block.indexOf("run: |"));
      expect(run).not.toContain("${{");
    }
  });

  // Run 43741489779 (samarthputhraya/support-bot-actions, 15 Nov 2026), the snippet as written: Modelpin's action
  // couldn't post its report on the pull request ("Resource not accessible by integration"; GitHub accepts
  // issues=write or pull_requests=write) because the snippet granted contents: read only.
  // Since 21 Nov 2026 (audit, zizmor): the workflow grants read only, and the check's job adds pull-requests: write.
  it("lets Modelpin's action comment on the pull request, and grants nothing else", () => {
    const granted = (from: number) => {
      const start = GITHUB_SNIPPET.indexOf("permissions:", from);
      const lines = GITHUB_SNIPPET.slice(start).split("\n").slice(1);
      const indent = lines[0]!.match(/^ */)![0].length;
      return lines
        .slice(
          0,
          lines.findIndex((l) => l.match(/^ */)![0].length < indent),
        )
        .map((l) => l.replace(/#.*/, "").trim())
        .filter(Boolean);
    };
    expect(granted(0)).toEqual(["contents: read"]);
    expect(granted(GITHUB_SNIPPET.indexOf("  modelpin:"))).toEqual([
      "contents: read",
      "pull-requests: write",
    ]);
  });

  // 15 Nov 2026: KAN-9, opened by the snippet's first run, had no retirement date or due date, because only a
  // `modelpin watch` scan carries them and the GitHub snippet had none (the Bitbucket one has a custom pipeline).
  it("has a retirement scan anyone can run by hand, as the Bitbucket snippet's custom pipeline", () => {
    const on = GITHUB_SNIPPET.slice(
      GITHUB_SNIPPET.indexOf("on:"),
      GITHUB_SNIPPET.indexOf("permissions:"),
    );
    expect(on).toContain("pull_request:");
    expect(on).toContain("workflow_dispatch:");
    const jobs = GITHUB_SNIPPET.slice(GITHUB_SNIPPET.indexOf("jobs:"));
    const check = jobs.slice(0, jobs.indexOf("modelpin-watch:"));
    const watch = jobs.slice(jobs.indexOf("modelpin-watch:"));
    expect(check).toContain("if: github.event_name == 'pull_request'");
    expect(watch).toContain("if: github.event_name == 'workflow_dispatch'");
    expect(watch).toContain(
      'pip install "modelpin==0.5.8" "modelpin-relay==0.2.1"',
    );
    expect(watch).toContain(
      "modelpin watch --scan --json > modelpin-watch.json || true",
    );
    expect(watch).toContain(
      "modelpin-relay publish-watch --input modelpin-watch.json",
    );
    expect(watch).toContain(
      "MODELPIN_WEBHOOK_URL: ${{ secrets.MODELPIN_WEBHOOK_URL }}",
    );
    // A scan calls no model, so it needs no provider key.
    expect(watch).not.toContain("API_KEY");
  });
});
