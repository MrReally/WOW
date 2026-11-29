# Windows agent development environment

The dedicated Windows host runs SEVER development without changing the GitHub repository, the `master` integration branch, or the production deployment process. It replaces the Mac as the machine that stores active worktrees, dependencies, and development databases.

## Responsibilities

| Component | Responsibility |
|---|---|
| GitHub | Canonical source code and published history |
| Windows host | Agent worktrees, test database, dependencies, verification logs |
| `master` | Existing integration branch |
| Production | Separate runtime updated by the existing deployment process |
| Mac or phone | Chat and operator access only after migration |

## Required software

- Windows 11 with PowerShell 7 recommended
- Git for Windows
- Node.js 20 or newer
- pnpm 10.33.0 through Corepack
- PostgreSQL 17 server and client tools (default `C:\Program Files\PostgreSQL\17\bin`; override with `SEVER_PG_BIN`)
- GitHub SSH access for the repository

WSL and Docker are not required. The full gate starts an isolated native PostgreSQL cluster on demand at `127.0.0.1:55432`, stored under `state/isolated-pg17`. It verifies the server data directory before any database writes. Each full run drops and recreates only `sever_test` in that verified cluster; do not put useful data there. The separate `sever` database in this cluster supports a negative test. Cluster authentication trusts local connections, so it must listen only on loopback and contain no real data.

## First installation

Open PowerShell and run:

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
git clone git@github.com:MrReally/WOW.git C:\ServerApps\SEVER-dev\repo
cd C:\ServerApps\SEVER-dev\repo
.\scripts\agent\bootstrap-windows.ps1
```

The bootstrap script validates the environment, creates runtime directories, installs locked dependencies, starts the isolated test database on demand, applies migrations, and runs the initial verification gate. It does not alter production and does not push to GitHub.

## Git and line endings

The bootstrap configures this repository with `core.autocrlf=false` and `core.eol=lf`. This prevents Windows checkouts from rewriting shell scripts and generating large line-ending-only diffs.

## Agent isolation

The control clone at `C:\ServerApps\SEVER-dev\repo` is used only to fetch, create worktrees, and run integration commands. Feature code is edited in a worktree under `C:\ServerApps\SEVER-dev\worktrees`.

Each task branch follows `agent/<agent-name>-<task-id>` and is based on current `origin/master`, not on a possibly stale local `master`.

## Verification levels

- `Quick`: install, typecheck, and boundary checks.
- `Full`: Quick checks plus database start, migrations, API tests, and build.

The integration gate always uses `Full`. API tests require `TEST_DATABASE_URL=postgres://sever:sever@127.0.0.1:55432/sever_test` and `SEVER_TEST_PGDATA` pointing to the absolute isolated cluster directory. The gate sets and validates both, and runs test files serially. Do not run two full gates concurrently: both use the disposable `sever_test` database. After a Windows restart, running the gate starts the cluster again; verify that recovery explicitly before declaring migration complete.

## Publishing to master

`merge-check.ps1` creates a new uniquely named integration worktree on each run, rebases the source branch onto current `origin/master`, and runs the full gate. Prior integration worktrees are retained for inspection; clean them up deliberately after review. Without `-PushToMaster`, it stops after verification. When publication has been requested, repeat the command with `-PushToMaster`. The script pushes only the verified integration `HEAD` to `origin/master` and never force-pushes.

## Removing development from the Mac

Do not remove the Mac repository until all of these are true:

1. Every required Mac-only change is committed and available on GitHub.
2. A fresh Windows clone passes the full verification gate.
3. A test task has been completed, handed off, integrated, and pushed from Windows.
4. Windows has been restarted and the environment recovered successfully.
5. Local database dumps, `.env` values, generated assets, and backups have been classified and preserved or intentionally discarded.
6. A clean clone from GitHub can reproduce the application without any file from the Mac repository.

Only then may the Mac worktrees, repository, development database volumes, and tool caches be removed.
