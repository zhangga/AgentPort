import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execa } from "execa";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const installSh = path.join(repoRoot, "scripts", "install-local.sh");
const installPs1 = path.join(repoRoot, "scripts", "install-local.ps1");

describe("local install scripts", () => {
  it("provides source-checkout installers for POSIX shells and PowerShell", async () => {
    await expect(access(installSh)).resolves.toBeUndefined();
    await expect(access(installPs1)).resolves.toBeUndefined();

    const [shContent, ps1Content] = await Promise.all([
      readFile(installSh, "utf8"),
      readFile(installPs1, "utf8")
    ]);

    for (const content of [shContent, ps1Content]) {
      expect(content).toContain("npm ci");
      expect(content).toContain("npm run build");
      expect(content).toContain("npm install -g .");
      expect(content).toContain("agentsync --help");
    }
  });

  it("supports dry-run mode without changing the machine", async () => {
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

    expect(result.stdout).toContain("npm ci");
    expect(result.stdout).toContain("npm run build");
    expect(result.stdout).toContain("npm install -g .");
    expect(result.stdout).toContain("agentsync --help");
  });
});
