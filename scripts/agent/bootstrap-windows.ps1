[CmdletBinding()]
param(
  [ValidateSet("Quick", "Full")][string]$Verification = "Full",
  [switch]$SkipInstall
)

. (Join-Path $PSScriptRoot "common.ps1")

Assert-Command git
Assert-Command node
Assert-Command corepack
Assert-Command docker

$repoRoot = Get-SeverRepoRoot
$hostRoot = Get-SeverHostRoot -RepoRoot $repoRoot
Write-Host "SEVER repository: $repoRoot"
Write-Host "SEVER host root:  $hostRoot"

$nodeMajor = [int]((& node --version).TrimStart("v").Split(".")[0])
if ($nodeMajor -lt 20) { throw "Node.js 20 or newer is required. Found $(& node --version)." }

Invoke-Checked "Verify Docker engine" { docker info | Out-Null }
Invoke-Checked "Enable Corepack" { corepack enable }
Invoke-Checked "Activate repository pnpm version" { corepack prepare pnpm@10.33.0 --activate }

Push-Location $repoRoot
try {
  git config core.autocrlf false
  git config core.eol lf
  foreach ($relative in @("worktrees", "state\tasks", "state\handoffs", "state\verification")) {
    New-StateDirectory -Path (Join-Path $hostRoot $relative)
  }
  if (-not $SkipInstall) { Invoke-Checked "Install locked dependencies" { pnpm install --frozen-lockfile } }
  & (Join-Path $PSScriptRoot "verify-change.ps1") -Level $Verification -SkipInstall
}
finally { Pop-Location }

Write-Host "`nWindows development host is ready." -ForegroundColor Green
