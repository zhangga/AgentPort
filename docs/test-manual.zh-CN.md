# agentsync 测试手册

本文用于验证 agentsync 是否能在不同机器之间，按项目同步 Codex session transcript，并在目标机器恢复 session。

## 0. 前提

两台机器都需要满足以下条件：

- 已安装 Git。
- 已安装 Node.js 20 或更高版本。
- 已安装并登录 Codex CLI，且 `codex --help` 可以正常运行。
- 可以访问同一个私有 Git 仓库。这个仓库只用于保存 Codex session transcript，建议保持 private。

agentsync 只同步：

```text
~/.codex/sessions/**/*.jsonl
```

不会同步 Codex 凭证、日志、缓存、插件、sandbox 文件、图片附件或 `archived_sessions`。

## 1. 安装工具

当前项目还没有发布到 npm registry，建议通过 GitHub 上的 `install.sh` / `install.ps1` 安装。安装脚本会先 clone 或更新 agentsync 源码，再调用本地安装 helper 完成全局安装。

默认安装源码目录：

- macOS/Linux: `~/.agentsync/source/agentsync`
- Windows PowerShell: `%LOCALAPPDATA%\agentsync\source\agentsync`

脚本会检查 Git、Node.js、npm，要求 Node.js 20 或更高版本，然后依次执行：

```text
git clone 或 git fetch / checkout / pull
npm ci
npm run build
npm install -g .
agentsync --help
```

### macOS

```bash
curl -fsSL https://raw.githubusercontent.com/zhangga/agentsync/main/install.sh | sh
agentsync --help
```

### Windows PowerShell

```powershell
irm https://raw.githubusercontent.com/zhangga/agentsync/main/install.ps1 | iex
agentsync --help
```

如果 `agentsync --help` 能显示命令列表，安装完成。

在当前功能分支合并到 `main` 之前，从包含安装脚本的分支下载，并把同一个 ref 传给安装器：

```bash
curl -fsSL https://raw.githubusercontent.com/zhangga/agentsync/codex/agentsync-mvp/install.sh | AGENTSYNC_REF=codex/agentsync-mvp sh
```

```powershell
$env:AGENTSYNC_REF = "codex/agentsync-mvp"; irm https://raw.githubusercontent.com/zhangga/agentsync/codex/agentsync-mvp/install.ps1 | iex
```

如果只想预览安装脚本会执行哪些命令：

```bash
curl -fsSL https://raw.githubusercontent.com/zhangga/agentsync/main/install.sh | sh -s -- --dry-run
```

```powershell
$env:AGENTSYNC_DRY_RUN = "1"; irm https://raw.githubusercontent.com/zhangga/agentsync/main/install.ps1 | iex
```

如果已经有源码 checkout，也可以在源码目录内运行本地安装脚本：

```bash
sh scripts/install-local.sh
```

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install-local.ps1
```

安装完成后，第一次直接运行：

```bash
agentsync
```

如果还没有配置同步仓库，`agentsync status`、`agentsync push`、`agentsync pull` 等命令会提示先完成以下步骤，而不是显示底层文件不存在错误：

```text
agentsync init --sync-dir <local-cloud-folder>
agentsync project add <project-slug> --root <project-root>
```

也可以使用私有 Git 仓库：

```text
git clone <private-sync-repo-url> <local-sync-repo>
agentsync init --sync-repo <local-sync-repo>
agentsync project add <project-slug> --root <project-root>
```

## 2. 准备并配置私有同步仓库

agentsync 配置里保存的是本地 sync repo 路径。私有仓库地址由这个本地目录里的 Git remote 管理。

推荐做法是先使用 `--sync-dir` 指向一个云盘同步目录；需要 Git 历史时，再在每台机器上 clone 同一个私有仓库，并把 clone 后的目录传给 `agentsync init --sync-repo`。

下文用这些占位值：

```text
<SYNC_REPO_URL>       私有同步仓库地址，例如 git@github.com:you/codex-sessions.git
<SYNC_DIR>            云盘同步目录，例如 ~/Dropbox/agentsync 或 C:\Users\alice\OneDrive\agentsync
<PROJECT_SLUG>        项目标识，例如 agentsync
<MAC_PROJECT_ROOT>    macOS 上的项目路径，例如 /Users/alice/work/agentsync
<WIN_PROJECT_ROOT>    Windows 上的项目路径，例如 C:\work\github\agentsync
```

### macOS 配置 folder 后端

```bash
agentsync init \
  --sync-dir "<SYNC_DIR>" \
  --codex-home "$HOME/.codex" \
  --skip-git
