#!/usr/bin/env node
import { constants } from "node:fs";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Command } from "commander";
import { execa } from "execa";
import {
  addProjectToConfig,
  createDefaultConfig,
  getDefaultConfigPath,
  loadConfig,
  saveConfig
} from "./core/config-store.js";
import { pullProjectSessions, pushProjectSessions, getProjectDir } from "./core/sync.js";
import { getKnownSessionIds, getDefaultStatePath, loadState, saveState } from "./core/state-store.js";
import { scanProjectSessions } from "./core/session-scanner.js";

export interface CliIO {
  stdout?: NodeJS.WritableStream;
  stderr?: NodeJS.WritableStream;
}

const GIT_ATTRIBUTES = `projects/*/sessions/**/*.jsonl -text merge=binary
projects/*/manifest.json text eol=lf
projects/*/project.json text eol=lf
*.json text eol=lf
`;

export async function runCli(args = process.argv.slice(2), io: CliIO = {}): Promise<void> {
  const program = new Command();
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;

  program
    .name("agentsync")
    .description("Project-scoped Codex session sync over a private Git repository.")
    .showHelpAfterError()
    .exitOverride()
    .configureOutput({
      writeOut: (value) => stdout.write(value),
      writeErr: (value) => stderr.write(value)
    });

  program
    .command("init")
    .description("Create AgentSync config and sync repository scaffold.")
    .option("--config <path>", "Path to AgentSync config file.", getDefaultConfigPath())
    .option("--sync-repo <path>", "Path to the private session sync repository.")
    .option("--codex-home <path>", "Path to Codex home.", path.join(process.env.USERPROFILE ?? process.env.HOME ?? "", ".codex"))
    .option("--skip-git", "Do not run git init for the sync repository.")
    .action(async (options: InitOptions) => {
      const config = createDefaultConfig({
        syncRepo: options.syncRepo,
        codexHome: options.codexHome
      });

      await saveConfig(options.config, config);
      await ensureSyncRepoScaffold(config.syncRepo, options.skipGit === true);
      stdout.write(`Initialized AgentSync config at ${options.config}\n`);
    });

  const project = program.command("project").description("Manage project registrations.");
  project
    .command("add")
    .argument("<slug>", "Project slug.")
    .requiredOption("--root <path>", "Local project root.")
    .option("--config <path>", "Path to AgentSync config file.", getDefaultConfigPath())
    .action(async (slug: string, options: ProjectAddOptions) => {
      const config = await loadConfig(options.config);
      const updated = addProjectToConfig(config, slug, options.root);
      await saveConfig(options.config, updated);
      stdout.write(`Registered project ${slug}\n`);
    });

  program
    .command("push")
    .description("Export project Codex sessions into the sync repository.")
    .requiredOption("--project <slug>", "Project slug.")
    .option("--config <path>", "Path to AgentSync config file.", getDefaultConfigPath())
    .option("--state <path>", "Path to AgentSync local state file.", getDefaultStatePath())
    .option("--machine-id <id>", "Machine identifier written to manifests.", os.hostname())
    .option("--no-git", "Do not commit or push Git changes.")
    .action(async (options: PushOptions) => {
      const config = await loadConfig(options.config);
      const state = await loadState(options.state);
      const result = await pushProjectSessions({
        config,
        state,
        projectSlug: options.project,
        machineId: options.machineId
      });

      await saveState(options.state, result.state);
      if (options.git !== false) {
        await gitCommitAndPush(config.syncRepo, `sync ${options.project} Codex sessions`);
      }
      stdout.write(`Pushed project ${options.project}: exported=${result.exported.length}\n`);
    });

  program
    .command("pull")
    .description("Import project Codex sessions from the sync repository.")
    .requiredOption("--project <slug>", "Project slug.")
    .option("--config <path>", "Path to AgentSync config file.", getDefaultConfigPath())
    .option("--state <path>", "Path to AgentSync local state file.", getDefaultStatePath())
    .option("--no-git", "Do not run git pull before importing.")
    .action(async (options: PullOptions) => {
      const config = await loadConfig(options.config);
      if (options.git !== false) {
        await execa("git", ["pull", "--ff-only"], { cwd: config.syncRepo });
      }

      const state = await loadState(options.state);
      const result = await pullProjectSessions({
        config,
        state,
        projectSlug: options.project
      });

      await saveState(options.state, result.state);
      stdout.write(
        `Pulled project ${options.project}: imported=${result.imported.length} skipped=${result.skipped.length} conflicts=${result.conflicts.length}\n`
      );
    });

  program
    .command("status")
    .description("Show project local and remote session counts.")
    .requiredOption("--project <slug>", "Project slug.")
    .option("--config <path>", "Path to AgentSync config file.", getDefaultConfigPath())
    .option("--state <path>", "Path to AgentSync local state file.", getDefaultStatePath())
    .action(async (options: StatusOptions) => {
      const config = await loadConfig(options.config);
      const project = config.projects[options.project];
      if (!project) {
        throw new Error(`Unknown project: ${options.project}`);
      }

      const state = await loadState(options.state);
      const localSessions = await scanProjectSessions({
        codexHome: config.codexHome,
        projectSlug: options.project,
        roots: project.roots,
        knownSessionIds: getKnownSessionIds(state, options.project)
      });
      const manifestPath = path.join(getProjectDir(config.syncRepo, options.project), "manifest.json");
      const remoteSessions = (await exists(manifestPath))
        ? (JSON.parse(await readFile(manifestPath, "utf8")) as { sessions?: unknown[] }).sessions?.length ?? 0
        : 0;

      stdout.write(
        `project=${options.project} localSessions=${localSessions.length} remoteSessions=${remoteSessions}\n`
      );
    });

  program
    .command("sync")
    .description("Pull then push project Codex sessions.")
    .requiredOption("--project <slug>", "Project slug.")
    .option("--config <path>", "Path to AgentSync config file.", getDefaultConfigPath())
    .option("--state <path>", "Path to AgentSync local state file.", getDefaultStatePath())
    .option("--machine-id <id>", "Machine identifier written to manifests.", os.hostname())
    .option("--no-git", "Do not run Git pull/commit/push.")
    .action(async (options: PushOptions & PullOptions) => {
      const config = await loadConfig(options.config);
      if (options.git !== false) {
        await execa("git", ["pull", "--ff-only"], { cwd: config.syncRepo });
      }

      let state = await loadState(options.state);
      const pulled = await pullProjectSessions({
        config,
        state,
        projectSlug: options.project
      });
      if (pulled.conflicts.length > 0) {
        await saveState(options.state, pulled.state);
        throw new Error(`Project ${options.project} has ${pulled.conflicts.length} session conflict(s)`);
      }

      state = pulled.state;
      const pushed = await pushProjectSessions({
        config,
        state,
        projectSlug: options.project,
        machineId: options.machineId
      });
      await saveState(options.state, pushed.state);

      if (options.git !== false) {
        await gitCommitAndPush(config.syncRepo, `sync ${options.project} Codex sessions`);
      }

      stdout.write(
        `Synced project ${options.project}: imported=${pulled.imported.length} exported=${pushed.exported.length}\n`
      );
    });

  program
    .command("resume")
    .description("Resume a project Codex session by id using the local project root.")
    .requiredOption("--project <slug>", "Project slug.")
    .option("--session <id>", "Session id to resume.")
    .option("--config <path>", "Path to AgentSync config file.", getDefaultConfigPath())
    .option("--dry-run", "Print the Codex command without executing it.")
    .action(async (options: ResumeOptions) => {
      const config = await loadConfig(options.config);
      const project = config.projects[options.project];
      if (!project) {
        throw new Error(`Unknown project: ${options.project}`);
      }

      const manifest = await readManifestForProject(config.syncRepo, options.project);
      const session =
        options.session !== undefined
          ? manifest.sessions.find((entry) => entry.id === options.session)
          : manifest.sessions.length === 1
            ? manifest.sessions[0]
            : undefined;

      if (!session) {
        throw new Error(
          options.session
            ? `Session not found in project ${options.project}: ${options.session}`
            : `Project ${options.project} has ${manifest.sessions.length} sessions; pass --session`
        );
      }

      const root = project.roots[0];
      if (!root) {
        throw new Error(`Project ${options.project} has no local roots`);
      }

      const commandArgs = ["resume", "--cd", root, session.id];
      if (options.dryRun) {
        stdout.write(`codex ${commandArgs.map(formatShellArg).join(" ")}\n`);
        return;
      }

      await execa("codex", commandArgs, { stdio: "inherit" });
    });

  program
    .command("doctor")
    .description("Check AgentSync config, state, and local paths.")
    .option("--config <path>", "Path to AgentSync config file.", getDefaultConfigPath())
    .option("--state <path>", "Path to AgentSync local state file.", getDefaultStatePath())
    .action(async (options: DoctorOptions) => {
      const config = await loadConfig(options.config);
      const state = await loadState(options.state);
      const syncRepoStatus = (await exists(config.syncRepo)) ? "ok" : "missing";
      const codexHomeStatus = (await exists(config.codexHome)) ? "ok" : "missing";

      stdout.write(
        `config=ok state=ok syncRepo=${syncRepoStatus} codexHome=${codexHomeStatus} projects=${Object.keys(config.projects).length} trackedSessions=${Object.keys(state.sessions).length}\n`
      );
    });

  await program.parseAsync(args, { from: "user" });
}

