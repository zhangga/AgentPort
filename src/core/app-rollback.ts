import { constants } from "node:fs";
import { access, copyFile, mkdir, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { execa } from "execa";
import type { AppConfig } from "./config-store.js";
import { isPathInsideRoot, toPortablePath } from "./path-utils.js";

export type AppRollbackAction = "restore-file" | "delete-file";

export interface AppRollbackItem {
  action: AppRollbackAction;
  relPath: string;
  targetPath: string;
  backupPath?: string;
  reason: string;
}

export interface PlanAppRollbackOptions {
  config: AppConfig;
  backup?: string;
  latest?: boolean;
}

export interface AppRollbackPlan {
  backupDir: string;
  backupName: string;
  codexHome: string;
  items: AppRollbackItem[];
}

export interface RollbackAppBackupOptions extends PlanAppRollbackOptions {
  apply: boolean;
  requireAppClosed?: boolean;
}

export interface RollbackAppBackupResult extends AppRollbackPlan {
  applied: boolean;
}

const BACKUP_DIR_NAME = "agentsync-backups";
const APP_RESTORE_PREFIX = "app-restore-";
const SQLITE_SIDECARS = ["state_5.sqlite-wal", "state_5.sqlite-shm"] as const;

export async function planAppRollback(options: PlanAppRollbackOptions): Promise<AppRollbackPlan> {
  const codexHome = options.config.codexHome;
  const backupDir = await resolveBackupDir(options);
  if (!(await isDirectory(backupDir))) {
    throw new Error(`Agentsync backup directory not found: ${backupDir}`);
  }

  const dbBackupPath = path.join(backupDir, "state_5.sqlite");
  if (!(await exists(dbBackupPath))) {
    throw new Error(`Agentsync backup does not contain state_5.sqlite: ${backupDir}`);
  }

  const items: AppRollbackItem[] = [
    buildRestoreItem({ codexHome, backupDir, relPath: "state_5.sqlite" })
  ];

  for (const relPath of SQLITE_SIDECARS) {
    const backupPath = path.join(backupDir, relPath);
    if (await exists(backupPath)) {
      items.push(buildRestoreItem({ codexHome, backupDir, relPath }));
      continue;
    }

    const targetPath = path.join(codexHome, relPath);
    if (await exists(targetPath)) {
      items.push(buildDeleteItem({ codexHome, relPath }));
    }
  }

  if (await exists(path.join(backupDir, "session_index.jsonl"))) {
    items.push(buildRestoreItem({ codexHome, backupDir, relPath: "session_index.jsonl" }));
  }

  const sessionRelPaths = await listBackedUpSessionFiles(backupDir);
  for (const relPath of sessionRelPaths) {
    items.push(buildRestoreItem({ codexHome, backupDir, relPath }));
  }

  return {
    backupDir,
    backupName: path.basename(backupDir),
    codexHome,
    items
  };
}

export async function rollbackAppBackup(
  options: RollbackAppBackupOptions
): Promise<RollbackAppBackupResult> {
  const plan = await planAppRollback(options);
  if (!options.apply) {
    return {
      ...plan,
      applied: false
    };
  }

  if (plan.items.length === 0) {
    return {
      ...plan,
      applied: false
    };
  }

  if (options.requireAppClosed !== false) {
    await assertCodexAppClosed();
  }

  for (const item of plan.items) {
    if (item.action === "delete-file") {
      await rm(item.targetPath, { force: true });
      continue;
    }

    if (!item.backupPath) {
      throw new Error(`Missing backup file path for ${item.relPath}`);
    }
    await mkdir(path.dirname(item.targetPath), { recursive: true });
    await copyFile(item.backupPath, item.targetPath);
  }

  return {
    ...plan,
    applied: true
  };
}

async function resolveBackupDir(options: PlanAppRollbackOptions): Promise<string> {
  if (options.latest && options.backup) {
    throw new Error("Pass only one of --latest or --backup");
  }
  if (!options.latest && !options.backup) {
    throw new Error("Pass --latest or --backup <backup-dir-or-name>");
  }

  const backupRoot = path.join(options.config.codexHome, BACKUP_DIR_NAME);
  if (options.latest) {
    const entries = (await exists(backupRoot))
      ? await readdir(backupRoot, { withFileTypes: true })
      : [];
    const latest = entries
      .filter((entry) => entry.isDirectory() && entry.name.startsWith(APP_RESTORE_PREFIX))
      .map((entry) => entry.name)
      .sort()
      .at(-1);
    if (!latest) {
      throw new Error(`No agentsync app restore backups found in ${backupRoot}`);
    }
    return path.join(backupRoot, latest);
  }

  const requested = options.backup!;
  if (path.isAbsolute(requested)) {
    return path.resolve(requested);
  }

  const resolved = path.resolve(backupRoot, requested);
  if (!isPathInsideRoot(resolved, backupRoot)) {
    throw new Error(`Refusing to read backup outside agentsync backup directory: ${requested}`);
  }
  return resolved;
}

function buildRestoreItem(options: {
  codexHome: string;
  backupDir: string;
  relPath: string;
}): AppRollbackItem {
  const backupPath = path.resolve(options.backupDir, options.relPath);
  const targetPath = path.resolve(options.codexHome, options.relPath);
  assertInside(backupPath, options.backupDir, `backup file ${options.relPath}`);
  assertInside(targetPath, options.codexHome, `target file ${options.relPath}`);

  return {
    action: "restore-file",
    relPath: toPortablePath(options.relPath),
    backupPath,
    targetPath,
    reason: "file is present in the agentsync backup"
  };
}

function buildDeleteItem(options: { codexHome: string; relPath: string }): AppRollbackItem {
  const targetPath = path.resolve(options.codexHome, options.relPath);
  assertInside(targetPath, options.codexHome, `target file ${options.relPath}`);

  return {
    action: "delete-file",
    relPath: toPortablePath(options.relPath),
    targetPath,
    reason: "SQLite sidecar is absent from the backup and must not be reused"
  };
}

async function listBackedUpSessionFiles(backupDir: string): Promise<string[]> {
  const sessionsDir = path.join(backupDir, "sessions");
  if (!(await isDirectory(sessionsDir))) {
    return [];
  }

  const relPaths: string[] = [];
  await collectSessionFiles({
    root: sessionsDir,
    current: sessionsDir,
    output: relPaths
  });
  return relPaths.sort();
}

async function collectSessionFiles(options: {
  root: string;
  current: string;
  output: string[];
}): Promise<void> {
  const entries = await readdir(options.current, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(options.current, entry.name);
    if (entry.isDirectory()) {
      await collectSessionFiles({ ...options, current: fullPath });
      continue;
    }

    if (!entry.isFile() || path.extname(entry.name) !== ".jsonl") {
      continue;
    }

    const sessionRelPath = path.relative(options.root, fullPath);
    options.output.push(toPortablePath(path.join("sessions", sessionRelPath)));
  }
}

function assertInside(candidate: string, root: string, label: string): void {
  if (!isPathInsideRoot(candidate, root)) {
    throw new Error(`Refusing to restore ${label} outside expected directory`);
  }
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
      throw new Error("Close Codex App before running app rollback with --apply");
    }
    return;
  }

  if (process.platform === "darwin") {
    const result = await execa("pgrep", ["-x", "Codex"], { reject: false });
    if (result.stdout.trim()) {
      throw new Error("Close Codex App before running app rollback with --apply");
    }
  }
}

async function isDirectory(filePath: string): Promise<boolean> {
  try {
    return (await stat(filePath)).isDirectory();
  } catch {
    return false;
  }
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await access(filePath, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}
