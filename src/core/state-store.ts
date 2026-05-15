import { constants } from "node:fs";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";

export const sessionOwnershipSchema = z.object({
  projectSlug: z.string().min(1),
  relPath: z.string().min(1),
  sha256: z.string().length(64),
  updatedAt: z.string().optional(),
  title: z.string().min(1).optional()
});

export const stateSchema = z.object({
  schemaVersion: z.literal(1),
  sessions: z.record(z.string().min(1), sessionOwnershipSchema)
});

export type AppState = z.infer<typeof stateSchema>;

export interface RecordSessionOwnershipInput {
  projectSlug: string;
  sessionId: string;
  relPath: string;
  sha256: string;
  updatedAt?: string;
  title?: string;
}

export function getDefaultStatePath(userHome = os.homedir()): string {
  return path.join(userHome, ".agentsync", "state.json");
}

export function createEmptyState(): AppState {
  return {
    schemaVersion: 1,
    sessions: {}
  };
}

export async function loadState(statePath: string): Promise<AppState> {
  if (!(await exists(statePath))) {
    return createEmptyState();
  }

  const content = await readFile(statePath, "utf8");
  return stateSchema.parse(JSON.parse(content));
}

export async function saveState(statePath: string, state: AppState): Promise<void> {
  const parsed = stateSchema.parse(state);
  await mkdir(path.dirname(statePath), { recursive: true });
  await writeFile(statePath, `${JSON.stringify(parsed, null, 2)}\n`);
}

export function recordSessionOwnership(
  state: AppState,
  input: RecordSessionOwnershipInput
): AppState {
  return {
    ...state,
    sessions: {
      ...state.sessions,
      [input.sessionId]: {
        projectSlug: input.projectSlug,
        relPath: input.relPath,
        sha256: input.sha256,
        updatedAt: input.updatedAt,
        title: input.title
      }
    }
  };
}

export function getKnownSessionIds(state: AppState, projectSlug: string): Set<string> {
  return new Set(
    Object.entries(state.sessions)
      .filter(([, ownership]) => ownership.projectSlug === projectSlug)
      .map(([sessionId]) => sessionId)
  );
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await access(filePath, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}
