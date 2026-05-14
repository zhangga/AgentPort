import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execa } from "execa";
import { describe, expect, it } from "vitest";
import { runCli } from "../../src/cli.js";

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

describe("Git-backed sync", () => {
  it("pushes from one fake CODEX_HOME and pulls into another through a bare remote", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "agentsync-git-e2e-"));
    const remote = path.join(root, "remote.git");
    const sourceSync = path.join(root, "source-sync");
    const targetSync = path.join(root, "target-sync");
    const sourceHome = path.join(root, "source-codex");
    const targetHome = path.join(root, "target-codex");
    const sourceConfig = path.join(root, "source-config.json");
    const targetConfig = path.join(root, "target-config.json");
    const sourceState = path.join(root, "source-state.json");
    const targetState = path.join(root, "target-state.json");

    await execa("git", ["init", "--bare", remote]);
    await execa("git", ["clone", remote, sourceSync]);
    await execa("git", ["config", "user.name", "AgentSync Test"], { cwd: sourceSync });
    await execa("git", ["config", "user.email", "agentsync@example.test"], { cwd: sourceSync });

    const sourceSession = path.join(sourceHome, "sessions", "2026", "05", "14", "rollout.jsonl");
    await mkdir(path.dirname(sourceSession), { recursive: true });
    await writeFile(sourceSession, `${sessionLine("session-git", "C:\\work\\github\\agentsync")}\n`);

    await runCli([
      "init",
      "--config",
      sourceConfig,
      "--sync-repo",
      sourceSync,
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
      "source"
    ]);

    await execa("git", ["clone", remote, targetSync]);
    await runCli([
      "init",
      "--config",
      targetConfig,
      "--sync-repo",
      targetSync,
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
      targetState
    ]);

    await expect(
      readFile(path.join(targetHome, "sessions", "2026", "05", "14", "rollout.jsonl"), "utf8")
    ).resolves.toContain("session-git");
  });
});
