# agentsync

agentsync is a TypeScript CLI for project-scoped Codex session sync through a
folder or Git backend.

It syncs only Codex session transcript files:

```text
~/.codex/sessions/**/*.jsonl
```

It does not sync credentials, SQLite state, logs, caches, plugins, sandbox
files, generated images, or temporary files.

## One-Command Install

agentsync can be installed directly from GitHub with `install.sh` or
`install.ps1`. The installer checks Git, Node.js, npm, requires Node.js 20 or
newer, clones or updates the source under a local install directory, then runs `npm ci`,
`npm run build`, `npm install -g .`, and `agentsync --help`.

macOS or Linux:

```bash
curl -fsSL https://raw.githubusercontent.com/zhangga/agentsync/main/install.sh | sh
```

Windows PowerShell:

```powershell
irm https://raw.githubusercontent.com/zhangga/agentsync/main/install.ps1 | iex
```

Before this branch is merged to `main`, download the installer from the branch
that contains it and pass the same ref to the installer:

```bash
curl -fsSL https://raw.githubusercontent.com/zhangga/agentsync/codex/agentsync-mvp/install.sh | AGENTSYNC_REF=codex/agentsync-mvp sh
```

```powershell
$env:AGENTSYNC_REF = "codex/agentsync-mvp"; irm https://raw.githubusercontent.com/zhangga/agentsync/codex/agentsync-mvp/install.ps1 | iex
```

Preview the install commands without changing the machine:

```bash
curl -fsSL https://raw.githubusercontent.com/zhangga/agentsync/main/install.sh | sh -s -- --dry-run
```

```powershell
$env:AGENTSYNC_DRY_RUN = "1"; irm https://raw.githubusercontent.com/zhangga/agentsync/main/install.ps1 | iex
```

If you already have a source checkout, you can also install locally:

```bash
sh scripts/install-local.sh
```

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install-local.ps1
```

## First-Time Setup

After installation, run `agentsync` with no arguments to see the quick start.

agentsync needs a sync backend before it can push or pull sessions. The easiest
option is a folder that is already synced by iCloud Drive, Dropbox, OneDrive,
Syncthing, or another file sync tool:

```bash
agentsync init --sync-dir <local-cloud-folder>
agentsync project add <project-slug> --root <project-root>
```

You can also use a private Git repository:

```bash
git clone <private-sync-repo-url> <local-sync-repo>
agentsync init --sync-repo <local-sync-repo>
agentsync project add <project-slug> --root <project-root>
```

If you run a sync command before this setup, agentsync prints the same setup
guide instead of a low-level missing-file error.

## Commands

```powershell
agentsync init --sync-repo C:\Users\Admin\agentsync-sync
agentsync init --sync-dir C:\Users\Admin\OneDrive\agentsync
agentsync project add agentsync --root C:\work\github\agentsync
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

The sync backend stores project data under:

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
- Folder sync expects the folder to be protected by your file sync provider.
