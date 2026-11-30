[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][ValidatePattern("^[a-z0-9-]+$")][string]$Agent,
  [Parameter(Mandatory = $true)][ValidatePattern("^[A-Za-z0-9._-]+$")][string]$TaskId,
  [Parameter(Mandatory = $true)][string]$Title
)

. (Join-Path $PSScriptRoot "common.ps1")

$repoRoot = Get-SeverRepoRoot
$hostRoot = Get-SeverHostRoot -RepoRoot $repoRoot
$branch = "agent/$Agent-$TaskId"
$worktree = Join-Path $hostRoot "worktrees\agent-$Agent"
$taskDir = Join-Path $hostRoot "state\tasks"
$taskFile = Join-Path $taskDir "$TaskId.md"

Push-Location $repoRoot
try {
  Assert-CleanWorktree
  Invoke-Checked "Fetch origin/master" { git fetch origin master --prune }
  if (Test-Path $worktree) { throw "Agent worktree path already exists: $worktree" }

  $remoteBranch = (& git ls-remote --heads origin $branch)
  if ($LASTEXITCODE -ne 0) { throw "Could not check remote task branch." }
  if ($remoteBranch) {
    Invoke-Checked "Fetch existing task branch" { git fetch origin "+refs/heads/${branch}:refs/remotes/origin/${branch}" }
    Invoke-Checked "Create worktree from existing remote branch" { git worktree add $worktree --track -b $branch "origin/$branch" }
  }
  else {
    Invoke-Checked "Create isolated task worktree" { git worktree add -b $branch $worktree origin/master }
  }

  $baseCommit = (& git -C $worktree rev-parse HEAD).Trim()
  $template = Get-Content (Join-Path $repoRoot "docs\agent-workflow\task-template.md") -Raw
  $content = $template.Replace("TASK_ID", $TaskId).Replace("TASK_TITLE", $Title).
    Replace("AGENT_NAME", $Agent).Replace("BRANCH_NAME", $branch).
    Replace("WORKTREE_PATH", $worktree).Replace("BASE_COMMIT", $baseCommit).
    Replace("CREATED_AT", (Get-Date).ToString("o"))
  New-StateDirectory -Path $taskDir
  Set-Content -Path $taskFile -Value $content -Encoding utf8
}
finally { Pop-Location }

Write-Host "`nTask ready" -ForegroundColor Green
Write-Host "Branch:    $branch"
Write-Host "Worktree:  $worktree"
Write-Host "Task file: $taskFile"
