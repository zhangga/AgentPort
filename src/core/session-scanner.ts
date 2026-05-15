import { readFile } from "node:fs/promises";
import path from "node:path";
import fg from "fast-glob";
import type { CodexAppThreadMetadata } from "./app-state.js";
import { isPathInsideRoot, toPortablePath } from "./path-utils.js";

export interface SessionMeta {
  id: string;
  cwd: string;
  timestamp?: string;
  cliVersion?: string;
  source?: string;
}

export interface ScannedSession extends SessionMeta {
  relPath: string;
  sourcePath: string;
  updatedAt: string;
  title?: string;
}

export interface ScanProjectSessionsOptions {
  codexHome: string;
  projectSlug: string;
  roots: string[];
  knownSessionIds?: Set<string>;
  appThreadMetadata?: Map<string, CodexAppThreadMetadata>;
}

interface JsonLine {
  timestamp?: string;
  type?: string;
  payload?: {
    id?: string;
    cwd?: string;
    timestamp?: string;
    cli_version?: string;
    source?: string;
  };
}

export function parseSessionMeta(content: string): SessionMeta {
  const firstLine = content.split(/\r?\n/, 1)[0];
  if (!firstLine) {
    throw new Error("Session file is empty");
  }

  const parsed = JSON.parse(firstLine) as JsonLine;
  if (parsed.type !== "session_meta" || !parsed.payload?.id || !parsed.payload.cwd) {
    throw new Error("First JSONL line is not a Codex session_meta record");
  }

  return {
    id: parsed.payload.id,
    cwd: parsed.payload.cwd,
    timestamp: parsed.payload.timestamp ?? parsed.timestamp,
    cliVersion: parsed.payload.cli_version,
    source: parsed.payload.source
  };
}

export async function scanProjectSessions(
  options: ScanProjectSessionsOptions
): Promise<ScannedSession[]> {
  const entries = await fg("sessions/**/*.jsonl", {
    cwd: options.codexHome,
    onlyFiles: true,
    dot: true,
    unique: true
  });

  const sessions: ScannedSession[] = [];
  for (const entry of entries) {
    const sourcePath = path.join(options.codexHome, entry);
    const content = await readFile(sourcePath, "utf8");
    const meta = parseSessionMeta(content);
    const appMetadata = options.appThreadMetadata?.get(meta.id);
    if (appMetadata?.archived) {
      continue;
    }

    const belongsToProject =
      options.roots.some((root) => isPathInsideRoot(meta.cwd, root)) ||
      options.knownSessionIds?.has(meta.id) === true;

    if (!belongsToProject) {
      continue;
    }

    sessions.push({
      ...meta,
      relPath: toPortablePath(entry),
      sourcePath,
      updatedAt: meta.timestamp ?? new Date(0).toISOString(),
      title: appMetadata?.title
    });
  }

  return sessions.sort((left, right) => left.relPath.localeCompare(right.relPath));
}
