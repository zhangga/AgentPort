import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { normalizeComparablePath } from "./path-utils.js";

export const projectConfigSchema = z.object({
  roots: z.array(z.string().min(1))
});

export const agentSyncConfigSchema = z.object({
  syncRepo: z.string().min(1),
  codexHome: z.string().min(1),
  projects: z.record(z.string().min(1), projectConfigSchema)
});

export type AgentSyncConfig = z.infer<typeof agentSyncConfigSchema>;

export interface CreateDefaultConfigOptions {
  userHome?: string;
  syncRepo?: string;
  codexHome?: string;
}

export function getDefaultAgentSyncHome(userHome = os.homedir()): string {
  return path.join(userHome, ".agentsync");
}

export function getDefaultConfigPath(userHome = os.homedir()): string {
  return path.join(getDefaultAgentSyncHome(userHome), "config.json");
}

export function createDefaultConfig(options: CreateDefaultConfigOptions = {}): AgentSyncConfig {
  const userHome = options.userHome ?? os.homedir();

  return {
    syncRepo: options.syncRepo ?? path.join(userHome, "agentsync-sync"),
    codexHome: options.codexHome ?? path.join(userHome, ".codex"),
    projects: {}
  };
}

export async function loadConfig(configPath: string): Promise<AgentSyncConfig> {
  const content = await readFile(configPath, "utf8");
  return agentSyncConfigSchema.parse(JSON.parse(content));
}

export async function saveConfig(
  configPath: string,
  config: AgentSyncConfig
): Promise<void> {
  const parsed = agentSyncConfigSchema.parse(config);
  await mkdir(path.dirname(configPath), { recursive: true });
  await writeFile(configPath, `${JSON.stringify(parsed, null, 2)}\n`);
}

export function addProjectToConfig(
  config: AgentSyncConfig,
  projectSlug: string,
  root: string
): AgentSyncConfig {
  const cleanedRoot = trimTrailingSeparators(root);
  const existingProject = config.projects[projectSlug] ?? { roots: [] };
  const existingRoots = existingProject.roots;
  const normalizedRoot = normalizeComparablePath(cleanedRoot);
  const hasRoot = existingRoots.some(
    (existingRoot) => normalizeComparablePath(existingRoot) === normalizedRoot
  );

  return {
    ...config,
    projects: {
      ...config.projects,
      [projectSlug]: {
        roots: hasRoot ? existingRoots : [...existingRoots, cleanedRoot]
      }
    }
  };
}

function trimTrailingSeparators(value: string): string {
  return value.replace(/[\\/]+$/, "");
}
