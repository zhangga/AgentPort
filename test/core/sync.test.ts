import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createDefaultConfig } from "../../src/core/config-store.js";
import { createEmptyState, getKnownSessionIds } from "../../src/core/state-store.js";
import { pullProjectSessions, pushProjectSessions } from "../../src/core/sync.js";

const sqlite = await import("node:sqlite").catch(() => undefined);
const itIfSqlite = sqlite ? it : it.skip;

function sessionLine(id: string, cwd: string, timestamp: string): string {
  return JSON.stringify({
    timestamp,
    type: "session_meta",
    payload: {
      id,
      timestamp,
      cwd,
      cli_version: "0.129.0",
      source: "tui"
    }
  });
}

function createAppStateDb(
  dbPath: string,
  rows: Array<{ id: string; title: string; archived: number }>
): void {
  const db = new sqlite!.DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE threads (
      id TEXT PRIMARY KEY,
      rollout_path TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      source TEXT NOT NULL,
      model_provider TEXT NOT NULL,
      cwd TEXT NOT NULL,
      title TEXT NOT NULL,
      sandbox_policy TEXT NOT NULL,
      approval_mode TEXT NOT NULL,
      tokens_used INTEGER NOT NULL DEFAULT 0,
      has_user_event INTEGER NOT NULL DEFAULT 0,
      archived INTEGER NOT NULL DEFAULT 0,
      archived_at INTEGER,
      git_sha TEXT,
      git_branch TEXT,
      git_origin_url TEXT,
      cli_version TEXT NOT NULL DEFAULT '',
      first_user_message TEXT NOT NULL DEFAULT '',
      agent_nickname TEXT,
      agent_role TEXT,
      memory_mode TEXT NOT NULL DEFAULT 'enabled',
      model TEXT,
      reasoning_effort TEXT,
      agent_path TEXT,
      created_at_ms INTEGER,
      updated_at_ms INTEGER,
      thread_source TEXT
    )
  `);

  const insert = db.prepare(
    `INSERT INTO threads (
      id, rollout_path, created_at, updated_at, source, model_provider, cwd, title,
      sandbox_policy, approval_mode, cli_version, first_user_message, memory_mode, archived
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const row of rows) {
    insert.run(
      row.id,
      "rollout.jsonl",
      1_768_000_000,
      1_768_000_000,
      "vscode",
      "openai",
      "C:\\work\\github\\agentsync",
      row.title,
      '{"type":"workspace-write"}',
      "on-request",
      "0.130.0",
      row.title,
      "enabled",
      row.archived
    );
  }
  db.close();
}

