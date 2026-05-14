import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execa } from "execa";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const installSh = path.join(repoRoot, "install.sh");
const installPs1 = path.join(repoRoot, "install.ps1");

describe("remote installers", () => {
  it("provides curl and PowerShell install entrypoints", async () => {
    await expect(access(installSh)).resolves.toBeUndefined();
    await expect(access(installPs1)).resolves.toBeUndefined();

    const [shContent, ps1Content] = await Promise.all([
      readFile(installSh, "utf8"),
      readFile(installPs1, "utf8")
    ]);

    expect(shContent).toContain("AGENTSYNC_REPO");
    expect(shContent).toContain("AGENTSYNC_REF");
    expect(shContent).toContain("git clone");
    expect(shContent).toContain("scripts/install-local.sh");

    expect(ps1Content).toContain("AGENTSYNC_REPO");
    expect(ps1Content).toContain("AGENTSYNC_REF");
    expect(ps1Content).toContain("git clone");
    expect(ps1Content).toContain("scripts/install-local.ps1");
  });

  it("supports dry-run remote install without cloning or installing", async () => {
    const result =
      process.platform === "win32"
        ? await execa("powershell.exe", [
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            installPs1,
            "-DryRun"
          ])
        : await execa("sh", [installSh, "--dry-run"]);

    expect(result.stdout).toContain("git clone");
    expect(result.stdout).toContain("npm run build");
    expect(result.stdout).toContain("npm install -g .");
  });

  it("documents true one-command install snippets", async () => {
    const [readme, manual] = await Promise.all([
      readFile(path.join(repoRoot, "README.md"), "utf8"),
      readFile(path.join(repoRoot, "docs", "test-manual.zh-CN.md"), "utf8")
    ]);

    for (const content of [readme, manual]) {
      expect(content).toContain("curl -fsSL");
      expect(content).toContain("install.sh");
      expect(content).toContain("irm ");
      expect(content).toContain("install.ps1");
      expect(content).toContain("AGENTSYNC_REF");
    }
  });
});
