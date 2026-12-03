# Native, dedicated development cluster. Never attach to an arbitrary server on the port.
$testPort = if ($env:SEVER_TEST_PORT) { [int]$env:SEVER_TEST_PORT } else { 55432 }
if ($testPort -lt 1024 -or $testPort -gt 65535) { throw "Invalid SEVER_TEST_PORT" }
$pgBin = if ($env:SEVER_PG_BIN) { $env:SEVER_PG_BIN } else { 'C:\Program Files\PostgreSQL\17\bin' }
$pgCtl = Join-Path $pgBin 'pg_ctl.exe'
$psql = Join-Path $pgBin 'psql.exe'
$initdb = Join-Path $pgBin 'initdb.exe'
foreach ($program in @($pgCtl, $psql, $initdb)) { if (-not (Test-Path -LiteralPath $program)) { throw "Missing PostgreSQL program: $program" } }
$dataDir = Join-Path $hostRoot 'state\isolated-pg17'
$log = Join-Path $hostRoot 'state\isolated-pg17.log'
New-StateDirectory -Path (Split-Path -Parent $dataDir)
if (-not (Test-Path -LiteralPath (Join-Path $dataDir 'PG_VERSION'))) {
  if ((Test-Path -LiteralPath $dataDir) -and (Get-ChildItem -Force -LiteralPath $dataDir | Select-Object -First 1)) { throw "Non-empty uninitialized cluster directory: $dataDir" }
  Invoke-Checked 'Initialize isolated PostgreSQL' { & $initdb -D $dataDir -U sever -A trust --encoding=UTF8 --no-locale }
}
& $pgCtl -D $dataDir status *> $null
if ($LASTEXITCODE -ne 0) {
  Invoke-Checked 'Start isolated PostgreSQL' { & $pgCtl -D $dataDir -l $log -o "-h 127.0.0.1 -p $testPort" -w start }
}
$env:PGCONNECT_TIMEOUT = '5'
$actualDir = (& $psql -X -h 127.0.0.1 -p $testPort -U sever -d postgres -At -v ON_ERROR_STOP=1 -c "SELECT current_setting('data_directory') WHERE host(inet_server_addr())='127.0.0.1' AND inet_server_port()=$testPort;")
if ($LASTEXITCODE -ne 0 -or -not $actualDir -or [IO.Path]::GetFullPath($actualDir.Trim()).TrimEnd('\') -ne [IO.Path]::GetFullPath($dataDir).TrimEnd('\')) { throw 'Requested port does not belong to the dedicated SEVER test cluster; refusing all database operations.' }
Invoke-Checked 'Remove previous disposable test database' { & (Join-Path $pgBin 'dropdb.exe') -h 127.0.0.1 -p $testPort -U sever --if-exists sever_test }
foreach ($db in @('sever_test', 'sever')) {
  $exists = (& $psql -X -h 127.0.0.1 -p $testPort -U sever -d postgres -At -v ON_ERROR_STOP=1 -c "SELECT 1 FROM pg_database WHERE datname='$db'")
  if ($LASTEXITCODE -ne 0) { throw 'Could not inspect test databases.' }
  if ($exists -ne '1') { Invoke-Checked "Create isolated database $db" { & (Join-Path $pgBin 'createdb.exe') -h 127.0.0.1 -p $testPort -U sever $db } }
}
$env:SEVER_TEST_PGDATA = $dataDir
$env:TEST_DATABASE_URL = "postgres://sever:sever@127.0.0.1:${testPort}/sever_test"
$env:DATABASE_URL = $env:TEST_DATABASE_URL

