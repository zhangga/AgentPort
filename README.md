# AgentSync

AgentSync is a TypeScript CLI for project-scoped Codex session sync through a
private Git repository.

It syncs only Codex session transcript files:

```text
~/.codex/sessions/**/*.jsonl
```

It does not sync credentials, SQLite state, logs, caches, plugins, sandbox
files, generated images, or temporary files.

## Commands

```powershell
agentsync init --sync-repo C:\Users\Admin\agentsync-sync
agentsync project add agentsync --root C:\work\github\AgentSync
agentsync status --project agentsync
agentsync pull --project agentsync
agentsync push --project agentsync
agentsync sync --project agentsync
agentsync resume --project agentsync --session <session-id>
agentsync doctor
```

The package exposes the `agentsync` binary.

## State

Local config is stored at:

```text
~/.agentsync/config.json
```

Local machine-only session ownership state is stored at:

```text
~/.agentsync/state.json
```

The sync repository stores project data under:

```text
projects/<project-slug>/
  sessions/
  manifest.json
  project.json
```

`manifest.json` is the authoritative project index. Codex
`session_index.jsonl` is treated as a local cache and is rebuilt/merged during
pull.

## Current MVP Limits

- Active sessions only. `archived_sessions` is not synced yet.
- JSONL session files are never text-merged. Divergent local/remote session
  edits are reported as conflicts.
- Attachments referenced by a transcript are not copied.
- Git sync expects the sync repository to be private.