describe("project session sync", () => {
  it("pushes only matching Codex sessions and pulls them into another machine", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "agentsync-sync-"));
    const syncRepo = path.join(root, "sync-repo");
    const machineAHome = path.join(root, "machine-a");
    const machineBHome = path.join(root, "machine-b");
    const machineASession = path.join(
      machineAHome,
      "sessions",
      "2026",
      "05",
      "14",
      "rollout-a.jsonl"
    );
    const unrelatedSession = path.join(
      machineAHome,
      "sessions",
      "2026",
      "05",
      "14",
      "rollout-other.jsonl"
    );

    await mkdir(path.dirname(machineASession), { recursive: true });
    await writeFile(
      machineASession,
      `${sessionLine("session-a", "C:\\work\\github\\agentsync", "2026-05-14T09:00:00.000Z")}\n{"type":"event_msg"}\n`
    );
    await writeFile(
      unrelatedSession,
      `${sessionLine("other", "C:\\work\\github\\Other", "2026-05-14T09:00:00.000Z")}\n`
    );
    await writeFile(path.join(machineAHome, "auth.json"), "secret");

    const machineAConfig = createDefaultConfig({
      syncRepo,
      codexHome: machineAHome,
      userHome: root
    });
    machineAConfig.projects.agentsync = { roots: ["C:\\work\\github\\agentsync"] };

    const pushed = await pushProjectSessions({
      config: machineAConfig,
      state: createEmptyState(),
      projectSlug: "agentsync",
      machineId: "machine-a",
      now: new Date("2026-05-14T10:00:00.000Z")
    });

    expect(pushed.manifest.sessions.map((session) => session.id)).toEqual(["session-a"]);
    await expect(
      readFile(
        path.join(syncRepo, "projects", "agentsync", "sessions", "2026", "05", "14", "rollout-a.jsonl"),
        "utf8"
      )
    ).resolves.toContain("session-a");
    await expect(
      readFile(path.join(syncRepo, "projects", "agentsync", "auth.json"), "utf8")
    ).rejects.toThrow();

    const machineBConfig = createDefaultConfig({
      syncRepo,
      codexHome: machineBHome,
      userHome: root
    });
    machineBConfig.projects.agentsync = { roots: ["/Users/admin/src/agentsync"] };

    const pulled = await pullProjectSessions({
      config: machineBConfig,
      state: createEmptyState(),
      projectSlug: "agentsync"
    });

    expect(pulled.imported).toEqual(["session-a"]);
    expect(pulled.conflicts).toEqual([]);
    expect(getKnownSessionIds(pulled.state, "agentsync")).toEqual(new Set(["session-a"]));
    await expect(readFile(path.join(machineBHome, "session_index.jsonl"), "utf8")).resolves.toContain(
      "session-a"
    );
  });

  it("preserves local transcript cwd when pulling a remote fast-forward", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "agentsync-sync-local-cwd-"));
    const syncRepo = path.join(root, "sync-repo");
    const machineAHome = path.join(root, "machine-a");
    const machineBHome = path.join(root, "machine-b");
    const relPath = path.join("sessions", "2026", "05", "14", "rollout-a.jsonl");
    const machineASession = path.join(machineAHome, relPath);
    const machineBSession = path.join(machineBHome, relPath);
    const localCwd = "/Users/admin/src/agentsync";
    const remoteCwd = "C:\\work\\github\\agentsync";

    await mkdir(path.dirname(machineASession), { recursive: true });
    await writeFile(
      machineASession,
      `${sessionLine("session-a", remoteCwd, "2026-05-14T09:00:00.000Z")}\n{"type":"event_msg","payload":{"message":"base"}}\n`
    );

    const machineAConfig = createDefaultConfig({
      syncRepo,
      codexHome: machineAHome,
      userHome: root
    });
    machineAConfig.projects.agentsync = { roots: [remoteCwd] };
    await pushProjectSessions({
      config: machineAConfig,
      state: createEmptyState(),
      projectSlug: "agentsync",
      machineId: "machine-a",
      now: new Date("2026-05-14T10:00:00.000Z")
    });

    const machineBConfig = createDefaultConfig({
      syncRepo,
      codexHome: machineBHome,
      userHome: root
    });
    machineBConfig.projects.agentsync = { roots: [localCwd] };
    const pulled = await pullProjectSessions({
      config: machineBConfig,
      state: createEmptyState(),
      projectSlug: "agentsync"
    });

    const localRestoredContent = (await readFile(machineBSession, "utf8")).replace(
      remoteCwd.replace(/\\/g, "\\\\"),
      localCwd
    );
    await writeFile(machineBSession, localRestoredContent);

    await pushProjectSessions({
      config: machineBConfig,
      state: pulled.state,
      projectSlug: "agentsync",
      machineId: "machine-b",
      now: new Date("2026-05-14T10:30:00.000Z")
    });
    const remoteAfterLocalCwdOnlyPush = await readFile(
      path.join(syncRepo, "projects", "agentsync", relPath),
      "utf8"
    );
    expect(JSON.parse(remoteAfterLocalCwdOnlyPush.split(/\r?\n/, 1)[0]!).payload.cwd).toBe(
      remoteCwd
    );

    await writeFile(
      machineASession,
      `${sessionLine("session-a", remoteCwd, "2026-05-14T09:00:00.000Z")}\n{"type":"event_msg","payload":{"message":"base"}}\n{"type":"event_msg","payload":{"message":"remote-new"}}\n`
    );
    await pushProjectSessions({
      config: machineAConfig,
      state: pulled.state,
      projectSlug: "agentsync",
      machineId: "machine-a",
      now: new Date("2026-05-14T11:00:00.000Z")
    });

    const updated = await pullProjectSessions({
      config: machineBConfig,
      state: pulled.state,
      projectSlug: "agentsync"
    });

    expect(updated.conflicts).toEqual([]);
    expect(updated.imported).toEqual(["session-a"]);
    const finalContent = await readFile(machineBSession, "utf8");
    expect(JSON.parse(finalContent.split(/\r?\n/, 1)[0]!).payload.cwd).toBe(localCwd);
    expect(finalContent).toContain("remote-new");
  });

  itIfSqlite("skips archived App sessions and syncs App thread titles", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "agentsync-sync-app-metadata-"));
    const syncRepo = path.join(root, "sync-repo");
    const machineAHome = path.join(root, "machine-a");
    const machineBHome = path.join(root, "machine-b");
    const activeSession = path.join(
      machineAHome,
      "sessions",
      "2026",
      "05",
      "14",
      "rollout-active.jsonl"
    );
    const archivedSession = path.join(
      machineAHome,
      "sessions",
      "2026",
      "05",
      "14",
      "rollout-archived.jsonl"
    );

    await mkdir(path.dirname(activeSession), { recursive: true });
    await writeFile(
      activeSession,
      `${sessionLine("session-active", "C:\\work\\github\\agentsync", "2026-05-14T09:00:00.000Z")}\n{"type":"event_msg"}\n`
    );
    await writeFile(
      archivedSession,
      `${sessionLine("session-archived", "C:\\work\\github\\agentsync", "2026-05-14T09:01:00.000Z")}\n{"type":"event_msg"}\n`
    );
    createAppStateDb(path.join(machineAHome, "state_5.sqlite"), [
      { id: "session-active", title: "Synced display title", archived: 0 },
      { id: "session-archived", title: "Archived title", archived: 1 }
    ]);

    const machineAConfig = createDefaultConfig({
      syncRepo,
      codexHome: machineAHome,
      userHome: root
    });
    machineAConfig.projects.agentsync = { roots: ["C:\\work\\github\\agentsync"] };

    const pushed = await pushProjectSessions({
      config: machineAConfig,
      state: createEmptyState(),
      projectSlug: "agentsync",
      machineId: "machine-a",
      now: new Date("2026-05-14T10:00:00.000Z")
    });

    expect(pushed.manifest.sessions.map((session) => session.id)).toEqual(["session-active"]);
    expect(pushed.manifest.sessions[0]?.title).toBe("Synced display title");

    const machineBConfig = createDefaultConfig({
      syncRepo,
      codexHome: machineBHome,
      userHome: root
    });
    machineBConfig.projects.agentsync = { roots: ["/Users/admin/src/agentsync"] };

    const pulled = await pullProjectSessions({
      config: machineBConfig,
      state: createEmptyState(),
      projectSlug: "agentsync"
    });

    expect(Object.keys(pulled.state.sessions)).toEqual(["session-active"]);
    expect(pulled.state.sessions["session-active"]?.title).toBe("Synced display title");
    await expect(readFile(path.join(machineBHome, "session_index.jsonl"), "utf8")).resolves.toContain(
      '"thread_name":"Synced display title"'
    );
  });
});
