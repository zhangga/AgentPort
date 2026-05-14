import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execa } from "execa";
import { describe, expect, it } from "vitest";

interface PackageJson {
  bin?: {
    agentsync?: string;
  };
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

describe("package build", () => {
  it("emits the configured agentsync binary entrypoint", async () => {
    await execa("npm", ["run", "build"], { cwd: repoRoot });

    const packageJson = JSON.parse(
      await readFile(path.join(repoRoot, "package.json"), "utf8")
    ) as PackageJson;
    const binPath = packageJson.bin?.agentsync;

    expect(binPath).toBeTypeOf("string");
    await expect(access(path.join(repoRoot, binPath ?? ""))).resolves.toBeUndefined();

    const help = await execa(process.execPath, [path.join(repoRoot, binPath ?? ""), "--help"], {
      cwd: repoRoot
    });
    expect(help.stdout).toContain("Project-scoped Codex session sync");
  });
});
