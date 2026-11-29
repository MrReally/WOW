# SEVER Windows migration handoff

Status: preparation only. Windows bootstrap, full verification, production access, and Mac cleanup have not been completed. Do not delete any Mac repository, worktree, database volume, backup, or credentials until the migration checklist in `docs/windows-agent-development.md` is complete.

The user will run Codex locally on the Windows host. Preserve the existing GitHub repository and master publishing process. Code and task handoffs should be portable between agents; secrets and live databases must not be committed.

## Known Mac work requiring preservation

Inventory observed on 2026-11-29; refresh before acting because other sessions may change it:

- `/Users/kravts/Documents/SEVER-App`: branch `codex/telegram-project-workflows`, numerous tracked and untracked changes. Some finance and Telegram changes overlap published commits; other changes may be independent. Compare individually to current `origin/master`, preserve anything not already published, and do not reset or clean.
- `/Users/kravts/Documents/SEVER-App-r3-worker`: branch `codex/r3-durable-worker`, uncommitted site integration worker changes including two untracked files. Preserve them before any cleanup. Site integration must not be restarted from scratch.
- `/Users/kravts/.codex/worktrees/new-design/SEVER-App`: branch `codex/new-design`, reported 16 commits ahead of its tracked remote. Determine which are required and preserve unpublished commits.
- `/Users/kravts/Documents/SEVER-App-r2-webhook-recovery`: branch `codex/r2-webhook-recovery`, clean but reported ahead of its tracked remote. Check ancestry before deleting anything.

These are leads, not a complete inventory. Inspect all registered worktrees, local branches, ignored/untracked files, database volumes and backups. Do not place secrets or customer data in Git.

## First Windows session

1. Confirm the correct host, installed tools, GitHub authentication, Docker isolation and the active Codex permission profile. Never print tokens or private keys.
2. Fetch current `origin/master` and inspect branch/worktree state. Read `AGENTS.md`, this file and `docs/windows-agent-development.md`.
3. Bootstrap a separate development environment and verify the isolated test database is actually isolated. Treat the scripts as unvalidated until tested on Windows.
4. Reconcile and transfer every required unpublished Mac change. Verify recovered contents and Git history on Windows before cleaning the Mac.
5. Run a real task and end-to-end verification; confirm recovery after Windows restart. Report what was tested, what remains, and blockers.
