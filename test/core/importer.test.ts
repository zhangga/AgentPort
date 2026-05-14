import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { planSessionImport } from "../../src/core/importer.js";

describe("session importer", () => {
  it("imports missing sessions and detects divergent local edits", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "agentsync-import-"));
    const remote = path.join(root, "remote.jsonl");
    const local = path.join(root, "local.jsonl");
    await writeFile(remote, "same\nremote-only\n");
    await writeFile(local, "same\nlocal-only\n");

    await expect(
      planSessionImport({
        remotePath: remote,
        localPath: path.join(root, "missing.jsonl")
      })
    ).resolves.toMatchObject({ action: "copy" });

    await expect(
      planSessionImport({
        remotePath: remote,
        localPath: local
      })
    ).resolves.toMatchObject({ action: "conflict" });

    await expect(readFile(local, "utf8")).resolves.toBe("same\nlocal-only\n");
  });
});
