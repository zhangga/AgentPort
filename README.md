# AgentSync

AgentSync is a TypeScript CLI for project-scoped Codex session sync through a
private Git repository.

It syncs only Codex session transcript files:

```text
~/.codex/sessions/**/*.jsonl
```

It does not sync credentials, SQLite state, logs, caches, plugins, sandbox
files, generated images, or temporary files.

## One-Command Install

AgentSync can be installed from a source checkout with the bundled installer.
The script checks Git, Node.js, npm, requires Node.js 20 or newer, then runs
`npm ci`, `npm run build`, `npm install -g .`, and `agentsync --help`.

macOS or Linux:

```bash
git clone <AGENTSYNC_SOURCE_REPO_URL> ~/src/agentsync
cd ~/src/agentsync
sh scripts/install.sh
```

Windows PowerShell:

```powershell
git clone <AGENTSYNC_SOURCE_REPO_URL> C:\work\github\agentsync
cd C:\work\github\agentsync
powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1
```

Preview the commands without changing the machine:

```bash
sh scripts/install.sh --dry-run
```

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1 -DryRun
```

If dependencies are already installed, skip `npm ci`:

```bash
sh scripts/install.sh --skip-npm-ci
```

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1 -SkipNpmCi
```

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

For a full macOS-to-Windows test workflow, see
[docs/test-manual.zh-CN.md](docs/test-manual.zh-CN.md).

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
