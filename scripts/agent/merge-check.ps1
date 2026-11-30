[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidatePattern("^agent/[A-Za-z0-9._/-]+$")]
  [string]$SourceBranch,
  [switch]$PushToMaster
)

. (Join-Path $PSScriptRoot "common.ps1")

$repoRoot = Get-SeverRepoRoot
$hostRoot = Get-SeverHostRoot -RepoRoot $repoRoot
$integrationPath = Join-Path $hostRoot "worktrees\integration"
$integrationBranch = "integration/verify"

Push-Location $repoRoot
try {
  Assert-CleanWorktree
  Invoke-Checked "Fetch remote branches" { git fetch origin --prune }

  if (-not (Test-GitRef -Ref "refs/heads/$SourceBranch")) {
    if (Test-GitRef -Ref "refs/remotes/origin/$SourceBranch") {
      Invoke-Checked "Create local source branch" { git branch $SourceBranch "origin/$SourceBranch" }
    }
    else { throw "Source branch '$SourceBranch' was not found locally or on origin." }
  }

  if (Test-Path $integrationPath) {
    Invoke-Checked "Remove previous clean integration worktree" { git worktree remove $integrationPath }
  }
  if (Test-GitRef -Ref "refs/heads/$integrationBranch") {
    Invoke-Checked "Delete previous integration branch" { git branch -D $integrationBranch }
  }

  Invoke-Checked "Create integration branch from task" {
    git worktree add -b $integrationBranch $integrationPath $SourceBranch
  }

  Push-Location $integrationPath
  try {
    Invoke-Checked "Rebase task onto current origin/master" { git rebase origin/master }
    & (Join-Path $integrationPath "scripts\agent\verify-change.ps1") -Level Full
    if ($PushToMaster) {
      Invoke-Checked "Publish verified HEAD to master" { git push origin HEAD:master }
      Write-Host "Verified change pushed to origin/master." -ForegroundColor Green
    }
    else {
      Write-Host "`nVerification complete. Nothing was pushed." -ForegroundColor Yellow
      Write-Host "Review the integration worktree, then rerun with -PushToMaster."
    }
  }
  finally { Pop-Location }
}
finally { Pop-Location }
