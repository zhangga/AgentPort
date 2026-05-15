#!/usr/bin/env node
import { constants, realpathSync } from "node:fs";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Command } from "commander";
import { execa } from "execa";
import { listAppBackups, type AppBackupSummary } from "./core/app-backups.js";
import { rollbackAppBackup, type AppRollbackItem } from "./core/app-rollback.js";
import { restoreAppSessions, type AppRestoreItem } from "./core/app-restore.js";
import {
  addProjectToConfig,
  createDefaultConfig,
  getDefaultConfigPath,
  getSyncBackend,
  getSyncRoot,
  isGitBackend,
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
    .description("Project-scoped Codex session sync over a folder or Git backend.")
    .showHelpAfterError()
    .exitOverride()
    .configureOutput({
      writeOut: (value) => stdout.write(value),
      writeErr: (value) => stderr.write(value)
    });

  program
    .command("init")
    .description("Create agentsync config and sync repository scaffold.")
    .option("--config <path>", "Path to agentsync config file.", getDefaultConfigPath())
    .option("--sync-repo <path>", "Path to the private session sync repository.")
    .option("--sync-dir <path>", "Path to a cloud-synced folder backend.")
    .option("--codex-home <path>", "Path to Codex home.", path.join(process.env.USERPROFILE ?? process.env.HOME ?? "", ".codex"))
    .option("--skip-git", "Do not run git init for the sync repository.")
    .action(async (options: InitOptions) => {
      if (options.syncRepo && options.syncDir) {
        throw new Error("Pass only one of --sync-repo or --sync-dir");
      }

      const config = createDefaultConfig({
        syncRepo: options.syncRepo,
        syncDir: options.syncDir,
        codexHome: options.codexHome
      });

      await saveConfig(options.config, config);
      await ensureSyncStorageScaffold(config, options.skipGit === true);
      stdout.write(`Initialized agentsync config at ${options.config}\n`);
    });

  const project = program.command("project").description("Manage project registrations.");
  project
    .command("add")
    .argument("<slug>", "Project slug.")
    .requiredOption("--root <path>", "Local project root.")
    .option("--config <path>", "Path to agentsync config file.", getDefaultConfigPath())
    .action(async (slug: string, options: ProjectAddOptions) => {
      const config = await loadConfigOrGuide(options.config);
      const updated = addProjectToConfig(config, slug, options.root);
      await saveConfig(options.config, updated);
      stdout.write(`Registered project ${slug}\n`);
    });

  const app = program.command("app").description("Manage Codex App local integration.");
  app
    .command("backups")
    .description("List agentsync Codex App restore backups.")
    .option("--config <path>", "Path to agentsync config file.", getDefaultConfigPath())
    .action(async (options: AppBackupsOptions) => {
      const config = await loadConfigOrGuide(options.config);
      const backups = await listAppBackups({ config });
      stdout.write(formatAppBackupsResult(backups));
    });

  app
    .command("restore")
    .description("Restore synced project sessions into the local Codex App thread list.")
    .requiredOption("--project <slug>", "Project slug.")
    .option("--session <id>", "Only restore one session id.")
    .option("--config <path>", "Path to agentsync config file.", getDefaultConfigPath())
    .option("--state <path>", "Path to agentsync local state file.", getDefaultStatePath())
    .option("--app-state <path>", "Path to Codex App state_5.sqlite.")
    .option("--apply", "Write Codex App state. Defaults to dry-run preview.")
    .action(async (options: AppRestoreOptions) => {
      const config = await loadConfigOrGuide(options.config);
      const state = await loadState(options.state);
      const result = await restoreAppSessions({
        config,
        state,
        projectSlug: options.project,
        sessionId: options.session,
        dbPath: options.appState,
        apply: options.apply === true
      });

      stdout.write(formatAppRestoreResult(result));
    });

  app
    .command("rollback")
    .description("Restore Codex App files from an agentsync app restore backup.")
    .option("--latest", "Use the latest app-restore backup.")
    .option("--backup <path>", "Backup directory path or backup directory name.")
    .option("--config <path>", "Path to agentsync config file.", getDefaultConfigPath())
    .option("--apply", "Restore files from the backup. Defaults to dry-run preview.")
    .action(async (options: AppRollbackOptions) => {
      const config = await loadConfigOrGuide(options.config);
      const result = await rollbackAppBackup({
        config,
        latest: options.latest === true,
        backup: options.backup,
        apply: options.apply === true
      });

      stdout.write(formatAppRollbackResult(result));
    });

  program
    .command("push")
    .description("Export project Codex sessions into the sync repository.")
    .requiredOption("--project <slug>", "Project slug.")
    .option("--config <path>", "Path to agentsync config file.", getDefaultConfigPath())
    .option("--state <path>", "Path to agentsync local state file.", getDefaultStatePath())
    .option("--machine-id <id>", "Machine identifier written to manifests.", os.hostname())
    .option("--no-git", "Do not commit or push Git changes.")
    .action(async (options: PushOptions) => {
      const config = await loadConfigOrGuide(options.config);
      const state = await loadState(options.state);
      const result = await pushProjectSessions({
        config,
        state,
        projectSlug: options.project,
        machineId: options.machineId
      });

      await saveState(options.state, result.state);
      if (options.git !== false && isGitBackend(config)) {
        await gitCommitAndPush(getSyncRoot(config), `sync ${options.project} Codex sessions`);
      }
      stdout.write(`Pushed project ${options.project}: exported=${result.exported.length}\n`);
    });

  program
    .command("pull")
    .description("Import project Codex sessions from the sync repository.")
    .requiredOption("--project <slug>", "Project slug.")
    .option("--config <path>", "Path to agentsync config file.", getDefaultConfigPath())
    .option("--state <path>", "Path to agentsync local state file.", getDefaultStatePath())
    .option("--no-git", "Do not run git pull before importing.")
    .action(async (options: PullOptions) => {
      const config = await loadConfigOrGuide(options.config);
      if (options.git !== false && isGitBackend(config)) {
        await execa("git", ["pull", "--ff-only"], { cwd: getSyncRoot(config) });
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
    .option("--config <path>", "Path to agentsync config file.", getDefaultConfigPath())
    .option("--state <path>", "Path to agentsync local state file.", getDefaultStatePath())
    .action(async (options: StatusOptions) => {
      const config = await loadConfigOrGuide(options.config);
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
      const manifestPath = path.join(getProjectDir(getSyncRoot(config), options.project), "manifest.json");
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
    .option("--config <path>", "Path to agentsync config file.", getDefaultConfigPath())
    .option("--state <path>", "Path to agentsync local state file.", getDefaultStatePath())
    .option("--machine-id <id>", "Machine identifier written to manifests.", os.hostname())
    .option("--no-git", "Do not run Git pull/commit/push.")
    .action(async (options: PushOptions & PullOptions) => {
      const config = await loadConfigOrGuide(options.config);
      if (options.git !== false && isGitBackend(config)) {
        await execa("git", ["pull", "--ff-only"], { cwd: getSyncRoot(config) });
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

      if (options.git !== false && isGitBackend(config)) {
        await gitCommitAndPush(getSyncRoot(config), `sync ${options.project} Codex sessions`);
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
    .option("--config <path>", "Path to agentsync config file.", getDefaultConfigPath())
    .option("--dry-run", "Print the Codex command without executing it.")
    .action(async (options: ResumeOptions) => {
      const config = await loadConfigOrGuide(options.config);
      const project = config.projects[options.project];
      if (!project) {
        throw new Error(`Unknown project: ${options.project}`);
      }

      const manifest = await readManifestForProject(getSyncRoot(config), options.project);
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
    .description("Check agentsync config, state, and local paths.")
    .option("--config <path>", "Path to agentsync config file.", getDefaultConfigPath())
    .option("--state <path>", "Path to agentsync local state file.", getDefaultStatePath())
    .action(async (options: DoctorOptions) => {
      const config = await loadConfigOrGuide(options.config);
      const state = await loadState(options.state);
      const backend = getSyncBackend(config);
      const syncStatus = (await exists(backend.path)) ? "ok" : "missing";
      const syncStatusLabel = backend.type === "git" ? "syncRepo" : "syncDir";
      const codexHomeStatus = (await exists(config.codexHome)) ? "ok" : "missing";

      stdout.write(
        `config=ok state=ok backend=${backend.type} ${syncStatusLabel}=${syncStatus} codexHome=${codexHomeStatus} projects=${Object.keys(config.projects).length} trackedSessions=${Object.keys(state.sessions).length}\n`
      );
    });

  if (args.length === 0) {
    stdout.write(program.helpInformation());
    stdout.write(`\n${buildQuickStartGuide()}\n`);
    return;
  }

  await program.parseAsync(args, { from: "user" });
}

interface InitOptions {
  config: string;
  syncRepo?: string;
  syncDir?: string;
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

interface AppRestoreOptions {
  config: string;
  state: string;
  project: string;
  session?: string;
  appState?: string;
  apply?: boolean;
}

interface AppBackupsOptions {
  config: string;
}

interface AppRollbackOptions {
  config: string;
  latest?: boolean;
  backup?: string;
  apply?: boolean;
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

async function loadConfigOrGuide(configPath: string) {
  if (!(await exists(configPath))) {
    throw new Error(buildMissingConfigGuide(configPath));
  }

  return loadConfig(configPath);
}

function buildQuickStartGuide(): string {
  return [
    "Quick start:",
    "",
    "1. Choose a sync backend:",
    "",
    "   Cloud-synced folder:",
    "   agentsync init --sync-dir <local-cloud-folder>",
    "",
    "   Private Git repository:",
    "   git clone <private-sync-repo-url> <local-sync-repo>",
    "   agentsync init --sync-repo <local-sync-repo>",
    "",
    "2. Register this project:",
    "   agentsync project add <project-slug> --root <project-root>"
  ].join("\n");
}

function buildMissingConfigGuide(configPath: string): string {
  return [
    "agentsync is not configured yet.",
    "",
    `Expected config: ${configPath}`,
    "",
    buildQuickStartGuide()
  ].join("\n");
}

async function ensureSyncStorageScaffold(config: Awaited<ReturnType<typeof loadConfig>>, skipGit: boolean): Promise<void> {
  const backend = getSyncBackend(config);
  await mkdir(backend.path, { recursive: true });

  if (backend.type === "folder") {
    return;
  }

  await writeFile(path.join(backend.path, ".gitattributes"), GIT_ATTRIBUTES);

  if (!skipGit) {
    await execa("git", ["init"], { cwd: backend.path });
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

function formatAppRestoreResult(result: {
  projectSlug: string;
  applied: boolean;
  backupDir?: string;
  items: AppRestoreItem[];
}): string {
  const counts = countAppRestoreActions(result.items);
  const lines = [
    result.applied
      ? `Restored Codex App sessions for ${result.projectSlug}: ${formatAppRestoreCounts(counts)}`
      : `App restore plan for ${result.projectSlug}: ${formatAppRestoreCounts(counts)}`
  ];

  const interestingItems = result.items.filter((item) => item.action !== "noop");
  for (const item of interestingItems) {
    lines.push(formatAppRestoreItem(item));
  }

  if (result.backupDir) {
    lines.push(`Backup: ${result.backupDir}`);
  }

  if (!result.applied) {
    lines.push("Pass --apply to write Codex App state.");
  }

  return `${lines.join("\n")}\n`;
}

function countAppRestoreActions(items: AppRestoreItem[]): Record<AppRestoreItem["action"], number> {
  return {
    "insert-thread": items.filter((item) => item.action === "insert-thread").length,
    "update-cwd": items.filter((item) => item.action === "update-cwd").length,
    "update-session-meta": items.filter((item) => item.action === "update-session-meta").length,
    "update-title": items.filter((item) => item.action === "update-title").length,
    noop: items.filter((item) => item.action === "noop").length,
    "missing-session-file": items.filter((item) => item.action === "missing-session-file").length
  };
}

function formatAppRestoreCounts(counts: Record<AppRestoreItem["action"], number>): string {
  return [
    `insert-thread=${counts["insert-thread"]}`,
    `update-cwd=${counts["update-cwd"]}`,
    `update-session-meta=${counts["update-session-meta"]}`,
    `update-title=${counts["update-title"]}`,
    `noop=${counts.noop}`,
    `missing-session-file=${counts["missing-session-file"]}`
  ].join(" ");
}

function formatAppRestoreItem(item: AppRestoreItem): string {
  if (item.action === "update-session-meta") {
    return `- update-session-meta ${item.id}: ${item.transcriptCwd ?? "(missing)"} -> ${item.targetCwd}`;
  }
  if (item.action === "update-title") {
    return `- update-title ${item.id}: ${item.currentTitle ?? "(missing)"} -> ${item.title ?? "(missing)"}`;
  }
  if (item.action === "update-cwd") {
    return `- update-cwd ${item.id}: ${item.currentCwd ?? "(missing)"} -> ${item.targetCwd}`;
  }
  if (item.action === "insert-thread") {
    return `- insert-thread ${item.id}: ${item.targetCwd}`;
  }
  return `- missing-session-file ${item.id}: ${item.localPath}`;
}

function formatAppBackupsResult(backups: AppBackupSummary[]): string {
  if (backups.length === 0) {
    return "Codex App backups: 0\nNo agentsync app restore backups found.\n";
  }

  const lines = [`Codex App backups: ${backups.length}`];
  for (const backup of backups) {
    lines.push(
      `- ${backup.name} files=${backup.restoreFileCount} sessions=${backup.sessionFileCount} path=${backup.path}`
    );
  }
  lines.push("Use `agentsync app rollback --backup <name>` to restore one.");

  return `${lines.join("\n")}\n`;
}

function formatAppRollbackResult(result: {
  backupName: string;
  backupDir: string;
  applied: boolean;
  items: AppRollbackItem[];
}): string {
  const counts = countAppRollbackActions(result.items);
  const lines = [
    result.applied
      ? `Rolled back Codex App from ${result.backupName}: ${formatAppRollbackCounts(counts)}`
      : `App rollback plan from ${result.backupName}: ${formatAppRollbackCounts(counts)}`,
    `Backup: ${result.backupDir}`
  ];

  for (const item of result.items) {
    lines.push(formatAppRollbackItem(item));
  }

  if (!result.applied) {
    lines.push("Pass --apply to restore this backup.");
  }

  return `${lines.join("\n")}\n`;
}

function countAppRollbackActions(items: AppRollbackItem[]): Record<AppRollbackItem["action"], number> {
  return {
    "restore-file": items.filter((item) => item.action === "restore-file").length,
    "delete-file": items.filter((item) => item.action === "delete-file").length
  };
}

function formatAppRollbackCounts(counts: Record<AppRollbackItem["action"], number>): string {
  return `restore-file=${counts["restore-file"]} delete-file=${counts["delete-file"]}`;
}

function formatAppRollbackItem(item: AppRollbackItem): string {
  if (item.action === "delete-file") {
    return `- delete-file ${item.relPath}`;
  }
  return `- restore-file ${item.relPath}`;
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

const invokedPath = process.argv[1] ? resolveExecutablePath(process.argv[1]) : "";
const modulePath = resolveExecutablePath(fileURLToPath(import.meta.url));
if (sameExecutablePath(invokedPath, modulePath)) {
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

function resolveExecutablePath(filePath: string): string {
  const resolved = path.resolve(filePath);
  try {
    return realpathSync(resolved);
  } catch {
    return resolved;
  }
}

function sameExecutablePath(left: string, right: string): boolean {
  const normalizedLeft = path.normalize(left);
  const normalizedRight = path.normalize(right);
  return process.platform === "win32"
    ? normalizedLeft.toLowerCase() === normalizedRight.toLowerCase()
    : normalizedLeft === normalizedRight;
}

function isSuccessfulCommanderExit(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "exitCode" in error &&
    (error as { exitCode?: unknown }).exitCode === 0
  );
}
