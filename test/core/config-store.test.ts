import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  addProjectToConfig,
  createDefaultConfig,
  getDefaultAgentSyncHome,
  getDefaultConfigPath,
  loadConfig,
  saveConfig
} from "../../src/core/config-store.js";

describe("config store", () => {
  it("uses agentsync defaults for local config and sync repository paths", () => {
    const userHome = "C:\\Users\\Admin";
    const config = createDefaultConfig({ userHome });

    expect(getDefaultAgentSyncHome(userHome)).toBe("C:\\Users\\Admin\\.agentsync");
    expect(getDefaultConfigPath(userHome)).toBe("C:\\Users\\Admin\\.agentsync\\config.json");
    expect(config.syncRepo).toBe("C:\\Users\\Admin\\agentsync-sync");
  });

  it("creates, validates, and persists config", async () => {
    const home = await mkdtemp(path.join(tmpdir(), "agentsync-config-"));
    const configPath = path.join(home, "config.json");
    const config = createDefaultConfig({
      userHome: home,
      syncRepo: path.join(home, "sync")
    });

    await saveConfig(configPath, config);

    await expect(loadConfig(configPath)).resolves.toMatchObject({
      syncRepo: path.join(home, "sync"),
      codexHome: path.join(home, ".codex"),
      projects: {}
    });
  });

  it("adds project roots without duplicating normalized paths", () => {
    const config = createDefaultConfig({
      userHome: "C:\\Users\\Admin",
      syncRepo: "C:\\Users\\Admin\\agentsync-sync"
    });

    const updated = addProjectToConfig(config, "agentsync", "C:\\work\\github\\agentsync\\");
    const sameAgain = addProjectToConfig(updated, "agentsync", "C:/work/github/agentsync");

    expect(sameAgain.projects.agentsync?.roots).toEqual(["C:\\work\\github\\agentsync"]);
  });
});
