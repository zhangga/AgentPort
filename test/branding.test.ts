import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fg from "fast-glob";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const forbiddenBrand = ["Agent", "Sync"].join("");
const textExtensions = new Set([
  ".json",
  ".md",
  ".ps1",
  ".sh",
  ".ts"
]);

describe("project naming", () => {
  it("uses lowercase agentsync spelling across source and docs", async () => {
    const files = await fg("**/*", {
      cwd: repoRoot,
      dot: true,
      onlyFiles: true,
      ignore: [".git/**", "dist/**", "node_modules/**"]
    });

    const offenders: string[] = [];
    for (const file of files) {
      const extension = path.extname(file);
      if (!textExtensions.has(extension) && path.basename(file) !== "AGENTS.md") {
        continue;
      }

      const content = await readFile(path.join(repoRoot, file), "utf8");
      if (content.includes(forbiddenBrand)) {
        offenders.push(file);
      }
    }

    expect(offenders).toEqual([]);
  });
});
