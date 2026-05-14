import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { Writable } from "node:stream";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/core/config-store.js";
import { runCli } from "../src/cli.js";

function sessionLine(id: string, cwd: string): string {
  return JSON.stringify({
    timestamp: "2026-05-14T09:00:00.000Z",
    type: "session_meta",
    payload: {
      id,
      timestamp: "2026-05-14T09:00:00.000Z",
      cwd,
      cli_version: "0.129.0",
      source: "tui"
    }
  });
}

function captureOutput(): { stream: Writable; output: () => string } {
  let buffer = "";
  return {
    stream: new Writable({
      write(chunk, _encoding, callback) {
        buffer += chunk.toString();
        callback();
      }
    }),
    output: () => buffer
  };
}

describe("agentsync CLI", () => {
  it("prints quick start guidance when run without a command", async () => {
    const out = captureOutput();

    await runCli([], { stdout: out.stream });

    expect(out.output()).toContain("Quick start");
    expect(out.output()).toContain("agentsync init --sync-dir <local-cloud-folder>");
    expect(out.output()).toContain("agentsync init --sync-repo <local-sync-repo>");
    expect(out.output()).toContain("agentsync project add <project-slug> --root <project-root>");
  });

  it("guides first-time users when config is missing", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "agentsync-cli-missing-config-"));
    const configPath = path.join(root, ".agentsync", "config.json");

    await expect(
      runCli(["status", "--project", "agentsync", "--config", configPath])
    ).rejects.toThrow(/agentsync is not configured yet/);
    await expect(
      runCli(["status", "--project", "agentsync", "--config", configPath])
    ).rejects.toThrow(/agentsync init --sync-repo <local-sync-repo>/);
    await expect(
      runCli(["status", "--project", "agentsync", "--config", configPath])
    ).rejects.toThrow(/agentsync init --sync-dir <local-cloud-folder>/);
  });

  it("initializes config and sync repo scaffold", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "agentsync-cli-"));
    const configPath = path.join(root, ".agentsync", "config.json");
    const syncRepo = path.join(root, "sync");
    const codexHome = path.join(root, ".codex");
    const out = captureOutput();

    await runCli(
      [
        "init",
        "--config",
        configPath,
        "--sync-repo",
        syncRepo,
        "--codex-home",
        codexHome,
        "--skip-git"
      ],
      { stdout: out.stream }
    );

    await expect(loadConfig(configPath)).resolves.toMatchObject({
      syncRepo,
      codexHome,
      projects: {}
    });
    await expect(readFile(path.join(syncRepo, ".gitattributes"), "utf8")).resolves.toContain(
      "projects/*/sessions/**/*.jsonl -text merge=binary"
    );
    expect(out.output()).toContain("Initialized agentsync config");
    expect(out.output()).not.toContain(["Agent", "Port"].join(""));
  });

  it("registers a project root in config", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "agentsync-cli-project-"));
    const configPath = path.join(root, ".agentsync", "config.json");
    const syncRepo = path.join(root, "sync");
    const codexHome = path.join(root, ".codex");

    await runCli([
      "init",
      "--config",
      configPath,
      "--sync-repo",
      syncRepo,
      "--codex-home",
      codexHome,
      "--skip-git"
    ]);
    await runCli([
      "project",
      "add",
      "agentsync",
      "--root",
      "C:\\work\\github\\agentsync\\",
      "--config",
      configPath
    ]);

    await expect(loadConfig(configPath)).resolves.toMatchObject({
      projects: {
        agentsync: {
          roots: ["C:\\work\\github\\agentsync"]
        }
      }
    });
  });

  it("pushes, reports status, and pulls project sessions", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "agentsync-cli-sync-"));
    const syncRepo = path.join(root, "sync");
    const sourceHome = path.join(root, "source-codex");
    const targetHome = path.join(root, "target-codex");
    const sourceConfig = path.join(root, "source-config.json");
    const targetConfig = path.join(root, "target-config.json");
    const sourceState = path.join(root, "source-state.json");
    const targetState = path.join(root, "target-state.json");
    const sessionPath = path.join(sourceHome, "sessions", "2026", "05", "14", "rollout.jsonl");
    await mkdir(path.dirname(sessionPath), { recursive: true });
    await writeFile(sessionPath, `${sessionLine("session-cli", "C:\\work\\github\\agentsync")}\n`);

    await runCli([
      "init",
      "--config",
      sourceConfig,
      "--sync-repo",
      syncRepo,
      "--codex-home",
      sourceHome,
      "--skip-git"
    ]);
    await runCli([
      "project",
      "add",
      "agentsync",
      "--root",
      "C:\\work\\github\\agentsync",
      "--config",
      sourceConfig
    ]);
    await runCli([
      "push",
      "--project",
      "agentsync",
      "--config",
      sourceConfig,
      "--state",
      sourceState,
      "--machine-id",
      "source",
      "--no-git"
    ]);

    const statusOut = captureOutput();
    await runCli(
      ["status", "--project", "agentsync", "--config", sourceConfig, "--state", sourceState],
      { stdout: statusOut.stream }
    );
    expect(statusOut.output()).toContain("localSessions=1");
    expect(statusOut.output()).toContain("remoteSessions=1");

    await runCli([
      "init",
      "--config",
      targetConfig,
      "--sync-repo",
      syncRepo,
      "--codex-home",
      targetHome,
      "--skip-git"
    ]);
    await runCli([
      "project",
      "add",
      "agentsync",
      "--root",
      "/Users/admin/src/agentsync",
      "--config",
      targetConfig
    ]);
    await runCli([
      "pull",
      "--project",
      "agentsync",
      "--config",
      targetConfig,
      "--state",
      targetState,
      "--no-git"
    ]);

    await expect(
      readFile(path.join(targetHome, "sessions", "2026", "05", "14", "rollout.jsonl"), "utf8")
    ).resolves.toContain("session-cli");

    const resumeOut = captureOutput();
    await runCli(
      [
        "resume",
        "--project",
        "agentsync",
        "--session",
        "session-cli",
        "--config",
        targetConfig,
        "--dry-run"
      ],
      { stdout: resumeOut.stream }
    );
    expect(resumeOut.output()).toContain("codex resume --cd /Users/admin/src/agentsync session-cli");

    const doctorOut = captureOutput();
    await runCli(["doctor", "--config", targetConfig, "--state", targetState], {
      stdout: doctorOut.stream
    });
    expect(doctorOut.output()).toContain("config=ok");
    expect(doctorOut.output()).toContain("projects=1");
  });

  it("syncs project sessions through a folder backend without git", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "agentsync-cli-folder-"));
    const syncDir = path.join(root, "cloud-folder");
    const sourceHome = path.join(root, "source-codex");
    const targetHome = path.join(root, "target-codex");
    const sourceConfig = path.join(root, "source-config.json");
    const targetConfig = path.join(root, "target-config.json");
    const sourceState = path.join(root, "source-state.json");
    const targetState = path.join(root, "target-state.json");
    const sessionPath = path.join(sourceHome, "sessions", "2026", "05", "14", "folder.jsonl");
    await mkdir(path.dirname(sessionPath), { recursive: true });
    await writeFile(sessionPath, `${sessionLine("session-folder", "C:\\work\\github\\agentsync")}\n`);

    await runCli([
      "init",
      "--config",
      sourceConfig,
      "--sync-dir",
      syncDir,
      "--codex-home",
      sourceHome
    ]);
    await runCli([
      "project",
      "add",
      "agentsync",
      "--root",
      "C:\\work\\github\\agentsync",
      "--config",
      sourceConfig
    ]);
    await runCli([
      "push",
      "--project",
      "agentsync",
      "--config",
      sourceConfig,
      "--state",
      sourceState,
      "--machine-id",
      "source"
    ]);

    await runCli([
      "init",
      "--config",
      targetConfig,
      "--sync-dir",
      syncDir,
      "--codex-home",
      targetHome
    ]);
    await runCli([
      "project",
      "add",
      "agentsync",
      "--root",
      "/Users/admin/src/agentsync",
      "--config",
      targetConfig
    ]);
    await runCli([
      "pull",
      "--project",
      "agentsync",
      "--config",
      targetConfig,
      "--state",
      targetState
    ]);

    await expect(
      readFile(path.join(targetHome, "sessions", "2026", "05", "14", "folder.jsonl"), "utf8")
    ).resolves.toContain("session-folder");
  });
});
