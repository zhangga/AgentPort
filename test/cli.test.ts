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
    expect(out.output()).toContain("Initialized AgentSync config");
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
});
