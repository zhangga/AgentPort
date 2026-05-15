export function getSessionMetaCwd(content: string): string | null {
  const parsed = parseFirstSessionMetaLine(content);
  return parsed ? stringValue(parsed.record.payload.cwd) || null : null;
}

export function replaceSessionMetaCwd(content: string, cwd: string): string {
  const parsed = parseFirstSessionMetaLine(content);
  if (!parsed) {
    throw new Error("First JSONL line is not a Codex session_meta record");
  }

  if (stringValue(parsed.record.payload.cwd) === cwd) {
    return content;
  }

  parsed.record.payload.cwd = cwd;
  return `${JSON.stringify(parsed.record)}${parsed.lineEnding}${parsed.rest}`;
}

export function normalizeSessionMetaCwdForComparison(content: string): string {
  const parsed = parseFirstSessionMetaLine(content);
  if (!parsed) {
    return content;
  }

  parsed.record.payload.cwd = "<agentsync-local-cwd>";
  return `${JSON.stringify(parsed.record)}${parsed.lineEnding}${parsed.rest}`;
}

function parseFirstSessionMetaLine(content: string): {
  record: SessionMetaRecord;
  lineEnding: string;
  rest: string;
} | null {
  const { firstLine, lineEnding, rest } = splitFirstLine(content);
  if (!firstLine) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(firstLine) as unknown;
  } catch {
    return null;
  }

  if (!isRecord(parsed) || parsed.type !== "session_meta" || !isRecord(parsed.payload)) {
    return null;
  }

  if (!stringValue(parsed.payload.id) || !stringValue(parsed.payload.cwd)) {
    return null;
  }

  return {
    record: parsed as unknown as SessionMetaRecord,
    lineEnding,
    rest
  };
}

function splitFirstLine(content: string): {
  firstLine: string;
  lineEnding: string;
  rest: string;
} {
  const match = /\r?\n/.exec(content);
  if (!match || match.index === undefined) {
    return {
      firstLine: content,
      lineEnding: "",
      rest: ""
    };
  }

  return {
    firstLine: content.slice(0, match.index),
    lineEnding: match[0],
    rest: content.slice(match.index + match[0].length)
  };
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

interface SessionMetaRecord {
  timestamp?: string;
  type: "session_meta";
  payload: Record<string, unknown> & {
    id: string;
    cwd: string;
  };
}
