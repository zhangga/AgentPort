import { describe, expect, it } from "vitest";
import { isPathInsideRoot, normalizeComparablePath, toPortablePath } from "../../src/core/path-utils.js";

describe("path utilities", () => {
  it("normalizes Windows and POSIX paths for project matching", () => {
    expect(normalizeComparablePath("C:\\work\\github\\agentsync\\")).toBe("c:/work/github/agentsync");
    expect(normalizeComparablePath("/Users/me/agentsync/")).toBe("/users/me/agentsync");
  });

  it("matches child paths without matching sibling prefixes", () => {
    expect(isPathInsideRoot("C:\\work\\github\\agentsync\\src", "C:\\work\\github\\agentsync")).toBe(true);
    expect(isPathInsideRoot("C:\\work\\github\\agentsyncExtra", "C:\\work\\github\\agentsync")).toBe(false);
  });

  it("uses slash-separated relative paths inside manifests", () => {
    expect(toPortablePath("sessions\\2026\\05\\14\\rollout.jsonl")).toBe("sessions/2026/05/14/rollout.jsonl");
  });
});
