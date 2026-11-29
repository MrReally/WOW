[CmdletBinding()]
param(
  [ValidateSet("Quick", "Full")][string]$Verification = "Full",
  [switch]$SkipInstall
)

. (Join-Path $PSScriptRoot "common.ps1")

Assert-Command git
Assert-Command node
Assert-Command corepack

$repoRoot = Get-SeverRepoRoot
$hostRoot = Get-SeverHostRoot -RepoRoot $repoRoot
Write-Host "SEVER repository: $repoRoot"
Write-Host "SEVER host root:  $hostRoot"

$nodeMajor = [int]((& node --version).TrimStart("v").Split(".")[0])
if ($nodeMajor -lt 20) { throw "Node.js 20 or newer is required. Found $(& node --version)." }

$env:NODE_USE_SYSTEM_CA = "1"
Invoke-Checked "Check repository pnpm version" { corepack pnpm --version }

Push-Location $repoRoot
try {
  git config core.autocrlf false
  git config core.eol lf
  foreach ($relative in @("worktrees", "state\tasks", "state\handoffs", "state\verification")) {
    New-StateDirectory -Path (Join-Path $hostRoot $relative)
  }
  if (-not $SkipInstall) { Invoke-Checked "Install locked dependencies" { corepack pnpm install --frozen-lockfile } }
  & (Join-Path $PSScriptRoot "verify-change.ps1") -Level $Verification -SkipInstall
}
finally { Pop-Location }

Write-Host "`nWindows development host is ready." -ForegroundColor Green
