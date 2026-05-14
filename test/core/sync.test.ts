import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createDefaultConfig } from "../../src/core/config-store.js";
import { createEmptyState, getKnownSessionIds } from "../../src/core/state-store.js";
import { pullProjectSessions, pushProjectSessions } from "../../src/core/sync.js";

function sessionLine(id: string, cwd: string, timestamp: string): string {
  return JSON.stringify({
    timestamp,
    type: "session_meta",
    payload: {
      id,
      timestamp,
      cwd,
      cli_version: "0.129.0",
      source: "tui"
    }
  });
}

describe("project session sync", () => {
  it("pushes only matching Codex sessions and pulls them into another machine", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "agentsync-sync-"));
    const syncRepo = path.join(root, "sync-repo");
    const machineAHome = path.join(root, "machine-a");
    const machineBHome = path.join(root, "machine-b");
    const machineASession = path.join(
      machineAHome,
      "sessions",
      "2026",
      "05",
      "14",
      "rollout-a.jsonl"
    );
    const unrelatedSession = path.join(
      machineAHome,
      "sessions",
      "2026",
      "05",
      "14",
      "rollout-other.jsonl"
    );

    await mkdir(path.dirname(machineASession), { recursive: true });
    await writeFile(
      machineASession,
      `${sessionLine("session-a", "C:\\work\\github\\agentsync", "2026-05-14T09:00:00.000Z")}\n{"type":"event_msg"}\n`
    );
    await writeFile(
      unrelatedSession,
      `${sessionLine("other", "C:\\work\\github\\Other", "2026-05-14T09:00:00.000Z")}\n`
    );
    await writeFile(path.join(machineAHome, "auth.json"), "secret");

    const machineAConfig = createDefaultConfig({
      syncRepo,
      codexHome: machineAHome,
      userHome: root
    });
    machineAConfig.projects.agentsync = { roots: ["C:\\work\\github\\agentsync"] };

    const pushed = await pushProjectSessions({
      config: machineAConfig,
      state: createEmptyState(),
      projectSlug: "agentsync",
      machineId: "machine-a",
      now: new Date("2026-05-14T10:00:00.000Z")
    });

    expect(pushed.manifest.sessions.map((session) => session.id)).toEqual(["session-a"]);
    await expect(
      readFile(
        path.join(syncRepo, "projects", "agentsync", "sessions", "2026", "05", "14", "rollout-a.jsonl"),
        "utf8"
      )
    ).resolves.toContain("session-a");
    await expect(
      readFile(path.join(syncRepo, "projects", "agentsync", "auth.json"), "utf8")
    ).rejects.toThrow();

    const machineBConfig = createDefaultConfig({
      syncRepo,
      codexHome: machineBHome,
      userHome: root
    });
    machineBConfig.projects.agentsync = { roots: ["/Users/admin/src/agentsync"] };

    const pulled = await pullProjectSessions({
      config: machineBConfig,
      state: createEmptyState(),
      projectSlug: "agentsync"
    });

    expect(pulled.imported).toEqual(["session-a"]);
    expect(pulled.conflicts).toEqual([]);
    expect(getKnownSessionIds(pulled.state, "agentsync")).toEqual(new Set(["session-a"]));
    await expect(readFile(path.join(machineBHome, "session_index.jsonl"), "utf8")).resolves.toContain(
      "session-a"
    );
  });
});
