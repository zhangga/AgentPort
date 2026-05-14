import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildProjectManifest } from "../../src/core/manifest.js";

describe("project manifest", () => {
  it("builds the authoritative manifest from session files", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "agentsync-manifest-"));
    const sessionPath = path.join(root, "sessions", "2026", "05", "14", "rollout.jsonl");
    await mkdir(path.dirname(sessionPath), { recursive: true });
    await writeFile(sessionPath, "hello\n");

    const manifest = await buildProjectManifest({
      projectSlug: "agentsync",
      projectDir: root,
      sessions: [
        {
          id: "session-1",
          relPath: "sessions/2026/05/14/rollout.jsonl",
          sourcePath: sessionPath,
          cwd: "C:\\work\\github\\agentsync",
          updatedAt: "2026-05-14T09:23:39.824Z",
          cliVersion: "0.129.0"
        }
      ],
      machineId: "machine-a",
      now: new Date("2026-05-14T10:00:00.000Z")
    });

    expect(manifest).toMatchObject({
      schemaVersion: 1,
      projectSlug: "agentsync",
      generatedAt: "2026-05-14T10:00:00.000Z",
      machineId: "machine-a",
      sessions: [
        {
          id: "session-1",
          relPath: "sessions/2026/05/14/rollout.jsonl",
          size: 6,
          updatedAt: "2026-05-14T09:23:39.824Z"
        }
      ]
    });
    expect(manifest.sessions[0]?.sha256).toHaveLength(64);
  });
});
