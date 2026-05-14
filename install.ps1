[CmdletBinding()]
param(
  [string]$Repo,
  [string]$Ref,
  [string]$InstallDir,
  [switch]$DryRun,
  [switch]$SkipNpmCi,
  [switch]$Help
)

$ErrorActionPreference = "Stop"

function Show-Usage {
  @"
Usage:
  irm <install-url> | iex
  powershell -ExecutionPolicy Bypass -File .\install.ps1 [options]

Download or update AgentSync source, then install it globally.
Calls scripts/install-local.ps1 after the source checkout is ready.

Options:
  -Repo <url>       Git repository URL. Defaults to AGENTSYNC_REPO or the public repo.
  -Ref <ref>        Git branch, tag, or ref. Defaults to AGENTSYNC_REF or main.
  -InstallDir <p>   Source checkout directory. Defaults to AGENTSYNC_INSTALL_DIR.
  -DryRun           Print commands without cloning or installing.
  -SkipNpmCi        Skip dependency installation in the final install step.
"@
}

function Get-EnvFlag {
  param([string]$Name)

  $value = [Environment]::GetEnvironmentVariable($Name)
  return $value -in @("1", "true", "TRUE", "True", "yes", "YES", "Yes")
}

function Assert-Command {
  param([string]$Name)

  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "Missing required command: $Name"
  }
}

function Invoke-InstallStep {
  param(
    [string]$Display,
    [scriptblock]$Action
  )

  Write-Host "+ $Display"
  if ($script:DryRun) {
    return
  }

  & $Action
  if ($LASTEXITCODE -ne 0) {
    throw "Command failed: $Display"
  }
}

if ($Help) {
  Show-Usage
  exit 0
}

if (-not $Repo) {
  $Repo = $env:AGENTSYNC_REPO
}
if (-not $Repo) {
  $Repo = "https://github.com/zhangga/agentsync.git"
}

if (-not $Ref) {
  $Ref = $env:AGENTSYNC_REF
}
if (-not $Ref) {
  $Ref = "main"
}

if (-not $InstallDir) {
  $InstallDir = $env:AGENTSYNC_INSTALL_DIR
}
if (-not $InstallDir) {
  $installRoot = if ($env:LOCALAPPDATA) {
    Join-Path $env:LOCALAPPDATA "AgentSync"
  } else {
    Join-Path $HOME ".agentsync"
  }
  $InstallDir = Join-Path $installRoot "source\agentsync"
}

if (Get-EnvFlag "AGENTSYNC_DRY_RUN") {
  $DryRun = $true
}
if (Get-EnvFlag "AGENTSYNC_SKIP_NPM_CI") {
  $SkipNpmCi = $true
}

if ($DryRun) {
  Write-Host "[dry-run] would check git, node, npm, and Node.js >= 20"
  Write-Host "+ git clone $Repo $InstallDir"
  Write-Host "+ git -C $InstallDir fetch --tags origin"
  Write-Host "+ git -C $InstallDir checkout $Ref"
  Write-Host "+ git -C $InstallDir pull --ff-only origin $Ref"
  if ($SkipNpmCi) {
    Write-Host "+ npm ci (skipped)"
  } else {
    Write-Host "+ npm ci"
  }
  Write-Host "+ npm run build"
  Write-Host "+ npm install -g ."
  Write-Host "+ agentsync --help"
  Write-Host "AgentSync install dry run complete."
  exit 0
}

Assert-Command git
Assert-Command node
Assert-Command npm

$nodeMajor = [int](& node -p "process.versions.node.split('.')[0]")
if ($nodeMajor -lt 20) {
  throw "Node.js 20 or newer is required. Current major version: $nodeMajor"
}

if (Test-Path -LiteralPath (Join-Path $InstallDir ".git")) {
  Invoke-InstallStep "git -C $InstallDir fetch --tags origin" {
    git -C $InstallDir fetch --tags origin
  }
} else {
  $parent = Split-Path -Parent $InstallDir
  Invoke-InstallStep "New-Item -ItemType Directory -Force $parent" {
    New-Item -ItemType Directory -Force -Path $parent | Out-Null
  }
  Invoke-InstallStep "git clone $Repo $InstallDir" {
    git clone $Repo $InstallDir
  }
  Invoke-InstallStep "git -C $InstallDir fetch --tags origin" {
    git -C $InstallDir fetch --tags origin
  }
}

Invoke-InstallStep "git -C $InstallDir checkout $Ref" {
  git -C $InstallDir checkout $Ref
}

& git -C $InstallDir ls-remote --exit-code --heads origin $Ref *> $null
if ($LASTEXITCODE -eq 0) {
  Invoke-InstallStep "git -C $InstallDir pull --ff-only origin $Ref" {
    git -C $InstallDir pull --ff-only origin $Ref
  }
}

if ($SkipNpmCi) {
  Invoke-InstallStep "powershell -ExecutionPolicy Bypass -File scripts\install-local.ps1 -SkipNpmCi" {
    powershell -ExecutionPolicy Bypass -File (Join-Path $InstallDir "scripts\install-local.ps1") -SkipNpmCi
  }
} else {
  Invoke-InstallStep "powershell -ExecutionPolicy Bypass -File scripts\install-local.ps1" {
    powershell -ExecutionPolicy Bypass -File (Join-Path $InstallDir "scripts\install-local.ps1")
  }
}
