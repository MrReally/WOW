# SEVER agent development workflow

This directory defines the portable development workflow used by agents on the dedicated Windows development host. GitHub remains the source of truth and `master` remains the integration branch.

## Invariants

- Agents never develop directly in the control clone or in `master`.
- Every task gets its own branch and Git worktree.
- A task can be handed to another agent using a task record and handoff report.
- Only the integration worktree may prepare a change for `master`.
- Pushing to `master` always requires an explicit `-PushToMaster` switch.
- Production data, `.env` files, database volumes, backups, logs, and runtime state are never committed.
- `docs/site-order-api.md` must be updated with any relevant integration API change, as required by the root `AGENTS.md`.

## Windows directory layout

```text
C:\ServerApps\SEVER-dev\
  repo\                 control clone; no feature development
  worktrees\
    agent-a\
    agent-b\
    integration\
  state\
    tasks\
    handoffs\
    verification\
```

The runtime directories are intentionally outside the repository. The repository contains only templates and scripts needed to recreate them.

## Normal task lifecycle

1. Run `scripts/agent/bootstrap-windows.ps1` once on the Windows host.
2. Start a task with `scripts/agent/start-task.ps1` from the control clone.
3. Give the selected agent the worktree path and generated task file.
4. Run `scripts/agent/verify-change.ps1` inside the task worktree.
5. If the agent changes, run `scripts/agent/handoff-task.ps1`.
6. Commit the completed task in its own branch.
7. Run `scripts/agent/merge-check.ps1` from the control clone.
8. Add `-PushToMaster` only when publication has been requested and the report has been reviewed.

## Example

```powershell
cd C:\ServerApps\SEVER-dev\repo
.\scripts\agent\start-task.ps1 -Agent a -TaskId SEVER-2026-041 -Title "Account balance adjustment"

cd C:\ServerApps\SEVER-dev\worktrees\agent-a
.\scripts\agent\verify-change.ps1
.\scripts\agent\handoff-task.ps1 -TaskId SEVER-2026-041 -FromAgent a -Summary "Implementation complete"

cd C:\ServerApps\SEVER-dev\repo
.\scripts\agent\merge-check.ps1 -SourceBranch agent/a-SEVER-2026-041
```

The final push is a separate command:

```powershell
.\scripts\agent\merge-check.ps1 -SourceBranch agent/a-SEVER-2026-041 -PushToMaster
```

## Agent startup checklist

Before editing code, an agent must read:

1. the root `AGENTS.md`;
2. the generated task record in the host `state\tasks` directory;
3. the latest handoff file, when present;
4. `git status`, the current branch, and the diff from the base commit;
5. the most recent verification report.

The task record is operational context, not a replacement for committed product documentation.
