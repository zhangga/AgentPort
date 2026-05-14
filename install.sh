#!/usr/bin/env sh
set -eu

DEFAULT_REPO="https://github.com/zhangga/agentsync.git"
AGENTSYNC_REPO="${AGENTSYNC_REPO:-$DEFAULT_REPO}"
AGENTSYNC_REF="${AGENTSYNC_REF:-main}"
AGENTSYNC_INSTALL_DIR="${AGENTSYNC_INSTALL_DIR:-${HOME:-}/.agentsync/source/agentsync}"
DRY_RUN="${AGENTSYNC_DRY_RUN:-0}"
SKIP_NPM_CI="${AGENTSYNC_SKIP_NPM_CI:-0}"

usage() {
  cat <<'EOF'
Usage: curl -fsSL <install-url> | sh
       sh install.sh [options]

Download or update AgentSync source, then install it globally.

Options:
  --repo <url>       Git repository URL. Defaults to AGENTSYNC_REPO or the public repo.
  --ref <ref>        Git branch, tag, or ref. Defaults to AGENTSYNC_REF or main.
  --install-dir <p>  Source checkout directory. Defaults to AGENTSYNC_INSTALL_DIR.
  --dry-run          Print commands without cloning or installing.
  --skip-npm-ci      Skip dependency installation in the final install step.
  -h, --help         Show this help.
EOF
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --repo)
      AGENTSYNC_REPO="${2:?Missing value for --repo}"
      shift
      ;;
    --ref)
      AGENTSYNC_REF="${2:?Missing value for --ref}"
      shift
      ;;
    --install-dir)
      AGENTSYNC_INSTALL_DIR="${2:?Missing value for --install-dir}"
      shift
      ;;
    --dry-run)
      DRY_RUN=1
      ;;
    --skip-npm-ci)
      SKIP_NPM_CI=1
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
  shift
done

run() {
  printf '+ %s\n' "$*"
  if [ "$DRY_RUN" != "1" ]; then
    "$@"
  fi
}

require_command() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "Missing required command: $1" >&2
    exit 1
  fi
}

check_node_version() {
  node_major=$(node -p "process.versions.node.split('.')[0]")
  if [ "$node_major" -lt 20 ]; then
    echo "Node.js 20 or newer is required. Current major version: $node_major" >&2
    exit 1
  fi
}

if [ -z "$AGENTSYNC_INSTALL_DIR" ] || [ "$AGENTSYNC_INSTALL_DIR" = "/.agentsync/source/agentsync" ]; then
  echo "HOME is not set and AGENTSYNC_INSTALL_DIR was not provided." >&2
  exit 1
fi

if [ "$DRY_RUN" = "1" ]; then
  echo "[dry-run] would check git, node, npm, and Node.js >= 20"
  echo "+ mkdir -p $(dirname "$AGENTSYNC_INSTALL_DIR")"
  echo "+ git clone $AGENTSYNC_REPO $AGENTSYNC_INSTALL_DIR"
  echo "+ git -C $AGENTSYNC_INSTALL_DIR fetch --tags origin"
  echo "+ git -C $AGENTSYNC_INSTALL_DIR checkout $AGENTSYNC_REF"
  echo "+ git -C $AGENTSYNC_INSTALL_DIR pull --ff-only origin $AGENTSYNC_REF"
  if [ "$SKIP_NPM_CI" = "1" ]; then
    echo "+ npm ci (skipped)"
  else
    echo "+ npm ci"
  fi
  echo "+ npm run build"
  echo "+ npm install -g ."
  echo "+ agentsync --help"
  echo "AgentSync install dry run complete."
  exit 0
fi

require_command git
require_command node
require_command npm
check_node_version

if [ -d "$AGENTSYNC_INSTALL_DIR/.git" ]; then
  run git -C "$AGENTSYNC_INSTALL_DIR" fetch --tags origin
else
  run mkdir -p "$(dirname "$AGENTSYNC_INSTALL_DIR")"
  run git clone "$AGENTSYNC_REPO" "$AGENTSYNC_INSTALL_DIR"
  run git -C "$AGENTSYNC_INSTALL_DIR" fetch --tags origin
fi

run git -C "$AGENTSYNC_INSTALL_DIR" checkout "$AGENTSYNC_REF"
if git -C "$AGENTSYNC_INSTALL_DIR" ls-remote --exit-code --heads origin "$AGENTSYNC_REF" >/dev/null 2>&1; then
  run git -C "$AGENTSYNC_INSTALL_DIR" pull --ff-only origin "$AGENTSYNC_REF"
fi

if [ "$SKIP_NPM_CI" = "1" ]; then
  run sh "$AGENTSYNC_INSTALL_DIR/scripts/install-local.sh" --skip-npm-ci
else
  run sh "$AGENTSYNC_INSTALL_DIR/scripts/install-local.sh"
fi
