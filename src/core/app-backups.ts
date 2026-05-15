import { constants } from "node:fs";
import { access, readdir, stat } from "node:fs/promises";
import path from "node:path";
import type { AppConfig } from "./config-store.js";
import { toPortablePath } from "./path-utils.js";

export interface ListAppBackupsOptions {
  config: AppConfig;
}

export interface AppBackupSummary {
  name: string;
  path: string;
  restoreFileCount: number;
  sessionFileCount: number;
}

export const APP_BACKUP_DIR_NAME = "agentsync-backups";
export const APP_RESTORE_BACKUP_PREFIX = "app-restore-";

const RESTORABLE_TOP_LEVEL_FILES = [
  "state_5.sqlite",
  "state_5.sqlite-wal",
  "state_5.sqlite-shm",
  "session_index.jsonl"
] as const;

export async function listAppBackups(
  options: ListAppBackupsOptions
): Promise<AppBackupSummary[]> {
  const backupRoot = getAppBackupRoot(options.config.codexHome);
  if (!(await isDirectory(backupRoot))) {
    return [];
  }

  const entries = await readdir(backupRoot, { withFileTypes: true });
  const backups: AppBackupSummary[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory() || !isAppRestoreBackupName(entry.name)) {
      continue;
    }

    const backupPath = path.join(backupRoot, entry.name);
    if (!(await exists(path.join(backupPath, "state_5.sqlite")))) {
      continue;
    }

    const topLevelFileCount = await countRestorableTopLevelFiles(backupPath);
    const sessionFileCount = (await listBackedUpSessionFiles(backupPath)).length;
    backups.push({
      name: entry.name,
      path: backupPath,
      restoreFileCount: topLevelFileCount + sessionFileCount,
      sessionFileCount
    });
  }

  return backups.sort((left, right) => right.name.localeCompare(left.name));
}

export function getAppBackupRoot(codexHome: string): string {
  return path.join(codexHome, APP_BACKUP_DIR_NAME);
}

export function isAppRestoreBackupName(name: string): boolean {
  return name.startsWith(APP_RESTORE_BACKUP_PREFIX);
}

export async function listBackedUpSessionFiles(backupDir: string): Promise<string[]> {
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

async function countRestorableTopLevelFiles(backupDir: string): Promise<number> {
  let count = 0;
  for (const relPath of RESTORABLE_TOP_LEVEL_FILES) {
    if (await exists(path.join(backupDir, relPath))) {
      count += 1;
    }
  }
  return count;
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
