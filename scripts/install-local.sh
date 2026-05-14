#!/usr/bin/env sh
set -eu

DRY_RUN=0
SKIP_NPM_CI=0

usage() {
  cat <<'EOF'
Usage: sh scripts/install-local.sh [options]

Install agentsync from this source checkout.

Options:
  --dry-run       Print the commands without running them.
  --skip-npm-ci   Skip dependency installation.
  -h, --help      Show this help.
EOF
}

while [ "$#" -gt 0 ]; do
  case "$1" in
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

SCRIPT_DIR=$(CDPATH= cd "$(dirname "$0")" && pwd)
REPO_ROOT=$(CDPATH= cd "$SCRIPT_DIR/.." && pwd)

run() {
  printf '+ %s\n' "$*"
  if [ "$DRY_RUN" -eq 0 ]; then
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
  NODE_MAJOR=$(node -p "process.versions.node.split('.')[0]")
  if [ "$NODE_MAJOR" -lt 20 ]; then
    echo "Node.js 20 or newer is required. Current major version: $NODE_MAJOR" >&2
    exit 1
  fi
}

cd "$REPO_ROOT"

if [ "$DRY_RUN" -eq 0 ]; then
  require_command git
  require_command node
  require_command npm
  check_node_version
else
  echo "[dry-run] would check git, node, npm, and Node.js >= 20"
fi

if [ "$SKIP_NPM_CI" -eq 0 ]; then
  run npm ci
else
  echo "+ npm ci (skipped)"
fi

run npm run build
run npm install -g .
run agentsync --help

if [ "$DRY_RUN" -eq 1 ]; then
  echo "agentsync installation dry run complete."
else
  echo "agentsync installation complete."
fi
