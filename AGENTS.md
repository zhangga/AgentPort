# AGENTS.md

## Project Overview

agentsync is a TypeScript CLI that syncs Codex session transcript files by project through a folder or Git backend.

The intended sync scope is deliberately narrow:

- Include: `~/.codex/sessions/**/*.jsonl`
- Exclude: credentials, SQLite state, logs, caches, plugins, sandbox files, generated images, temporary files, attachments, and `archived_sessions`

Do not broaden this scope unless the user explicitly asks for it and the security implications are documented.

## Repository Structure

- `src/cli.ts`: Commander CLI commands and Git integration.
- `src/core/session-scanner.ts`: Finds Codex session JSONL files and assigns them to a project.
- `src/core/sync.ts`: Push/pull implementation between Codex home and the configured sync backend.
- `src/core/importer.ts`: Import conflict and fast-forward detection.
- `src/core/manifest.ts`: Project manifest generation.
- `src/core/config-store.ts`: Local agentsync config.
- `src/core/state-store.ts`: Machine-local session ownership state.
- `test/`: Unit, CLI, packaging, and Git-backed e2e tests.
- `install.sh`: POSIX remote installer for `curl ... | sh`.
- `install.ps1`: PowerShell remote installer for `irm ... | iex`.
- `scripts/install-local.sh`: POSIX installer for source checkouts.
- `scripts/install-local.ps1`: PowerShell installer for source checkouts.
- `docs/test-manual.zh-CN.md`: Chinese manual for macOS-to-Windows testing.

## Development Commands

Run these from the repository root:

```powershell
npm ci
npm test
npm run typecheck
npm run build
node dist\cli.js --help
```

Remote install scripts:

```powershell
irm https://raw.githubusercontent.com/zhangga/agentsync/main/install.ps1 | iex
```

```bash
curl -fsSL https://raw.githubusercontent.com/zhangga/agentsync/main/install.sh | sh
```

Source-checkout install scripts:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install-local.ps1
```

```bash
sh scripts/install-local.sh
```

`npm run build` uses `tsconfig.build.json` and must emit `dist/cli.js`, because `package.json` exposes the binary as:

```json
{
  "bin": {
    "agentsync": "dist/cli.js"
  }
}
```

Keep `test/packaging.test.ts` aligned with that package entrypoint.

## Core Behavior

Project registration is local to each machine:

```powershell
agentsync project add <project-slug> --root <local-project-root>
```

Different machines may use different project root paths for the same project slug. Session assignment works by:

1. Reading the first JSONL line from each `sessions/**/*.jsonl` file.
2. Parsing the Codex `session_meta` record.
3. Matching `payload.cwd` against the configured project roots.
4. Also including session IDs already recorded in local state for that project.

This local state behavior is important for cross-machine sync: after a session is pulled onto a machine whose project path differs from the original `cwd`, agentsync still knows that session belongs to the project.

## Sync Backend Model

agentsync supports two sync backends:

- `folder`: a plain local directory, usually inside iCloud Drive, Dropbox, OneDrive, Syncthing, a NAS sync folder, or similar user-managed file sync.
- `git`: a local clone of a private Git repository.

Prefer `folder` for user-facing examples unless Git history or remote hosting is specifically relevant.

For Git, agentsync config stores a local sync repository path, not a remote URL. The private repository URL belongs in the Git remote configuration of that local sync repository.

Typical setup:

```powershell
agentsync init --sync-dir <local-cloud-folder>
```

or:

```powershell
git clone <private-sync-repo-url> <local-sync-repo>
agentsync init --sync-repo <local-sync-repo> --skip-git
```

`push` exports project sessions, commits changed sync-repo files, and pushes if a Git remote exists.

`pull` runs `git pull --ff-only` before importing unless `--no-git` is passed.

`sync` runs pull then push. If pull detects session conflicts, it saves state and fails before pushing.

Folder backend push/pull never runs Git. It reads and writes the same `projects/<project-slug>/` layout under the configured folder.

## Conflict Rules

Codex JSONL transcript files are not text-merged.

Import behavior:

- Missing local file: copy remote file.
- Same hash: skip.
- Remote starts with local content: copy remote file as a fast-forward.
- Local starts with remote content: skip because local is ahead.
- Otherwise: report conflict.

Do not add automatic conflict resolution without tests and explicit user approval.

## Testing Expectations

For code changes, run at least:

```powershell
npm test
npm run typecheck
npm run build
```

For CLI packaging or build changes, also verify:

```powershell
node dist\cli.js --help
```

For sync behavior changes, ensure the Git-backed e2e test still covers pushing from one fake Codex home and pulling into another through a bare remote.

For documentation-only changes, a targeted read-through and `git diff --check` is usually sufficient.

## Documentation Notes

When updating user-facing docs:

- Keep examples explicit for both macOS shell and Windows PowerShell when the workflow is cross-platform.
- Prefer `--sync-dir` for simple first-time setup examples.
- Make clear that `--sync-repo` is a local path when documenting Git backend.
- Make clear that the Git sync repository must be private.
- Mention current MVP limits if a workflow could be mistaken for full Codex home backup.

## Safety Rules

- Never copy or sync `~/.codex/auth.json`, credentials, logs, caches, or plugin data.
- Do not commit generated `dist/` output unless the user asks; it is ignored.
- Do not remove or rewrite user-created sessions during conflict handling.
- Do not use destructive Git commands such as `reset --hard` or checkout-based reverts unless explicitly requested.
- Preserve unrelated user changes in the working tree.
