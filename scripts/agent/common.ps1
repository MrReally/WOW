Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Get-SeverRepoRoot {
  $root = (& git rev-parse --show-toplevel 2>$null)
  if (-not $root) { throw "Run this command from a SEVER Git working tree." }
  return $root.Trim()
}

function Get-SeverHostRoot {
  param([string]$RepoRoot)
  if ($env:SEVER_DEV_ROOT) { return [System.IO.Path]::GetFullPath($env:SEVER_DEV_ROOT) }
  $parent = Split-Path -Parent $RepoRoot
  if ((Split-Path -Leaf $RepoRoot) -eq "repo") { return $parent }
  if ((Split-Path -Leaf $parent) -eq "worktrees") { return (Split-Path -Parent $parent) }
  return (Join-Path $parent "SEVER-dev")
}

function Assert-Command {
  param([Parameter(Mandatory = $true)][string]$Name)
  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "Required command '$Name' is not installed or is not on PATH."
  }
}

function Invoke-Checked {
  param(
    [Parameter(Mandatory = $true)][string]$Label,
    [Parameter(Mandatory = $true)][scriptblock]$Command
  )
  Write-Host "`n==> $Label" -ForegroundColor Cyan
  & $Command
  if ($LASTEXITCODE -ne 0) { throw "$Label failed with exit code $LASTEXITCODE." }
}

function Assert-CleanWorktree {
  $changes = (& git status --porcelain)
  if ($changes) { throw "The current working tree is not clean. Commit or move its changes before continuing." }
}

function Test-GitRef {
  param([Parameter(Mandatory = $true)][string]$Ref)
  & git show-ref --verify --quiet $Ref
  return $LASTEXITCODE -eq 0
}

function New-StateDirectory {
  param([Parameter(Mandatory = $true)][string]$Path)
  New-Item -ItemType Directory -Force -Path $Path | Out-Null
}