agentsync project add <PROJECT_SLUG> --root "<MAC_PROJECT_ROOT>"
agentsync doctor
```

### Windows 配置 folder 后端

```powershell
agentsync init `
  --sync-dir "<SYNC_DIR>" `
  --codex-home "$env:USERPROFILE\.codex" `
  --skip-git
agentsync project add <PROJECT_SLUG> --root "<WIN_PROJECT_ROOT>"
agentsync doctor
```

folder 后端会显示 `backend=folder syncDir=ok`。普通用户建议优先使用 folder 后端。

### macOS 配置 Git 后端

```bash
git clone <SYNC_REPO_URL> ~/agentsync-sync
agentsync init \
  --sync-repo "$HOME/agentsync-sync" \
  --codex-home "$HOME/.codex" \
  --skip-git
agentsync project add <PROJECT_SLUG> --root "<MAC_PROJECT_ROOT>"
agentsync doctor
```

### Windows 配置 Git 后端

```powershell
git clone <SYNC_REPO_URL> "$env:USERPROFILE\agentsync-sync"
agentsync init `
  --sync-repo "$env:USERPROFILE\agentsync-sync" `
  --codex-home "$env:USERPROFILE\.codex" `
  --skip-git
agentsync project add <PROJECT_SLUG> --root "<WIN_PROJECT_ROOT>"
agentsync doctor
```

`agentsync doctor` 应该输出类似：

```text
config=ok state=ok syncRepo=ok codexHome=ok projects=1 trackedSessions=0
```

如果你没有先 clone，而是让 agentsync 创建本地 sync repo，也可以手动设置 remote：

```bash
agentsync init --sync-repo "$HOME/agentsync-sync"
git -C "$HOME/agentsync-sync" remote add origin <SYNC_REPO_URL>
```

这种方式首次推送时可能需要先运行一次：

```bash
git -C "$HOME/agentsync-sync" push -u origin HEAD
```

所以测试时更推荐使用 `git clone <SYNC_REPO_URL>`。

## 3. 在 macOS 上传某个项目的 session

### 3.1 确认项目已有 Codex session

agentsync 通过 session 文件第一行里的 `session_meta.payload.cwd` 判断 session 属于哪个项目。因此你需要先在项目目录里使用过 Codex。

```bash
cd "<MAC_PROJECT_ROOT>"
codex
```

开始一个很短的对话后退出即可。然后确认本地 session 数量：

```bash
agentsync status --project <PROJECT_SLUG>
```

期望看到 `localSessions` 大于 0。

### 3.2 上传到私有同步仓库

```bash
agentsync push --project <PROJECT_SLUG> --machine-id "$(hostname)"
```

成功时会输出类似：

```text
Pushed project <PROJECT_SLUG>: exported=1
```

再确认 Git 仓库已经提交并推送：

```bash
git -C "$HOME/agentsync-sync" status --short
git -C "$HOME/agentsync-sync" log --oneline -1
```

同步仓库里应该出现：

```text
projects/<PROJECT_SLUG>/
  sessions/
  manifest.json
  project.json
```

可以查看 manifest 中的 session：

```bash
jq -r '.sessions[] | [.id, .updatedAt, .cwd, (.title // "")] | @tsv' \
  "$HOME/agentsync-sync/projects/<PROJECT_SLUG>/manifest.json"
