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
agentsync app restore --project agentsync
agentsync app restore --project agentsync --apply
agentsync app backups
agentsync app rollback --latest
agentsync app rollback --latest --apply
agentsync doctor
```

The package exposes the `agentsync` binary.

For a full macOS-to-Windows test workflow, see
[docs/test-manual.zh-CN.md](docs/test-manual.zh-CN.md).

When Codex App metadata is available, `push` skips sessions marked archived in
`~/.codex/state_5.sqlite` and records the App thread title in the project
manifest. `pull` preserves that title in local state and `session_index.jsonl`;
`app restore` can then update the Codex App list title on the target machine.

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

## Codex App List Restore

Pulled sessions can be resumed with `agentsync resume`, even when they do not
show up in the Codex App thread list. Codex App keeps a machine-local thread
index in `~/.codex/state_5.sqlite`; sessions created on another machine may
still have that machine's `cwd` in the App index, so the App can filter them out
for the local project.

Use the explicit App restore command to preview and then repair that local App
index:

```powershell
agentsync app restore --project <project-slug>
agentsync app restore --project <project-slug> --apply
```

The command defaults to dry-run mode and prints planned `insert-thread`,
`update-cwd`, `update-session-meta`, and `update-title` operations. With
`--apply`, close Codex App first. agentsync backs up `state_5.sqlite`,
`state_5.sqlite-wal`, `state_5.sqlite-shm`, `session_index.jsonl`, and any
rewritten session JSONL files under `~/.codex/agentsync-backups/` before
writing. `update-session-meta` only rewrites the first JSONL
`session_meta.payload.cwd` field so Codex App can group the transcript under
this machine's project path.

This is an advanced recovery command because it depends on Codex App's internal
SQLite schema. If the schema is not recognized, agentsync refuses to write.
This command requires a Node.js runtime with `node:sqlite` support.

## Codex App Rollback

`app restore --apply` creates a local backup before writing. To roll back to one
of those backups, list available backup names and then preview the plan:

```powershell
agentsync app backups
agentsync app rollback --latest
agentsync app rollback --backup app-restore-20260515-100000
```

Use `--apply` only after closing Codex App:

```powershell
agentsync app rollback --latest --apply
```

Rollback restores only files that agentsync's App restore backup can contain:
`state_5.sqlite`, SQLite WAL/SHM sidecars, `session_index.jsonl`, and
`sessions/**/*.jsonl` files that were rewritten by `app restore`. It never
restores credentials, plugins, logs, caches, attachments, or sync backend
project data. If the selected backup does not contain `state_5.sqlite-wal` or
`state_5.sqlite-shm`, rollback deletes the current sidecar files so SQLite does
not pair the restored database with stale sidecars.

## Current MVP Limits

- Active sessions only by default. Sessions marked archived in Codex App are
  omitted from new manifests, and `archived_sessions` is not scanned.
- JSONL session files are never text-merged. Divergent local/remote session
  edits are reported as conflicts.
- Attachments referenced by a transcript are not copied.
- Git sync expects the sync repository to be private.
- Folder sync expects the folder to be protected by your file sync provider.
