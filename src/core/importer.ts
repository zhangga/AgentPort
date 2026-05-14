import { constants } from "node:fs";
import { access, readFile } from "node:fs/promises";
import { sha256File } from "./hash.js";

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

  return { action: "conflict", reason: "diverged" };
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await access(filePath, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}
