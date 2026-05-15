import { constants } from "node:fs";
import { access } from "node:fs/promises";
import path from "node:path";

export interface CodexAppThreadMetadata {
  title?: string;
  archived: boolean;
}

export async function readCodexAppThreadMetadata(
  codexHome: string,
  dbPath = path.join(codexHome, "state_5.sqlite")
): Promise<Map<string, CodexAppThreadMetadata>> {
  if (!(await exists(dbPath))) {
    return new Map();
  }

  let sqlite: typeof import("node:sqlite");
  try {
    sqlite = await import("node:sqlite");
  } catch {
    return new Map();
  }

  const db = new sqlite.DatabaseSync(dbPath, { readOnly: true });
  try {
    if (!hasThreadMetadataColumns(db)) {
      return new Map();
    }

    const rows = db.prepare("SELECT id, title, archived FROM threads").all() as Array<{
      id: string;
      title: string | null;
      archived: number | null;
    }>;
    return new Map(
      rows
        .filter((row) => typeof row.id === "string" && row.id.length > 0)
        .map((row) => [
          row.id,
          {
            title: normalizedTitle(row.title),
            archived: row.archived === 1
          }
        ])
    );
  } finally {
    db.close();
  }
}

function hasThreadMetadataColumns(db: SqliteDatabase): boolean {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'threads'").all();
  if (tables.length === 0) {
    return false;
  }

  const columns = db.prepare("PRAGMA table_info(threads)").all() as Array<{ name: string }>;
  const names = new Set(columns.map((column) => column.name));
  return names.has("id") && names.has("title") && names.has("archived");
}

function normalizedTitle(value: string | null): string | undefined {
  const title = value?.trim();
  return title ? title : undefined;
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await access(filePath, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

type SqliteModule = typeof import("node:sqlite");
type SqliteDatabase = InstanceType<SqliteModule["DatabaseSync"]>;
