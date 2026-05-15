import { constants } from "node:fs";
import { access, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { planAppRestore, restoreAppSessions } from "../../src/core/app-restore.js";
import { createDefaultConfig } from "../../src/core/config-store.js";
import { createEmptyState, recordSessionOwnership } from "../../src/core/state-store.js";

const sqlite = await import("node:sqlite").catch(() => undefined);
const describeIfSqlite = sqlite ? describe : describe.skip;

function sessionLine(id: string, cwd: string, timestamp: string): string {
  return JSON.stringify({
    timestamp,
    type: "session_meta",
    payload: {
      id,
      timestamp,
      cwd,
      cli_version: "0.130.0",
      source: "vscode"
    }
  });
}

async function writeSession(
  codexHome: string,
  relPath: string,
  id: string,
  cwd: string,
  timestamp = "2026-05-14T09:00:00.000Z",
  title = "Restore this thread"
): Promise<void> {
  const filePath = path.join(codexHome, relPath);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(
    filePath,
    [
      sessionLine(id, cwd, timestamp),
      JSON.stringify({
        type: "event_msg",
        payload: {
          role: "user",
          message: title
        }
      }),
      ""
    ].join("\n")
  );
}

function createThreadsDb(dbPath: string): InstanceType<NonNullable<typeof sqlite>["DatabaseSync"]> {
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
  return db;
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await access(filePath, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

describeIfSqlite("Codex App session restore", () => {
  it("restores synced display titles into existing App thread rows", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "agentsync-app-restore-title-"));
    const codexHome = path.join(root, ".codex");
    const dbPath = path.join(codexHome, "state_5.sqlite");
    const relPath = "sessions/2026/05/14/rollout-title.jsonl";
    const sessionId = "session-title";
    const localRoot = "C:\\work\\github\\wikis";

    await mkdir(codexHome, { recursive: true });
    await writeSession(codexHome, relPath, sessionId, localRoot);
    const db = createThreadsDb(dbPath);
    db.prepare(
      `INSERT INTO threads (
        id, rollout_path, created_at, updated_at, source, model_provider, cwd, title,
        sandbox_policy, approval_mode, cli_version, first_user_message, memory_mode
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      sessionId,
      path.join(codexHome, relPath),
      1_768_000_000,
      1_768_000_000,
      "vscode",
      "openai",
      localRoot,
      "Old local title",
      '{"type":"danger-full-access"}',
      "never",
      "0.130.0",
      "Restore this thread",
      "enabled"
    );
    db.close();

    const config = createDefaultConfig({ syncDir: path.join(root, "sync"), codexHome, userHome: root });
    config.projects.wikis = { roots: [localRoot] };
    const state = recordSessionOwnership(createEmptyState(), {
      projectSlug: "wikis",
      sessionId,
      relPath,
      sha256: "6".repeat(64),
      updatedAt: "2026-05-14T09:00:00.000Z",
      title: "Synced display title"
    });

    const plan = await planAppRestore({ config, state, projectSlug: "wikis", dbPath });

    expect(plan.items).toEqual([
      expect.objectContaining({
        action: "update-title",
        id: sessionId,
        title: "Synced display title",
        currentTitle: "Old local title"
      })
    ]);

    await restoreAppSessions({
      config,
      state,
      projectSlug: "wikis",
      dbPath,
      apply: true,
      requireAppClosed: false,
      now: new Date("2026-05-15T10:00:00.000Z")
    });

    const restoredDb = new sqlite!.DatabaseSync(dbPath);
    const row = restoredDb.prepare("SELECT title FROM threads WHERE id = ?").get(sessionId) as {
      title: string;
    };
    restoredDb.close();
    expect(row.title).toBe("Synced display title");
  });

  it("plans and applies transcript cwd rewrites when App DB already points at the local project", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "agentsync-app-restore-transcript-"));
    const codexHome = path.join(root, ".codex");
    const dbPath = path.join(codexHome, "state_5.sqlite");
    const relPath = "sessions/2026/05/14/rollout-transcript.jsonl";
    const sessionId = "session-transcript";
    const localRoot = "C:\\work\\github\\wikis";
    const remoteRoot = "/Users/admin/work/wikis";

    await mkdir(codexHome, { recursive: true });
    await writeSession(codexHome, relPath, sessionId, remoteRoot);
    const db = createThreadsDb(dbPath);
    db.prepare(
      `INSERT INTO threads (
        id, rollout_path, created_at, updated_at, source, model_provider, cwd, title,
        sandbox_policy, approval_mode, cli_version, first_user_message, memory_mode
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      sessionId,
      path.join(codexHome, relPath),
      1_768_000_000,
      1_768_000_000,
      "vscode",
      "openai",
      localRoot,
      "Remote thread",
      '{"type":"danger-full-access"}',
      "never",
      "0.130.0",
      "Remote thread",
      "enabled"
    );
    db.close();

    const config = createDefaultConfig({ syncDir: path.join(root, "sync"), codexHome, userHome: root });
    config.projects.wikis = { roots: [localRoot] };
    const state = recordSessionOwnership(createEmptyState(), {
      projectSlug: "wikis",
      sessionId,
      relPath,
      sha256: "5".repeat(64),
      updatedAt: "2026-05-14T09:00:00.000Z"
    });

    const plan = await planAppRestore({ config, state, projectSlug: "wikis", dbPath });

    expect(plan.items).toEqual([
      expect.objectContaining({
        action: "update-session-meta",
        id: sessionId,
        transcriptCwd: remoteRoot,
        targetCwd: localRoot
      })
    ]);

    const result = await restoreAppSessions({
      config,
      state,
      projectSlug: "wikis",
      dbPath,
      apply: true,
      requireAppClosed: false,
      now: new Date("2026-05-15T10:00:00.000Z")
    });

    expect(result.applied).toBe(true);
    const restoredContent = await readFile(path.join(codexHome, relPath), "utf8");
    expect(JSON.parse(restoredContent.split(/\r?\n/, 1)[0]!).payload.cwd).toBe(localRoot);

    const backedUpContent = await readFile(path.join(result.backupDir!, relPath), "utf8");
    expect(JSON.parse(backedUpContent.split(/\r?\n/, 1)[0]!).payload.cwd).toBe(remoteRoot);
  });

  it("plans updates for project sessions whose App cwd points at another machine", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "agentsync-app-restore-plan-"));
    const codexHome = path.join(root, ".codex");
    const dbPath = path.join(codexHome, "state_5.sqlite");
    const relPath = "sessions/2026/05/14/rollout-remote.jsonl";
    const sessionId = "session-remote";
    const localRoot = "C:\\work\\github\\wikis";
    const remoteRoot = "/Users/admin/work/wikis";

    await mkdir(codexHome, { recursive: true });
    await writeSession(codexHome, relPath, sessionId, remoteRoot);
    const db = createThreadsDb(dbPath);
    db.prepare(
      `INSERT INTO threads (
        id, rollout_path, created_at, updated_at, source, model_provider, cwd, title,
        sandbox_policy, approval_mode, cli_version, first_user_message, memory_mode
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      sessionId,
      path.join(codexHome, relPath),
      1_768_000_000,
      1_768_000_000,
      "vscode",
      "openai",
      remoteRoot,
      "Remote thread",
      '{"type":"danger-full-access"}',
      "never",
      "0.130.0",
      "Remote thread",
      "enabled"
    );
    db.close();

    const config = createDefaultConfig({ syncDir: path.join(root, "sync"), codexHome, userHome: root });
    config.projects.wikis = { roots: [localRoot] };
    const state = recordSessionOwnership(createEmptyState(), {
      projectSlug: "wikis",
      sessionId,
      relPath,
      sha256: "0".repeat(64),
      updatedAt: "2026-05-14T09:00:00.000Z"
    });

    const plan = await planAppRestore({ config, state, projectSlug: "wikis", dbPath });

    expect(plan.items).toEqual([
      expect.objectContaining({
        action: "update-cwd",
        id: sessionId,
        currentCwd: remoteRoot,
        targetCwd: localRoot
      })
    ]);
  });

  it("applies cwd updates, inserts missing threads, and backs up Codex App state", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "agentsync-app-restore-apply-"));
    const codexHome = path.join(root, ".codex");
    const dbPath = path.join(codexHome, "state_5.sqlite");
    const localRoot = "C:\\work\\github\\wikis";
    const remoteRoot = "/Users/admin/work/wikis";
    const updateRelPath = "sessions/2026/05/14/rollout-update.jsonl";
    const insertRelPath = "sessions/2026/05/15/rollout-insert.jsonl";

    await mkdir(codexHome, { recursive: true });
    await writeSession(codexHome, updateRelPath, "session-update", remoteRoot);
    await writeSession(
      codexHome,
      insertRelPath,
      "session-insert",
      remoteRoot,
      "2026-05-15T08:00:00.000Z",
      "Inserted thread title"
    );
    const db = createThreadsDb(dbPath);
    db.prepare(
      `INSERT INTO threads (
        id, rollout_path, created_at, updated_at, source, model_provider, cwd, title,
        sandbox_policy, approval_mode, cli_version, first_user_message, memory_mode
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      "session-update",
      path.join(codexHome, updateRelPath),
      1_768_000_000,
      1_768_000_000,
      "vscode",
      "openai",
      remoteRoot,
      "Remote thread",
      '{"type":"danger-full-access"}',
      "never",
      "0.130.0",
      "Remote thread",
      "enabled"
    );
    db.close();

    const config = createDefaultConfig({ syncDir: path.join(root, "sync"), codexHome, userHome: root });
    config.projects.wikis = { roots: [localRoot] };
    let state = createEmptyState();
    state = recordSessionOwnership(state, {
      projectSlug: "wikis",
      sessionId: "session-update",
      relPath: updateRelPath,
      sha256: "1".repeat(64),
      updatedAt: "2026-05-14T09:00:00.000Z"
    });
    state = recordSessionOwnership(state, {
      projectSlug: "wikis",
      sessionId: "session-insert",
      relPath: insertRelPath,
      sha256: "2".repeat(64),
      updatedAt: "2026-05-15T08:00:00.000Z"
    });

    const result = await restoreAppSessions({
      config,
      state,
      projectSlug: "wikis",
      dbPath,
      apply: true,
      requireAppClosed: false,
      now: new Date("2026-05-15T10:00:00.000Z")
    });

    expect(result.applied).toBe(true);
    expect(result.backupDir).toBe(path.join(codexHome, "agentsync-backups", "app-restore-20260515-100000"));
    expect(await exists(path.join(result.backupDir!, "state_5.sqlite"))).toBe(true);

    const restoredDb = new sqlite!.DatabaseSync(dbPath);
    const updated = restoredDb
      .prepare("SELECT cwd, rollout_path FROM threads WHERE id = ?")
      .get("session-update") as { cwd: string; rollout_path: string };
    const inserted = restoredDb
      .prepare("SELECT cwd, title, first_user_message FROM threads WHERE id = ?")
      .get("session-insert") as { cwd: string; title: string; first_user_message: string };
    restoredDb.close();

    expect(updated.cwd).toBe(localRoot);
    expect(updated.rollout_path).toBe(path.join(codexHome, updateRelPath));
    expect(inserted).toEqual({
      cwd: localRoot,
      title: "Inserted thread title",
      first_user_message: "Inserted thread title"
    });
  });

  it("rejects unknown Codex App thread schemas", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "agentsync-app-restore-schema-"));
    const codexHome = path.join(root, ".codex");
    const dbPath = path.join(codexHome, "state_5.sqlite");

    await mkdir(codexHome, { recursive: true });
    const db = new sqlite!.DatabaseSync(dbPath);
    db.exec("CREATE TABLE threads (id TEXT PRIMARY KEY)");
    db.close();

    const config = createDefaultConfig({ syncDir: path.join(root, "sync"), codexHome, userHome: root });
    config.projects.wikis = { roots: ["C:\\work\\github\\wikis"] };

    await expect(
      planAppRestore({ config, state: createEmptyState(), projectSlug: "wikis", dbPath })
    ).rejects.toThrow(/Unsupported Codex App threads schema/);
  });

  it("does not write backups or change the database in preview mode", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "agentsync-app-restore-preview-"));
    const codexHome = path.join(root, ".codex");
    const dbPath = path.join(codexHome, "state_5.sqlite");
    const relPath = "sessions/2026/05/14/rollout-preview.jsonl";
    const localRoot = "C:\\work\\github\\wikis";
    const remoteRoot = "/Users/admin/work/wikis";

    await mkdir(codexHome, { recursive: true });
    await writeSession(codexHome, relPath, "session-preview", remoteRoot);
    const db = createThreadsDb(dbPath);
    db.prepare(
      `INSERT INTO threads (
        id, rollout_path, created_at, updated_at, source, model_provider, cwd, title,
        sandbox_policy, approval_mode, cli_version, first_user_message, memory_mode
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      "session-preview",
      path.join(codexHome, relPath),
      1_768_000_000,
      1_768_000_000,
      "vscode",
      "openai",
      remoteRoot,
      "Remote thread",
      '{"type":"danger-full-access"}',
      "never",
      "0.130.0",
      "Remote thread",
      "enabled"
    );
    db.close();

    const config = createDefaultConfig({ syncDir: path.join(root, "sync"), codexHome, userHome: root });
    config.projects.wikis = { roots: [localRoot] };
    const state = recordSessionOwnership(createEmptyState(), {
      projectSlug: "wikis",
      sessionId: "session-preview",
      relPath,
      sha256: "3".repeat(64),
      updatedAt: "2026-05-14T09:00:00.000Z"
    });

    const result = await restoreAppSessions({
      config,
      state,
      projectSlug: "wikis",
      dbPath,
      apply: false,
      requireAppClosed: false
    });

    expect(result.applied).toBe(false);
    expect(result.backupDir).toBeUndefined();
    expect(await exists(path.join(codexHome, "agentsync-backups"))).toBe(false);

    const previewDb = new sqlite!.DatabaseSync(dbPath);
    const row = previewDb.prepare("SELECT cwd FROM threads WHERE id = ?").get("session-preview") as {
      cwd: string;
    };
    previewDb.close();
    expect(row.cwd).toBe(remoteRoot);

    await expect(readFile(dbPath)).resolves.toBeInstanceOf(Buffer);
  });
});
