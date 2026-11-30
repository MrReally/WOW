[CmdletBinding()]
param()

. (Join-Path $PSScriptRoot "common.ps1")
$repoRoot = Get-SeverRepoRoot
$hostRoot = Get-SeverHostRoot -RepoRoot $repoRoot

Write-Host "Repository: $repoRoot"
Write-Host "Host root:  $hostRoot"
Write-Host "Branch:     $((& git branch --show-current).Trim())"
Write-Host "Commit:     $((& git rev-parse --short HEAD).Trim())"
Write-Host "`nWorktrees" -ForegroundColor Cyan
git worktree list
Write-Host "`nWorking tree" -ForegroundColor Cyan
git status --short --branch

foreach ($name in @("tasks", "handoffs", "verification")) {
  $path = Join-Path $hostRoot "state\$name"
  Write-Host "`nLatest $name" -ForegroundColor Cyan
  if (Test-Path $path) {
    Get-ChildItem $path -File | Sort-Object LastWriteTime -Descending | Select-Object -First 5 Name, LastWriteTime
  }
  else { Write-Host "Not created yet." }
}
