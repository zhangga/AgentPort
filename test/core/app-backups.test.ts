import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { listAppBackups } from "../../src/core/app-backups.js";
import { createDefaultConfig } from "../../src/core/config-store.js";

describe("Codex App backup listing", () => {
  it("lists valid app restore backups from newest to oldest", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "agentsync-app-backups-"));
    const codexHome = path.join(root, ".codex");
    const backupRoot = path.join(codexHome, "agentsync-backups");
    const olderBackup = path.join(backupRoot, "app-restore-20260515-090000");
    const latestBackup = path.join(backupRoot, "app-restore-20260515-100000");
    const invalidBackup = path.join(backupRoot, "app-restore-20260515-110000");

    await mkdir(olderBackup, { recursive: true });
    await writeFile(path.join(olderBackup, "state_5.sqlite"), "older-db");

    await mkdir(path.join(latestBackup, "sessions", "2026", "05", "14"), { recursive: true });
    await writeFile(path.join(latestBackup, "state_5.sqlite"), "latest-db");
    await writeFile(path.join(latestBackup, "state_5.sqlite-wal"), "latest-wal");
    await writeFile(path.join(latestBackup, "session_index.jsonl"), "latest-index");
    await writeFile(
      path.join(latestBackup, "sessions", "2026", "05", "14", "rollout.jsonl"),
      "latest-session"
    );
    await writeFile(path.join(latestBackup, "auth.json"), "ignored");

    await mkdir(invalidBackup, { recursive: true });
    await writeFile(path.join(invalidBackup, "session_index.jsonl"), "missing-db");

    const config = createDefaultConfig({ syncDir: path.join(root, "sync"), codexHome, userHome: root });
    const backups = await listAppBackups({ config });

    expect(backups).toEqual([
      {
        name: "app-restore-20260515-100000",
        path: latestBackup,
        restoreFileCount: 4,
        sessionFileCount: 1
      },
      {
        name: "app-restore-20260515-090000",
        path: olderBackup,
        restoreFileCount: 1,
        sessionFileCount: 0
      }
    ]);
  });
});
