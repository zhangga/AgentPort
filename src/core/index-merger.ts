export interface SessionIndexEntry {
  id: string;
  thread_name?: string;
  updated_at: string;
  [key: string]: unknown;
}

export function mergeSessionIndexLines(lines: string[]): SessionIndexEntry[] {
  const byId = new Map<string, SessionIndexEntry>();

  for (const line of lines) {
    if (!line.trim()) {
      continue;
    }

    const entry = JSON.parse(line) as SessionIndexEntry;
    if (!entry.id || !entry.updated_at) {
      continue;
    }

    const existing = byId.get(entry.id);
    if (!existing || compareTimestamps(entry.updated_at, existing.updated_at) > 0) {
      byId.set(entry.id, entry);
    }
  }

  return [...byId.values()].sort((left, right) =>
    compareTimestamps(left.updated_at, right.updated_at)
  );
}

function compareTimestamps(left: string, right: string): number {
  const leftDate = Date.parse(left);
  const rightDate = Date.parse(right);

  if (!Number.isNaN(leftDate) && !Number.isNaN(rightDate) && leftDate !== rightDate) {
    return leftDate - rightDate;
  }

  return left.localeCompare(right);
}
