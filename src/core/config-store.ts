import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { normalizeComparablePath } from "./path-utils.js";

export const projectConfigSchema = z.object({
  roots: z.array(z.string().min(1))
});

export const syncBackendSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("git"),
    path: z.string().min(1)
  }),
  z.object({
    type: z.literal("folder"),
    path: z.string().min(1)
  })
]);

export const configSchema = z.object({
  syncRepo: z.string().min(1).optional(),
  backend: syncBackendSchema.optional(),
  codexHome: z.string().min(1),
  projects: z.record(z.string().min(1), projectConfigSchema)
});

export type AppConfig = z.infer<typeof configSchema>;
export type SyncBackend = z.infer<typeof syncBackendSchema>;

export interface CreateDefaultConfigOptions {
  userHome?: string;
  syncRepo?: string;
  syncDir?: string;
  codexHome?: string;
}

export function getDefaultHome(userHome = os.homedir()): string {
  return path.join(userHome, ".agentsync");
}

export function getDefaultConfigPath(userHome = os.homedir()): string {
  return path.join(getDefaultHome(userHome), "config.json");
}

export function createDefaultConfig(options: CreateDefaultConfigOptions = {}): AppConfig {
  const userHome = options.userHome ?? os.homedir();
  const backend: SyncBackend =
    options.syncDir !== undefined
      ? { type: "folder", path: options.syncDir }
      : { type: "git", path: options.syncRepo ?? path.join(userHome, "agentsync-sync") };

  return normalizeConfig({
    syncRepo: backend.type === "git" ? backend.path : undefined,
    backend,
    codexHome: options.codexHome ?? path.join(userHome, ".codex"),
    projects: {}
  });
}

export async function loadConfig(configPath: string): Promise<AppConfig> {
  const content = await readFile(configPath, "utf8");
  return normalizeConfig(configSchema.parse(JSON.parse(content)));
}

export async function saveConfig(
  configPath: string,
  config: AppConfig
): Promise<void> {
  const parsed = normalizeConfig(configSchema.parse(config));
  await mkdir(path.dirname(configPath), { recursive: true });
  await writeFile(configPath, `${JSON.stringify(parsed, null, 2)}\n`);
}

export function addProjectToConfig(
  config: AppConfig,
  projectSlug: string,
  root: string
): AppConfig {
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

export function getSyncBackend(config: AppConfig): SyncBackend {
  if (config.backend) {
    return config.backend;
  }

  if (config.syncRepo) {
    return { type: "git", path: config.syncRepo };
  }

  throw new Error("agentsync config is missing a sync backend");
}

export function getSyncRoot(config: AppConfig): string {
  return getSyncBackend(config).path;
}

export function isGitBackend(config: AppConfig): boolean {
  return getSyncBackend(config).type === "git";
}

function normalizeConfig(config: AppConfig): AppConfig {
  const backend = config.backend ?? (config.syncRepo ? { type: "git" as const, path: config.syncRepo } : undefined);
  if (!backend) {
    throw new Error("agentsync config is missing a sync backend");
  }

  return {
    ...config,
    syncRepo: backend.type === "git" ? backend.path : config.syncRepo,
    backend
  };
}
