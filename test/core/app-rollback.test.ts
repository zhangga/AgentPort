import { constants } from "node:fs";
import { access, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { planAppRollback, rollbackAppBackup } from "../../src/core/app-rollback.js";
import { createDefaultConfig } from "../../src/core/config-store.js";

async function exists(filePath: string): Promise<boolean> {
  try {
    await access(filePath, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

describe("Codex App backup rollback", () => {
  it("previews and applies the latest agentsync backup without widening restore scope", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "agentsync-app-rollback-"));
    const codexHome = path.join(root, ".codex");
    const backupRoot = path.join(codexHome, "agentsync-backups");
    const olderBackup = path.join(backupRoot, "app-restore-20260515-090000");
    const latestBackup = path.join(backupRoot, "app-restore-20260515-100000");
    const relPath = "sessions/2026/05/14/rollout-rollback.jsonl";

    await mkdir(path.join(olderBackup, "sessions"), { recursive: true });
    await writeFile(path.join(olderBackup, "state_5.sqlite"), "older-db");

    await mkdir(path.join(latestBackup, path.dirname(relPath)), { recursive: true });
    await writeFile(path.join(latestBackup, "state_5.sqlite"), "backup-db");
    await writeFile(path.join(latestBackup, "session_index.jsonl"), "backup-index");
    await writeFile(path.join(latestBackup, relPath), "backup-session");
    await writeFile(path.join(latestBackup, "auth.json"), "must-not-restore");

    await mkdir(path.join(codexHome, path.dirname(relPath)), { recursive: true });
    await writeFile(path.join(codexHome, "state_5.sqlite"), "current-db");
    await writeFile(path.join(codexHome, "state_5.sqlite-wal"), "stale-wal");
    await writeFile(path.join(codexHome, "state_5.sqlite-shm"), "stale-shm");
    await writeFile(path.join(codexHome, "session_index.jsonl"), "current-index");
    await writeFile(path.join(codexHome, relPath), "current-session");

    const config = createDefaultConfig({ syncDir: path.join(root, "sync"), codexHome, userHome: root });
    const plan = await planAppRollback({ config, latest: true });

    expect(plan.backupDir).toBe(latestBackup);
    expect(plan.items).toEqual([
      expect.objectContaining({ action: "restore-file", relPath: "state_5.sqlite" }),
      expect.objectContaining({ action: "delete-file", relPath: "state_5.sqlite-wal" }),
      expect.objectContaining({ action: "delete-file", relPath: "state_5.sqlite-shm" }),
      expect.objectContaining({ action: "restore-file", relPath: "session_index.jsonl" }),
      expect.objectContaining({ action: "restore-file", relPath })
    ]);
    expect(plan.items.map((item) => item.relPath)).not.toContain("auth.json");

    const preview = await rollbackAppBackup({ config, latest: true, apply: false });
    expect(preview.applied).toBe(false);
    expect(await readFile(path.join(codexHome, "state_5.sqlite"), "utf8")).toBe("current-db");

    const result = await rollbackAppBackup({
      config,
      latest: true,
      apply: true,
      requireAppClosed: false
    });

    expect(result.applied).toBe(true);
    expect(await readFile(path.join(codexHome, "state_5.sqlite"), "utf8")).toBe("backup-db");
    expect(await exists(path.join(codexHome, "state_5.sqlite-wal"))).toBe(false);
    expect(await exists(path.join(codexHome, "state_5.sqlite-shm"))).toBe(false);
    expect(await readFile(path.join(codexHome, "session_index.jsonl"), "utf8")).toBe("backup-index");
    expect(await readFile(path.join(codexHome, relPath), "utf8")).toBe("backup-session");
    expect(await exists(path.join(codexHome, "auth.json"))).toBe(false);
  });

  it("resolves a named agentsync backup under Codex home", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "agentsync-app-rollback-name-"));
    const codexHome = path.join(root, ".codex");
    const backupName = "app-restore-20260515-100000";
    const backupDir = path.join(codexHome, "agentsync-backups", backupName);

    await mkdir(backupDir, { recursive: true });
    await writeFile(path.join(backupDir, "state_5.sqlite"), "backup-db");

    const config = createDefaultConfig({ syncDir: path.join(root, "sync"), codexHome, userHome: root });
    const plan = await planAppRollback({ config, backup: backupName });

    expect(plan.backupDir).toBe(backupDir);
    expect(plan.items).toEqual([
      expect.objectContaining({ action: "restore-file", relPath: "state_5.sqlite" })
    ]);
  });
});
