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
    $env:NODE_USE_SYSTEM_CA = "1"
    Invoke-Checked "Check repository pnpm version" { corepack pnpm --version }
    if (-not $SkipInstall) { Invoke-Checked "Install locked dependencies" { corepack pnpm install --frozen-lockfile } }
    Invoke-Checked "Typecheck all packages" { corepack pnpm -r lint }
    Invoke-Checked "Check module boundaries" { corepack pnpm --filter @sever/api boundaries }
    if ($Level -eq "Full") {
      $previousDatabaseUrl = $env:DATABASE_URL
      $previousTestDatabaseUrl = $env:TEST_DATABASE_URL
      $previousTestData = $env:SEVER_TEST_PGDATA
      $previousConnectTimeout = $env:PGCONNECT_TIMEOUT
      try {
        . (Join-Path $PSScriptRoot "start-test-postgres.ps1")
        Invoke-Checked "Apply test database migrations" { corepack pnpm --filter @sever/api migrate }
        Invoke-Checked "Run API tests" { corepack pnpm --filter @sever/api test }
      }
      finally {
        $env:DATABASE_URL = $previousDatabaseUrl
        $env:TEST_DATABASE_URL = $previousTestDatabaseUrl
        $env:SEVER_TEST_PGDATA = $previousTestData
        $env:PGCONNECT_TIMEOUT = $previousConnectTimeout
      }
      Invoke-Checked "Run web tests" { corepack pnpm --filter @sever/web test }
      Invoke-Checked "Build all packages" { corepack pnpm -r build }
    }
    Write-Host "`nVERIFICATION PASSED" -ForegroundColor Green
  }
  finally { Pop-Location }
}
finally { Stop-Transcript | Out-Null }

Write-Host "Report: $report"
