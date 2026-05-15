import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import { createDefaultConfig, saveConfig } from "../src/core/config-store.js";
import { createEmptyState, recordSessionOwnership, saveState } from "../src/core/state-store.js";

const sqlite = await import("node:sqlite").catch(() => undefined);
const describeIfSqlite = sqlite ? describe : describe.skip;

function captureOutput(): { stream: Writable; output: () => string } {
  let buffer = "";
  return {
    stream: new Writable({
      write(chunk, _encoding, callback) {
        buffer += chunk.toString();
        callback();
      }
    }),
    output: () => buffer
  };
}

function sessionLine(id: string, cwd: string): string {
  return JSON.stringify({
    timestamp: "2026-05-14T09:00:00.000Z",
    type: "session_meta",
    payload: {
      id,
      timestamp: "2026-05-14T09:00:00.000Z",
      cwd,
      cli_version: "0.130.0",
      source: "vscode"
    }
  });
}

async function writeSession(codexHome: string, relPath: string, id: string, cwd: string): Promise<void> {
  const sessionPath = path.join(codexHome, relPath);
  await mkdir(path.dirname(sessionPath), { recursive: true });
  await writeFile(
    sessionPath,
    `${sessionLine(id, cwd)}\n${JSON.stringify({
      type: "event_msg",
      payload: { role: "user", message: "Restore from CLI" }
    })}\n`
  );
}

function createThreadsDb(dbPath: string, id: string, relPath: string, codexHome: string, cwd: string): void {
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
  db.prepare(
    `INSERT INTO threads (
      id, rollout_path, created_at, updated_at, source, model_provider, cwd, title,
      sandbox_policy, approval_mode, cli_version, first_user_message, memory_mode
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    path.join(codexHome, relPath),
    1_768_000_000,
    1_768_000_000,
    "vscode",
    "openai",
    cwd,
    "Remote thread",
    '{"type":"danger-full-access"}',
    "never",
    "0.130.0",
    "Remote thread",
    "enabled"
  );
  db.close();
}

describeIfSqlite("app restore CLI", () => {
  it("prints a dry-run restore plan without modifying Codex App state", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "agentsync-cli-app-restore-"));
    const codexHome = path.join(root, ".codex");
    const configPath = path.join(root, "config.json");
    const statePath = path.join(root, "state.json");
    const dbPath = path.join(codexHome, "state_5.sqlite");
    const relPath = "sessions/2026/05/14/rollout-cli.jsonl";
    const sessionId = "session-cli-restore";
    const localRoot = "C:\\work\\github\\wikis";
    const remoteRoot = "/Users/admin/work/wikis";

    await mkdir(codexHome, { recursive: true });
    await writeSession(codexHome, relPath, sessionId, remoteRoot);
    createThreadsDb(dbPath, sessionId, relPath, codexHome, remoteRoot);

    const config = createDefaultConfig({ syncDir: path.join(root, "sync"), codexHome, userHome: root });
    config.projects.wikis = { roots: [localRoot] };
    await saveConfig(configPath, config);
    const state = recordSessionOwnership(createEmptyState(), {
      projectSlug: "wikis",
      sessionId,
      relPath,
      sha256: "4".repeat(64),
      updatedAt: "2026-05-14T09:00:00.000Z"
    });
    await saveState(statePath, state);

    const out = captureOutput();
    await runCli(
      [
        "app",
        "restore",
        "--project",
        "wikis",
        "--config",
        configPath,
        "--state",
        statePath,
        "--app-state",
        dbPath
      ],
      { stdout: out.stream }
    );

    expect(out.output()).toContain("App restore plan for wikis");
    expect(out.output()).toContain("update-cwd=1");
    expect(out.output()).toContain("Pass --apply to write Codex App state");

    const db = new sqlite!.DatabaseSync(dbPath);
    const row = db.prepare("SELECT cwd FROM threads WHERE id = ?").get(sessionId) as { cwd: string };
    db.close();
    expect(row.cwd).toBe(remoteRoot);
  });
});

describe("app rollback CLI", () => {
  it("prints app restore backups that can be passed to rollback", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "agentsync-cli-app-backups-"));
    const codexHome = path.join(root, ".codex");
    const configPath = path.join(root, "config.json");
    const olderBackup = path.join(codexHome, "agentsync-backups", "app-restore-20260515-090000");
    const latestBackup = path.join(codexHome, "agentsync-backups", "app-restore-20260515-100000");

    await mkdir(olderBackup, { recursive: true });
    await writeFile(path.join(olderBackup, "state_5.sqlite"), "older-db");
    await mkdir(path.join(latestBackup, "sessions", "2026", "05", "14"), { recursive: true });
    await writeFile(path.join(latestBackup, "state_5.sqlite"), "latest-db");
    await writeFile(path.join(latestBackup, "session_index.jsonl"), "latest-index");
    await writeFile(
      path.join(latestBackup, "sessions", "2026", "05", "14", "rollout.jsonl"),
      "latest-session"
    );

    const config = createDefaultConfig({ syncDir: path.join(root, "sync"), codexHome, userHome: root });
    await saveConfig(configPath, config);

    const out = captureOutput();
    await runCli(["app", "backups", "--config", configPath], { stdout: out.stream });

    expect(out.output()).toContain("Codex App backups: 2");
    expect(out.output()).toContain("app-restore-20260515-100000 files=3 sessions=1");
    expect(out.output()).toContain("app-restore-20260515-090000 files=1 sessions=0");
    expect(out.output()).toContain("agentsync app rollback --backup <name>");
    expect(out.output().indexOf("app-restore-20260515-100000")).toBeLessThan(
      out.output().indexOf("app-restore-20260515-090000")
    );
  });

  it("prints a dry-run rollback plan without modifying Codex App files", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "agentsync-cli-app-rollback-"));
    const codexHome = path.join(root, ".codex");
    const configPath = path.join(root, "config.json");
    const backupDir = path.join(codexHome, "agentsync-backups", "app-restore-20260515-100000");

    await mkdir(backupDir, { recursive: true });
    await writeFile(path.join(backupDir, "state_5.sqlite"), "backup-db");
    await writeFile(path.join(codexHome, "state_5.sqlite"), "current-db");
    await writeFile(path.join(codexHome, "state_5.sqlite-wal"), "stale-wal");

    const config = createDefaultConfig({ syncDir: path.join(root, "sync"), codexHome, userHome: root });
    await saveConfig(configPath, config);

    const out = captureOutput();
    await runCli(
      [
        "app",
        "rollback",
        "--latest",
        "--config",
        configPath
      ],
      { stdout: out.stream }
    );

    expect(out.output()).toContain("App rollback plan");
    expect(out.output()).toContain("restore-file=1");
    expect(out.output()).toContain("delete-file=1");
    expect(out.output()).toContain("Pass --apply to restore this backup");
    expect(await readFile(path.join(codexHome, "state_5.sqlite"), "utf8")).toBe("current-db");
  });
});
