import { stat } from "node:fs/promises";
import path from "node:path";
import { sha256File } from "./hash.js";
import { toPortablePath } from "./path-utils.js";

export interface ManifestInputSession {
  id: string;
  relPath: string;
  sourcePath?: string;
  cwd: string;
  updatedAt: string;
  cliVersion?: string;
  source?: string;
  title?: string;
}

export interface ProjectManifestSession {
  id: string;
  relPath: string;
  sha256: string;
  size: number;
  updatedAt: string;
  cwd: string;
  cliVersion?: string;
  source?: string;
  title?: string;
}

export interface ProjectManifest {
  schemaVersion: 1;
  projectSlug: string;
  generatedAt: string;
  machineId: string;
  sessions: ProjectManifestSession[];
}

export interface BuildProjectManifestOptions {
  projectSlug: string;
  projectDir: string;
  sessions: ManifestInputSession[];
  machineId: string;
  now?: Date;
}

export async function buildProjectManifest(
  options: BuildProjectManifestOptions
): Promise<ProjectManifest> {
  const sessions: ProjectManifestSession[] = [];

  for (const session of options.sessions) {
    const filePath = session.sourcePath ?? path.join(options.projectDir, session.relPath);
    const fileStat = await stat(filePath);

    sessions.push({
      id: session.id,
      relPath: toPortablePath(session.relPath),
      sha256: await sha256File(filePath),
      size: fileStat.size,
      updatedAt: session.updatedAt,
      cwd: session.cwd,
      cliVersion: session.cliVersion,
      source: session.source,
      title: session.title
    });
  }

  return {
    schemaVersion: 1,
    projectSlug: options.projectSlug,
    generatedAt: (options.now ?? new Date()).toISOString(),
    machineId: options.machineId,
    sessions: sessions.sort((left, right) => left.relPath.localeCompare(right.relPath))
  };
}
