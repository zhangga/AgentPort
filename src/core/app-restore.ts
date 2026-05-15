import { constants } from "node:fs";
import { access, copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { execa } from "execa";
import type { AppConfig } from "./config-store.js";
import { isPathInsideRoot } from "./path-utils.js";
import { replaceSessionMetaCwd } from "./session-jsonl.js";
import { parseSessionMeta } from "./session-scanner.js";
import type { AppState } from "./state-store.js";

export type AppRestoreAction =
  | "insert-thread"
  | "update-cwd"
  | "update-session-meta"
  | "update-title"
  | "noop"
  | "missing-session-file";

export interface AppRestoreItem {
  id: string;
  relPath: string;
  action: AppRestoreAction;
  transcriptCwd?: string;
  currentCwd?: string;
  targetCwd: string;
  localPath: string;
  title?: string;
  currentTitle?: string;
  updatedAt?: string;
  reason: string;
}

export interface PlanAppRestoreOptions {
  config: AppConfig;
  state: AppState;
  projectSlug: string;
  sessionId?: string;
  dbPath?: string;
}

export interface AppRestorePlan {
  projectSlug: string;
  dbPath: string;
  targetCwd: string;
  items: AppRestoreItem[];
}

export interface RestoreAppSessionsOptions extends PlanAppRestoreOptions {
  apply: boolean;
  requireAppClosed?: boolean;
  now?: Date;
}

export interface RestoreAppSessionsResult extends AppRestorePlan {
  applied: boolean;
  backupDir?: string;
}

interface ThreadRow {
  id: string;
  cwd: string;
  rollout_path: string;
  title: string;
}

interface SessionDetails {
  id: string;
  relPath: string;
  localPath: string;
  transcriptCwd: string;
  source: string;
  cliVersion: string;
  timestamp: string;
  title: string;
  firstUserMessage: string;
}

const REQUIRED_THREAD_COLUMNS = [
  "id",
  "rollout_path",
  "created_at",
  "updated_at",
  "source",
  "model_provider",
  "cwd",
  "title",
  "sandbox_policy",
  "approval_mode",
  "tokens_used",
  "has_user_event",
  "archived",
  "archived_at",
  "git_sha",
  "git_branch",
  "git_origin_url",
  "cli_version",
  "first_user_message",
  "agent_nickname",
  "agent_role",
  "memory_mode",
  "model",
  "reasoning_effort",
  "agent_path",
  "created_at_ms",
  "updated_at_ms",
  "thread_source"
] as const;

export async function planAppRestore(options: PlanAppRestoreOptions): Promise<AppRestorePlan> {
  const project = options.config.projects[options.projectSlug];
  if (!project) {
    throw new Error(`Unknown project: ${options.projectSlug}`);
  }

  const targetCwd = project.roots[0];
  if (!targetCwd) {
    throw new Error(`Project ${options.projectSlug} has no local roots`);
  }

  const dbPath = options.dbPath ?? path.join(options.config.codexHome, "state_5.sqlite");
  if (!(await exists(dbPath))) {
    throw new Error(`Codex App state database not found: ${dbPath}`);
  }

  const sqlite = await loadSqlite();
  const db = new sqlite.DatabaseSync(dbPath, { readOnly: true });
  try {
    validateThreadsSchema(db);
    const items: AppRestoreItem[] = [];
    const selectThread = db.prepare(
      "SELECT id, cwd, rollout_path, title FROM threads WHERE id = ?"
    );

    for (const [id, ownership] of Object.entries(options.state.sessions)) {
      if (ownership.projectSlug !== options.projectSlug) {
        continue;
      }
      if (options.sessionId && options.sessionId !== id) {
        continue;
      }

      const localPath = path.join(options.config.codexHome, ownership.relPath);
      if (!(await exists(localPath))) {
        items.push({
          id,
          relPath: ownership.relPath,
          action: "missing-session-file",
          targetCwd,
          localPath,
          updatedAt: ownership.updatedAt,
          reason: "session file is missing from Codex home"
        });
        continue;
      }

      const details = await readSessionDetails({
        id,
        relPath: ownership.relPath,
        localPath,
        updatedAt: ownership.updatedAt,
        title: ownership.title
      });
      const existing = selectThread.get(id) as ThreadRow | undefined;
      const needsTranscriptCwdUpdate = !samePath(details.transcriptCwd, targetCwd);

      if (!existing) {
        items.push({
          id,
          relPath: ownership.relPath,
          action: "insert-thread",
          transcriptCwd: details.transcriptCwd,
          targetCwd,
          localPath,
          title: details.title,
          updatedAt: details.timestamp,
          reason: "thread is missing from Codex App state"
        });
        continue;
      }

      const needsCwdUpdate = !samePath(existing.cwd, targetCwd);
      const needsRolloutPathUpdate = !samePath(existing.rollout_path, localPath);
      const needsTitleUpdate = !!details.title && existing.title !== details.title;
      if (needsCwdUpdate || needsRolloutPathUpdate) {
        items.push({
          id,
          relPath: ownership.relPath,
          action: "update-cwd",
          transcriptCwd: details.transcriptCwd,
          currentCwd: existing.cwd,
          targetCwd,
          localPath,
          title: details.title,
          currentTitle: existing.title,
          updatedAt: details.timestamp,
          reason: needsCwdUpdate
            ? "thread cwd does not match the local project root"
            : "thread rollout_path does not match the local session file"
        });
        continue;
      }

      if (needsTranscriptCwdUpdate) {
        items.push({
          id,
          relPath: ownership.relPath,
          action: "update-session-meta",
          transcriptCwd: details.transcriptCwd,
          currentCwd: existing.cwd,
          targetCwd,
          localPath,
          title: details.title,
          currentTitle: existing.title,
          updatedAt: details.timestamp,
          reason: "session_meta cwd does not match the local project root"
        });
        continue;
      }

      if (needsTitleUpdate) {
        items.push({
          id,
          relPath: ownership.relPath,
          action: "update-title",
          transcriptCwd: details.transcriptCwd,
          currentCwd: existing.cwd,
          targetCwd,
          localPath,
          title: details.title,
          currentTitle: existing.title,
          updatedAt: details.timestamp,
          reason: "thread title does not match the synced display title"
        });
        continue;
      }

      items.push({
        id,
        relPath: ownership.relPath,
        action: "noop",
        transcriptCwd: details.transcriptCwd,
        currentCwd: existing.cwd,
        targetCwd,
        localPath,
        title: details.title,
        currentTitle: existing.title,
        updatedAt: details.timestamp,
        reason: "thread already points at the local project root"
      });
    }

    return {
      projectSlug: options.projectSlug,
      dbPath,
      targetCwd,
      items
    };
  } finally {
    db.close();
  }
}

export async function restoreAppSessions(
  options: RestoreAppSessionsOptions
): Promise<RestoreAppSessionsResult> {
  const plan = await planAppRestore(options);
  if (!options.apply) {
    return {
      ...plan,
      applied: false
    };
  }

  const writeItems = plan.items.filter((item) => item.action !== "noop" && item.action !== "missing-session-file");
  if (writeItems.length === 0) {
    return {
      ...plan,
      applied: false
    };
  }

  if (options.requireAppClosed !== false) {
    await assertCodexAppClosed();
  }

  const backupDir = await backupCodexAppState({
    codexHome: options.config.codexHome,
    dbPath: plan.dbPath,
    now: options.now ?? new Date(),
    sessionFiles: writeItems.filter(needsSessionMetaRewrite)
  });

  const detailsById = new Map<string, SessionDetails>();
  for (const item of writeItems) {
    detailsById.set(
      item.id,
        await readSessionDetails({
          id: item.id,
          relPath: item.relPath,
          localPath: item.localPath,
          updatedAt: item.updatedAt,
          title: item.title
        })
    );
  }

  const sqlite = await loadSqlite();
  const db = new sqlite.DatabaseSync(plan.dbPath);
  try {
    validateThreadsSchema(db);
    db.exec("BEGIN IMMEDIATE");
    try {
      const updateThread = db.prepare(
        "UPDATE threads SET cwd = ?, rollout_path = ? WHERE id = ?"
      );
      const updateTitle = db.prepare("UPDATE threads SET title = ? WHERE id = ?");
      const insertThread = db.prepare(`
        INSERT INTO threads (
          id, rollout_path, created_at, updated_at, source, model_provider, cwd, title,
          sandbox_policy, approval_mode, tokens_used, has_user_event, archived, archived_at,
          git_sha, git_branch, git_origin_url, cli_version, first_user_message,
          agent_nickname, agent_role, memory_mode, model, reasoning_effort, agent_path,
          created_at_ms, updated_at_ms, thread_source
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        )
      `);

      for (const item of writeItems) {
        const details = detailsById.get(item.id);
        if (!details) {
          throw new Error(`Missing session details for ${item.id}`);
        }

        if (item.action === "update-cwd") {
          updateThread.run(item.targetCwd, item.localPath, item.id);
          if (item.title && item.currentTitle !== item.title) {
            updateTitle.run(item.title, item.id);
          }
          continue;
        }

        if (item.action === "update-session-meta") {
          if (item.title && item.currentTitle !== item.title) {
            updateTitle.run(item.title, item.id);
          }
          continue;
        }

        if (item.action === "update-title") {
          if (!item.title) {
            throw new Error(`Missing synced title for ${item.id}`);
          }
          updateTitle.run(item.title, item.id);
          continue;
        }

        const timestamps = toUnixTimestamps(details.timestamp);
        insertThread.run(
          details.id,
          details.localPath,
          timestamps.seconds,
          timestamps.seconds,
          details.source,
          "openai",
          item.targetCwd,
          details.title,
          '{"type":"workspace-write"}',
          "on-request",
          0,
          details.firstUserMessage ? 1 : 0,
          0,
          null,
          null,
          null,
          null,
          details.cliVersion,
          details.firstUserMessage,
          null,
          null,
          "enabled",
          null,
          null,
          null,
          timestamps.milliseconds,
          timestamps.milliseconds,
          null
        );
      }

      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  } finally {
    db.close();
  }

  for (const item of writeItems.filter(needsSessionMetaRewrite)) {
    await rewriteSessionMetaCwd(item.localPath, item.targetCwd);
  }

  return {
    ...plan,
    applied: true,
    backupDir
  };
}

async function readSessionDetails(options: {
  id: string;
  relPath: string;
  localPath: string;
  updatedAt?: string;
  title?: string;
}): Promise<SessionDetails> {
  const content = await readFile(options.localPath, "utf8");
  const meta = parseSessionMeta(content);
  const firstUserMessage = extractFirstUserMessage(content);
  const timestamp = meta.timestamp ?? options.updatedAt ?? new Date(0).toISOString();
  return {
    id: options.id,
    relPath: options.relPath,
    localPath: options.localPath,
    transcriptCwd: meta.cwd,
    source: meta.source ?? "cli",
    cliVersion: meta.cliVersion ?? "",
    timestamp,
    title: (options.title ?? firstUserMessage) || options.id,
    firstUserMessage
  };
}

function validateThreadsSchema(db: SqliteDatabase): void {
  const columns = db.prepare("PRAGMA table_info(threads)").all() as Array<{ name: string }>;
  const columnNames = new Set(columns.map((column) => column.name));
  const missing = REQUIRED_THREAD_COLUMNS.filter((column) => !columnNames.has(column));
  if (missing.length > 0) {
    throw new Error(
      `Unsupported Codex App threads schema; missing column(s): ${missing.join(", ")}`
    );
  }
}

async function backupCodexAppState(options: {
  codexHome: string;
  dbPath: string;
  now: Date;
  sessionFiles?: Array<Pick<AppRestoreItem, "relPath" | "localPath">>;
}): Promise<string> {
  const backupDir = path.join(
    options.codexHome,
    "agentsync-backups",
    `app-restore-${formatBackupTimestamp(options.now)}`
  );
  await mkdir(backupDir, { recursive: true });

  const candidates = [
    options.dbPath,
    `${options.dbPath}-wal`,
    `${options.dbPath}-shm`,
    path.join(options.codexHome, "session_index.jsonl")
  ];

  for (const candidate of candidates) {
    if (await exists(candidate)) {
      await copyFile(candidate, path.join(backupDir, path.basename(candidate)));
    }
  }

  for (const sessionFile of options.sessionFiles ?? []) {
    const backupPath = path.resolve(backupDir, sessionFile.relPath);
    if (!isPathInsideRoot(backupPath, backupDir)) {
      throw new Error(`Refusing to back up session outside backup directory: ${sessionFile.relPath}`);
    }
    await mkdir(path.dirname(backupPath), { recursive: true });
    await copyFile(sessionFile.localPath, backupPath);
  }

  return backupDir;
}

async function rewriteSessionMetaCwd(localPath: string, targetCwd: string): Promise<void> {
  const content = await readFile(localPath, "utf8");
  const rewritten = replaceSessionMetaCwd(content, targetCwd);
  if (rewritten !== content) {
    await writeFile(localPath, rewritten);
  }
}

function needsSessionMetaRewrite(item: AppRestoreItem): boolean {
  return !!item.transcriptCwd && !samePath(item.transcriptCwd, item.targetCwd);
}

async function assertCodexAppClosed(): Promise<void> {
  if (process.platform === "win32") {
    const script =
      "$ErrorActionPreference = 'Stop'; " +
      "Get-CimInstance Win32_Process | " +
      "Where-Object { $_.Name -ieq 'Codex.exe' -and $_.ExecutablePath -like '*OpenAI.Codex*' } | " +
      "Select-Object -ExpandProperty ProcessId";
    const result = await execa(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      { reject: false }
    );
    if (result.stdout.trim()) {
      throw new Error("Close Codex App before running app restore with --apply");
    }
    return;
  }

  if (process.platform === "darwin") {
    const result = await execa("pgrep", ["-x", "Codex"], { reject: false });
    if (result.stdout.trim()) {
      throw new Error("Close Codex App before running app restore with --apply");
    }
  }
}

async function loadSqlite(): Promise<SqliteModule> {
  try {
    return await import("node:sqlite");
  } catch {
    throw new Error("agentsync app restore requires Node.js with node:sqlite support");
  }
}

function extractFirstUserMessage(content: string): string {
  for (const line of content.split(/\r?\n/)) {
    if (!line.trim()) {
      continue;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(line) as unknown;
    } catch {
      continue;
    }

    const message = findUserText(parsed);
    if (message) {
      return message;
    }
  }

  return "";
}

function findUserText(value: unknown): string {
  if (!value || typeof value !== "object") {
    return "";
  }

  const record = value as Record<string, unknown>;
  const payload = isRecord(record.payload) ? record.payload : record;
  const role = stringValue(payload.role);
  if (role && role !== "user") {
    return "";
  }

  return (
    textFromUnknown(payload.message) ||
    textFromUnknown(payload.text) ||
    textFromUnknown(payload.content) ||
    textFromUnknown(payload.input)
  );
}

function textFromUnknown(value: unknown): string {
  if (typeof value === "string") {
    return value.trim();
  }

  if (Array.isArray(value)) {
    return value.map((item) => textFromUnknown(item)).find(Boolean) ?? "";
  }

  if (isRecord(value)) {
    return (
      textFromUnknown(value.text) ||
      textFromUnknown(value.message) ||
      textFromUnknown(value.content)
    );
  }

  return "";
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function samePath(left: string, right: string): boolean {
  const leftComparable = stripWindowsLongPath(left);
  const rightComparable = stripWindowsLongPath(right);
  return isPathInsideRoot(leftComparable, rightComparable) && isPathInsideRoot(rightComparable, leftComparable);
}

function stripWindowsLongPath(value: string): string {
  return value.replace(/^\\\\\?\\/, "");
}

function toUnixTimestamps(value: string): { seconds: number; milliseconds: number } {
  const parsed = Date.parse(value);
  const milliseconds = Number.isNaN(parsed) ? 0 : parsed;
  return {
    seconds: Math.floor(milliseconds / 1000),
    milliseconds
  };
}

function formatBackupTimestamp(value: Date): string {
  const year = value.getUTCFullYear();
  const month = String(value.getUTCMonth() + 1).padStart(2, "0");
  const day = String(value.getUTCDate()).padStart(2, "0");
  const hour = String(value.getUTCHours()).padStart(2, "0");
  const minute = String(value.getUTCMinutes()).padStart(2, "0");
  const second = String(value.getUTCSeconds()).padStart(2, "0");
  return `${year}${month}${day}-${hour}${minute}${second}`;
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await access(filePath, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

type SqliteModule = typeof import("node:sqlite");
type SqliteDatabase = InstanceType<SqliteModule["DatabaseSync"]>;
