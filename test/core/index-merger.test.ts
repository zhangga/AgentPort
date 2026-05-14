import { describe, expect, it } from "vitest";
import { mergeSessionIndexLines } from "../../src/core/index-merger.js";

describe("Codex session index merger", () => {
  it("deduplicates by id and keeps the latest updated_at", () => {
    const merged = mergeSessionIndexLines([
      JSON.stringify({ id: "a", thread_name: "old", updated_at: "2026-05-14T09:00:00.000Z" }),
      JSON.stringify({ id: "a", thread_name: "new", updated_at: "2026-05-14T10:00:00.000Z" }),
      JSON.stringify({ id: "b", thread_name: "other", updated_at: "2026-05-14T08:00:00.000Z" })
    ]);

    expect(merged.map((entry) => entry.id)).toEqual(["b", "a"]);
    expect(merged.find((entry) => entry.id === "a")?.thread_name).toBe("new");
  });
});