interface InitOptions {
  config: string;
  syncRepo?: string;
  codexHome?: string;
  skipGit?: boolean;
}

interface ProjectAddOptions {
  config: string;
  root: string;
}

interface PushOptions {
  config: string;
  state: string;
  project: string;
  machineId: string;
  git?: boolean;
}

interface PullOptions {
  config: string;
  state: string;
  project: string;
  git?: boolean;
}

interface StatusOptions {
  config: string;
  state: string;
  project: string;
}

interface ResumeOptions {
  config: string;
  project: string;
  session?: string;
  dryRun?: boolean;
}

interface DoctorOptions {
  config: string;
  state: string;
}

async function ensureSyncRepoScaffold(syncRepo: string, skipGit: boolean): Promise<void> {
  await mkdir(syncRepo, { recursive: true });
  await writeFile(path.join(syncRepo, ".gitattributes"), GIT_ATTRIBUTES);

  if (!skipGit) {
    await execa("git", ["init"], { cwd: syncRepo });
  }
}

async function gitCommitAndPush(syncRepo: string, message: string): Promise<void> {
  await execa("git", ["add", "."], { cwd: syncRepo });
  const diff = await execa("git", ["diff", "--cached", "--quiet"], {
    cwd: syncRepo,
    reject: false
  });

  if (diff.exitCode === 0) {
    return;
  }

  await execa("git", ["commit", "-m", message], { cwd: syncRepo });
  const remotes = await execa("git", ["remote"], { cwd: syncRepo });
  if (remotes.stdout.trim()) {
    await execa("git", ["push"], { cwd: syncRepo });
  }
}

async function readManifestForProject(
  syncRepo: string,
  projectSlug: string
): Promise<{ sessions: Array<{ id: string }> }> {
  const content = await readFile(
    path.join(getProjectDir(syncRepo, projectSlug), "manifest.json"),
    "utf8"
  );
  return JSON.parse(content) as { sessions: Array<{ id: string }> };
}

function formatShellArg(value: string): string {
  return /\s/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value;
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await access(filePath, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
const modulePath = fileURLToPath(import.meta.url);
if (invokedPath === modulePath) {
  runCli().catch((error: unknown) => {
    if (isSuccessfulCommanderExit(error)) {
      process.exitCode = 0;
      return;
    }

    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  });
}

function isSuccessfulCommanderExit(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "exitCode" in error &&
    (error as { exitCode?: unknown }).exitCode === 0
  );
}
