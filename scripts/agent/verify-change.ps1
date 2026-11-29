[CmdletBinding()]
param(
  [ValidateSet("Quick", "Full")][string]$Level = "Full",
  [switch]$SkipInstall
)

. (Join-Path $PSScriptRoot "common.ps1")
Assert-Command git
Assert-Command node
Assert-Command corepack

$repoRoot = Get-SeverRepoRoot
$hostRoot = Get-SeverHostRoot -RepoRoot $repoRoot
$reportDir = Join-Path $hostRoot "state\verification"
New-StateDirectory -Path $reportDir
$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$branchSafe = ((& git branch --show-current).Trim() -replace "[^A-Za-z0-9._-]", "-")
$report = Join-Path $reportDir "$timestamp-$branchSafe.log"

Start-Transcript -Path $report -Force | Out-Null
try {
  Push-Location $repoRoot
  try {
    Write-Host "Verification level: $Level"
    Write-Host "Commit: $(& git rev-parse HEAD)"
    Write-Host "Branch: $(& git branch --show-current)"
    Invoke-Checked "Activate repository pnpm version" { corepack prepare pnpm@10.33.0 --activate }
    if (-not $SkipInstall) { Invoke-Checked "Install locked dependencies" { pnpm install --frozen-lockfile } }
    Invoke-Checked "Typecheck all packages" { pnpm -r lint }
    Invoke-Checked "Check module boundaries" { pnpm boundaries }
    if ($Level -eq "Full") {
      Assert-Command docker
      $previousDatabaseUrl = $env:DATABASE_URL
      try {
        $env:DATABASE_URL = "postgres://sever:sever@localhost:55432/sever_agent_test"
        Invoke-Checked "Start isolated test PostgreSQL" { docker compose -p sever-agent-test -f scripts/agent/compose.test.yml up -d --wait db }
        Invoke-Checked "Apply test database migrations" { pnpm api:migrate }
        Invoke-Checked "Run API tests" { pnpm --filter @sever/api test }
      }
      finally { $env:DATABASE_URL = $previousDatabaseUrl }
      Invoke-Checked "Run web tests" { pnpm --filter @sever/web test }
      Invoke-Checked "Build all packages" { pnpm build }
    }
    Write-Host "`nVERIFICATION PASSED" -ForegroundColor Green
  }
  finally { Pop-Location }
}
finally { Stop-Transcript | Out-Null }

Write-Host "Report: $report"
