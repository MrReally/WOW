[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$TaskId,
  [Parameter(Mandatory = $true)][string]$FromAgent,
  [Parameter(Mandatory = $true)][string]$Summary
)

. (Join-Path $PSScriptRoot "common.ps1")

$repoRoot = Get-SeverRepoRoot
$hostRoot = Get-SeverHostRoot -RepoRoot $repoRoot
$handoffDir = Join-Path $hostRoot "state\handoffs"
New-StateDirectory -Path $handoffDir

$branch = (& git branch --show-current).Trim()
if (-not $branch) { throw "The current worktree is in detached HEAD state." }
$commit = (& git rev-parse HEAD).Trim()
$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$output = Join-Path $handoffDir "$TaskId-$timestamp.md"

$template = Get-Content (Join-Path $repoRoot "docs\agent-workflow\handoff-template.md") -Raw
$content = $template.Replace("TASK_ID", $TaskId).Replace("BRANCH_NAME", $branch).
  Replace("FROM_AGENT", $FromAgent).Replace("CURRENT_COMMIT", $commit).
  Replace("CREATED_AT", (Get-Date).ToString("o")).
  Replace("Summarize completed behavior, not just files edited.", $Summary)

$status = (& git status --short) -join "`n"
$diff = (& git diff --stat) -join "`n"
$content += "`n## Current Git state`n`n```text`n$status`n`n$diff`n```n"
Set-Content -Path $output -Value $content -Encoding utf8
Write-Host "Handoff created: $output" -ForegroundColor Green