```

如果没有安装 `jq`，可以直接打开 `manifest.json` 查看 `sessions[].id` 和 `sessions[].title`。默认情况下，Codex App 中已经归档的会话不会写入新的 manifest。

## 4. 在 Windows 下载并恢复该项目的 session

### 4.1 拉取 session

先确认 Windows 上已经 clone 同一个私有同步仓库，并完成第 2 节配置。

```powershell
agentsync pull --project <PROJECT_SLUG>
```

成功时会输出类似：

```text
Pulled project <PROJECT_SLUG>: imported=1 skipped=0 conflicts=0
```

检查状态：

```powershell
agentsync status --project <PROJECT_SLUG>
```

此时 `remoteSessions` 应该大于 0，`localSessions` 通常也会大于 0。agentsync 会把 session 文件复制到：

```text
%USERPROFILE%\.codex\sessions\
```

并合并更新：

```text
%USERPROFILE%\.codex\session_index.jsonl
```

### 4.2 找到要恢复的 session id

如果项目只有一个 session，可以跳过本节，直接执行第 4.3 节不带 `--session` 的命令。

如果有多个 session，先列出 manifest：

```powershell
$manifestPath = "$env:USERPROFILE\agentsync-sync\projects\<PROJECT_SLUG>\manifest.json"
$manifest = Get-Content $manifestPath -Raw | ConvertFrom-Json
$manifest.sessions | Select-Object id, updatedAt, cwd, title
```

复制需要恢复的 `id`。

### 4.3 恢复 session

只有一个 session 时：

```powershell
agentsync resume --project <PROJECT_SLUG>
```

有多个 session 时：

```powershell
agentsync resume --project <PROJECT_SLUG> --session "<SESSION_ID>"
```

agentsync 会执行类似下面的 Codex 命令：

```text
codex resume --cd <WIN_PROJECT_ROOT> <SESSION_ID>
```

如需先确认命令而不真正启动 Codex：

```powershell
agentsync resume --project <PROJECT_SLUG> --session "<SESSION_ID>" --dry-run
```

### 4.4 恢复到 Codex App 列表

`pull` 后，session JSONL 已经在本机，`agentsync resume` 也可以恢复，但 Codex App 左侧列表可能仍看不到这些从另一台机器同步来的 session。原因是 Codex App 还有一个本机线程索引：

```text
%USERPROFILE%\.codex\state_5.sqlite
```

从 macOS 同步到 Windows 的 session，索引或 JSONL 第一行 `session_meta.payload.cwd` 里可能仍是 `/Users/...` 路径，Codex App 会按本机项目路径过滤，所以不会显示在当前项目列表里。

先预览恢复计划：

```powershell
agentsync app restore --project <PROJECT_SLUG>
```

确认输出里的 `insert-thread` / `update-cwd` / `update-session-meta` / `update-title` 符合预期后，关闭 Codex App，再执行：

```powershell
agentsync app restore --project <PROJECT_SLUG> --apply
```

`--apply` 会先备份以下本机文件到 `%USERPROFILE%\.codex\agentsync-backups\`：

```text
state_5.sqlite
state_5.sqlite-wal
state_5.sqlite-shm
session_index.jsonl
sessions\...\*.jsonl
```

这个命令会修复 Codex App 的本机列表索引，包括项目归类路径和左侧列表显示名称。如果需要让 App 正确按项目归类，也会只改 session JSONL 第一行的 `session_meta.payload.cwd` 为本机项目路径，其他 transcript 内容不改。同步导入时 agentsync 会把这个 cwd 当成本机可变字段处理，避免仅因为不同机器路径不同而报冲突。如果 Codex App 内部 SQLite schema 与 agentsync 认识的不一致，命令会拒绝写入。

`app restore` 依赖 Node.js 的 `node:sqlite` 能力；如果当前 Node.js 版本不支持，命令会提示升级 Node.js。

### 4.5 回退 App 恢复

如果 `app restore --apply` 后发现 Codex App 列表状态不符合预期，可以用它自动生成的备份回退。先列出可回退备份：

```powershell
agentsync app backups
```

然后预览最近一次备份：

```powershell
agentsync app rollback --latest
```

也可以指定某个备份目录名或完整路径：

```powershell
agentsync app rollback --backup app-restore-20260515-100000
```

确认输出里的 `restore-file` / `delete-file` 符合预期后，关闭 Codex App，再执行：

```powershell
agentsync app rollback --latest --apply
```

回退只会恢复 agentsync 备份中的 App 本机文件：`state_5.sqlite`、SQLite WAL/SHM sidecar、`session_index.jsonl`，以及备份目录下的 `sessions/**/*.jsonl`。它不会恢复 `auth.json`、插件、日志、缓存、附件，也不会修改同步后端里的项目数据。如果备份里没有 `state_5.sqlite-wal` 或 `state_5.sqlite-shm`，但本机当前存在这些文件，回退会删除当前 sidecar，避免 SQLite 把恢复后的主库和旧 sidecar 混用。

## 5. 常用命令速查

### macOS

```bash
agentsync doctor
agentsync status --project <PROJECT_SLUG>
agentsync push --project <PROJECT_SLUG> --machine-id "$(hostname)"
agentsync pull --project <PROJECT_SLUG>
agentsync sync --project <PROJECT_SLUG> --machine-id "$(hostname)"
agentsync resume --project <PROJECT_SLUG> --session "<SESSION_ID>"
agentsync app restore --project <PROJECT_SLUG>
agentsync app restore --project <PROJECT_SLUG> --apply
agentsync app backups
agentsync app rollback --latest
agentsync app rollback --latest --apply
```

### Windows PowerShell

```powershell
agentsync doctor
agentsync status --project <PROJECT_SLUG>
agentsync push --project <PROJECT_SLUG> --machine-id $env:COMPUTERNAME
agentsync pull --project <PROJECT_SLUG>
agentsync sync --project <PROJECT_SLUG> --machine-id $env:COMPUTERNAME
agentsync resume --project <PROJECT_SLUG> --session "<SESSION_ID>"
agentsync app restore --project <PROJECT_SLUG>
agentsync app restore --project <PROJECT_SLUG> --apply
agentsync app backups
agentsync app rollback --latest
agentsync app rollback --latest --apply
```

Git 后端的 `sync` 会先 `git pull --ff-only`，再导入远端 session，然后导出并提交本机 session。folder 后端不会运行 Git，只读写配置的同步目录。日常多机使用时可以优先用 `sync`；首次按方向测试时建议明确使用 `push` 和 `pull`。

## 6. 常见问题

### `localSessions=0`

通常说明当前项目还没有被 Codex 产生过 session，或项目 root 配错了。

检查：

```bash
agentsync status --project <PROJECT_SLUG>
```

确认 `project add` 使用的是 Codex session 里实际的工作目录。macOS 和 Windows 的 root 可以不同，但每台机器都要添加本机上的项目路径。

### `remoteSessions=0`

说明同步仓库里还没有该项目的 manifest，或当前机器指向的不是同一个 sync repo。

检查：

```bash
git -C <LOCAL_SYNC_REPO_PATH> remote -v
git -C <LOCAL_SYNC_REPO_PATH> pull --ff-only
```

### `conflicts=1`

说明本地和远端同一个 JSONL session 文件都发生了不同修改。agentsync 不会自动文本合并 Codex transcript。

建议先备份本地文件，再人工决定保留本地还是远端版本。

### `Project <PROJECT_SLUG> has N sessions; pass --session`

说明项目下有多个 session。按第 4.2 节列出 session id，然后带 `--session` 参数恢复。

### Git push 失败

确认本地 sync repo 是 clone 自私有远端：

```bash
git -C <LOCAL_SYNC_REPO_PATH> remote -v
git -C <LOCAL_SYNC_REPO_PATH> branch -vv
```

如果没有 upstream，先运行：

```bash
git -C <LOCAL_SYNC_REPO_PATH> push -u origin HEAD
```

## 7. 验收标准

完成一次 macOS 到 Windows 的测试后，至少应满足：

- macOS 执行 `agentsync push --project <PROJECT_SLUG>` 后，私有同步仓库里出现 `projects/<PROJECT_SLUG>/manifest.json` 和 session JSONL 文件。
- Windows 执行 `agentsync pull --project <PROJECT_SLUG>` 后，输出 `imported` 大于 0。
- Windows 的 `%USERPROFILE%\.codex\sessions\` 下能看到导入的 JSONL 文件。
- Windows 执行 `agentsync resume --project <PROJECT_SLUG> --session "<SESSION_ID>" --dry-run` 时，输出的命令包含 Windows 本机项目路径。
- 去掉 `--dry-run` 后，Codex 能进入对应 session。
