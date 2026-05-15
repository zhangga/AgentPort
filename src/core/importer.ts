import { constants } from "node:fs";
import { access, readFile, writeFile } from "node:fs/promises";
import { sha256File } from "./hash.js";
import {
  getSessionMetaCwd,
  normalizeSessionMetaCwdForComparison,
  replaceSessionMetaCwd
} from "./session-jsonl.js";

export type ImportAction = "copy" | "skip" | "conflict";

export interface ImportPlan {
  action: ImportAction;
  reason: string;
}

export interface PlanSessionImportOptions {
  remotePath: string;
  localPath: string;
}

export async function planSessionImport(
  options: PlanSessionImportOptions
): Promise<ImportPlan> {
  const localExists = await exists(options.localPath);
  if (!localExists) {
    return { action: "copy", reason: "local-missing" };
  }

  const [remoteHash, localHash] = await Promise.all([
    sha256File(options.remotePath),
    sha256File(options.localPath)
  ]);

  if (remoteHash === localHash) {
    return { action: "skip", reason: "same-hash" };
  }

  const [remoteContent, localContent] = await Promise.all([
    readFile(options.remotePath, "utf8"),
    readFile(options.localPath, "utf8")
  ]);

  if (remoteContent.startsWith(localContent)) {
    return { action: "copy", reason: "remote-fast-forward" };
  }

  if (localContent.startsWith(remoteContent)) {
    return { action: "skip", reason: "local-ahead" };
  }

  const remoteComparable = normalizeSessionMetaCwdForComparison(remoteContent);
  const localComparable = normalizeSessionMetaCwdForComparison(localContent);

  if (remoteComparable === localComparable) {
    return { action: "skip", reason: "same-session-content" };
  }

  if (remoteComparable.startsWith(localComparable)) {
    return { action: "copy", reason: "remote-fast-forward-preserve-local-cwd" };
  }

  if (localComparable.startsWith(remoteComparable)) {
    return { action: "skip", reason: "local-ahead" };
  }

  return { action: "conflict", reason: "diverged" };
}

export async function copySessionForImport(options: {
  remotePath: string;
  localPath: string;
  preserveLocalCwd: boolean;
}): Promise<void> {
  const remoteContent = await readFile(options.remotePath, "utf8");
  if (!options.preserveLocalCwd || !(await exists(options.localPath))) {
    await writeFile(options.localPath, remoteContent);
    return;
  }

  const localContent = await readFile(options.localPath, "utf8");
  const localCwd = getSessionMetaCwd(localContent);
  await writeFile(
    options.localPath,
    localCwd ? replaceSessionMetaCwd(remoteContent, localCwd) : remoteContent
  );
}

export function shouldPreserveLocalCwdOnImport(plan: ImportPlan): boolean {
  return plan.reason === "remote-fast-forward-preserve-local-cwd";
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await access(filePath, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}
