import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  createEmptyState,
  getKnownSessionIds,
  recordSessionOwnership,
  saveState,
  loadState
} from "../../src/core/state-store.js";

describe("state store", () => {
  it("records imported session ownership for project matching on another machine", async () => {
    const home = await mkdtemp(path.join(tmpdir(), "agentsync-state-"));
    const statePath = path.join(home, "state.json");
    const state = recordSessionOwnership(createEmptyState(), {
      projectSlug: "agentsync",
      sessionId: "session-1",
      relPath: "sessions/2026/05/14/rollout.jsonl",
      sha256: "a".repeat(64)
    });

    await saveState(statePath, state);
    const loaded = await loadState(statePath);

    expect(getKnownSessionIds(loaded, "agentsync")).toEqual(new Set(["session-1"]));
    expect(loaded.sessions["session-1"]?.projectSlug).toBe("agentsync");
  });
});
