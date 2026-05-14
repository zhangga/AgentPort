[CmdletBinding()]
param(
  [switch]$DryRun,
  [switch]$SkipNpmCi,
  [switch]$Help
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path -LiteralPath (Join-Path $PSScriptRoot "..")

function Show-Usage {
  @"
Usage: powershell -ExecutionPolicy Bypass -File .\scripts\install-local.ps1 [options]

Install AgentSync from this source checkout.

Options:
  -DryRun       Print the commands without running them.
  -SkipNpmCi    Skip dependency installation.
"@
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
  if ($DryRun) {
    return
  }

  & $Action
  if ($LASTEXITCODE -ne 0) {
    throw "Command failed: $Display"
  }
}

if ($PSBoundParameters.ContainsKey("Help")) {
  Show-Usage
  exit 0
}

Set-Location -LiteralPath $RepoRoot

if (-not $DryRun) {
  Assert-Command git
  Assert-Command node
  Assert-Command npm

  $nodeMajor = [int](& node -p "process.versions.node.split('.')[0]")
  if ($nodeMajor -lt 20) {
    throw "Node.js 20 or newer is required. Current major version: $nodeMajor"
  }
} else {
  Write-Host "[dry-run] would check git, node, npm, and Node.js >= 20"
}

if (-not $SkipNpmCi) {
  Invoke-InstallStep "npm ci" { npm ci }
} else {
  Write-Host "+ npm ci (skipped)"
}

Invoke-InstallStep "npm run build" { npm run build }
Invoke-InstallStep "npm install -g ." { npm install -g . }
Invoke-InstallStep "agentsync --help" { agentsync --help }

if ($DryRun) {
  Write-Host "AgentSync installation dry run complete."
} else {
  Write-Host "AgentSync installation complete."
}
