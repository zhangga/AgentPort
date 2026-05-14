import { constants } from "node:fs";
import { access, copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { AgentSyncConfig } from "./config-store.js";
import { mergeSessionIndexLines } from "./index-merger.js";
import { planSessionImport } from "./importer.js";
import {
  buildProjectManifest,
  type ProjectManifest,
  type ProjectManifestSession
} from "./manifest.js";
import { toPortablePath } from "./path-utils.js";
import { scanProjectSessions } from "./session-scanner.js";
import {
  getKnownSessionIds,
  recordSessionOwnership,
  type AgentSyncState
} from "./state-store.js";

export interface PushProjectSessionsOptions {
  config: AgentSyncConfig;
  state: AgentSyncState;
  projectSlug: string;
  machineId: string;
  now?: Date;
}

export interface PushProjectSessionsResult {
  manifest: ProjectManifest;
  state: AgentSyncState;
  exported: string[];
}

export interface PullProjectSessionsOptions {
  config: AgentSyncConfig;
  state: AgentSyncState;
  projectSlug: string;
}

export interface PullProjectSessionsResult {
  state: AgentSyncState;
  imported: string[];
  skipped: string[];
  conflicts: string[];
}

export async function pushProjectSessions(
  options: PushProjectSessionsOptions
): Promise<PushProjectSessionsResult> {
  const project = options.config.projects[options.projectSlug];
  if (!project) {
    throw new Error(`Unknown project: ${options.projectSlug}`);
  }

  const projectDir = getProjectDir(options.config.syncRepo, options.projectSlug);
  const sessions = await scanProjectSessions({
    codexHome: options.config.codexHome,
    projectSlug: options.projectSlug,
    roots: project.roots,
    knownSessionIds: getKnownSessionIds(options.state, options.projectSlug)
  });

  await mkdir(projectDir, { recursive: true });
  await writeProjectJson(projectDir, options.projectSlug);

  for (const session of sessions) {
    const targetPath = path.join(projectDir, session.relPath);
    await mkdir(path.dirname(targetPath), { recursive: true });
    await copyFile(session.sourcePath, targetPath);
  }

  const manifest = await buildProjectManifest({
    projectSlug: options.projectSlug,
    projectDir,
    machineId: options.machineId,
    now: options.now,
    sessions: sessions.map((session) => ({
      ...session,
      sourcePath: path.join(projectDir, session.relPath)
    }))
  });

  await writeFile(
    path.join(projectDir, "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`
  );

  let state = options.state;
  for (const session of manifest.sessions) {
    state = recordSessionOwnership(state, {
      projectSlug: options.projectSlug,
      sessionId: session.id,
      relPath: session.relPath,
      sha256: session.sha256,
      updatedAt: session.updatedAt
    });
  }

  return {
    manifest,
    state,
    exported: manifest.sessions.map((session) => session.id)
  };
}

export async function pullProjectSessions(
  options: PullProjectSessionsOptions
): Promise<PullProjectSessionsResult> {
  const project = options.config.projects[options.projectSlug];
  if (!project) {
    throw new Error(`Unknown project: ${options.projectSlug}`);
  }

  const projectDir = getProjectDir(options.config.syncRepo, options.projectSlug);
  const manifest = await readProjectManifest(projectDir);
  const imported: string[] = [];
  const skipped: string[] = [];
  const conflicts: string[] = [];
  let state = options.state;

  for (const session of manifest.sessions) {
    const remotePath = path.join(projectDir, session.relPath);
    const localPath = path.join(options.config.codexHome, session.relPath);
    const plan = await planSessionImport({ remotePath, localPath });

    if (plan.action === "conflict") {
      conflicts.push(session.id);
      continue;
    }

    if (plan.action === "copy") {
      await mkdir(path.dirname(localPath), { recursive: true });
      await copyFile(remotePath, localPath);
      imported.push(session.id);
    } else {
      skipped.push(session.id);
    }

    state = recordSessionOwnership(state, {
      projectSlug: options.projectSlug,
      sessionId: session.id,
      relPath: session.relPath,
      sha256: session.sha256,
      updatedAt: session.updatedAt
    });
  }

  await updateSessionIndex(options.config.codexHome, manifest.sessions);

  return { state, imported, skipped, conflicts };
}

export function getProjectDir(syncRepo: string, projectSlug: string): string {
  return path.join(syncRepo, "projects", projectSlug);
}

async function writeProjectJson(projectDir: string, projectSlug: string): Promise<void> {
  await writeFile(
    path.join(projectDir, "project.json"),
    `${JSON.stringify({ schemaVersion: 1, projectSlug }, null, 2)}\n`
  );
}

async function readProjectManifest(projectDir: string): Promise<ProjectManifest> {
  const content = await readFile(path.join(projectDir, "manifest.json"), "utf8");
  return JSON.parse(content) as ProjectManifest;
}

async function updateSessionIndex(
  codexHome: string,
  sessions: ProjectManifestSession[]
): Promise<void> {
  const indexPath = path.join(codexHome, "session_index.jsonl");
  const existingLines = (await exists(indexPath))
    ? (await readFile(indexPath, "utf8")).split(/\r?\n/)
    : [];
  const importedLines = sessions.map((session) =>
    JSON.stringify({
      id: session.id,
      thread_name: session.id,
      updated_at: session.updatedAt
    })
  );
  const merged = mergeSessionIndexLines([...existingLines, ...importedLines]);

  await mkdir(codexHome, { recursive: true });
  await writeFile(
    indexPath,
    `${merged.map((entry) => JSON.stringify(entry)).join("\n")}\n`
  );
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await access(toPortablePath(filePath), constants.F_OK);
    return true;
  } catch {
    return false;
  }
}
