import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseSessionMeta, scanProjectSessions } from "../../src/core/session-scanner.js";

const metaLine = JSON.stringify({
  timestamp: "2026-05-14T09:23:39.824Z",
  type: "session_meta",
  payload: {
    id: "019e25ca-8707-7f01-9046-a932185eae1b",
    timestamp: "2026-05-14T09:23:39.824Z",
    cwd: "C:\\work\\github\\agentsync",
    originator: "codex_cli",
    cli_version: "0.129.0",
    source: "tui"
  }
});

describe("session scanning", () => {
  it("parses Codex session metadata from the first JSONL line", () => {
    const meta = parseSessionMeta(`${metaLine}\n{"type":"event_msg"}`);

    expect(meta).toMatchObject({
      id: "019e25ca-8707-7f01-9046-a932185eae1b",
      cwd: "C:\\work\\github\\agentsync",
      cliVersion: "0.129.0",
      source: "tui"
    });
  });

  it("scans only sessions matching project roots or local state ownership", async () => {
    const home = await mkdtemp(path.join(tmpdir(), "agentsync-codex-"));
    const first = path.join(home, "sessions", "2026", "05", "14", "rollout-local.jsonl");
    const second = path.join(home, "sessions", "2026", "05", "15", "rollout-imported.jsonl");
    await mkdir(path.dirname(first), { recursive: true });
    await mkdir(path.dirname(second), { recursive: true });
    await writeFile(first, `${metaLine}\n{"type":"event_msg"}\n`);
    await writeFile(
      second,
      `${JSON.stringify({
        timestamp: "2026-05-15T00:00:00.000Z",
        type: "session_meta",
        payload: {
          id: "remote-session",
          timestamp: "2026-05-15T00:00:00.000Z",
          cwd: "/Users/other/work/agentsync"
        }
      })}\n`
    );

    const sessions = await scanProjectSessions({
      codexHome: home,
      projectSlug: "agentsync",
      roots: ["C:\\work\\github\\agentsync"],
      knownSessionIds: new Set(["remote-session"])
    });

    expect(sessions.map((session) => session.id).sort()).toEqual([
      "019e25ca-8707-7f01-9046-a932185eae1b",
      "remote-session"
    ]);
    await expect(readFile(first, "utf8")).resolves.toContain("event_msg");
  });
});
