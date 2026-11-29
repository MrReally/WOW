#!/usr/bin/env bash
# Read-only inventory. Output contains filenames and branch names, potentially sensitive.
set -u
umask 077
repo="${1:-$HOME/Documents/SEVER-App}"
out="${2:-$HOME/sever-migration-inventory-$(date +%Y%m%d-%H%M%S).txt}"
if ! git -C "$repo" rev-parse --git-dir >/dev/null 2>&1; then echo "Not a Git repository: $repo" >&2; exit 1; fi
{
  echo "Inventory generated: $(date -u)"
  echo "Repository: $repo"
  echo '=== Git worktrees ==='
  git -C "$repo" worktree list --porcelain
  echo '=== Local branches ==='
  git -C "$repo" branch -vv
  echo '=== Stashes ==='
  git -C "$repo" stash list
  while IFS= read -r line; do
    case "$line" in
      'worktree '*)
        wt="${line#worktree }"
        printf '\n=== Worktree status and ignored paths: %s ===\n' "$wt"
        git -C "$wt" status --short --untracked-files=all --ignored=matching 2>&1
        ;;
    esac
  done < <(git -C "$repo" worktree list --porcelain)
  echo '=== Docker volumes (names only) ==='
  if command -v docker >/dev/null 2>&1; then docker volume ls --format '{{.Name}}' 2>&1; else echo 'Docker CLI unavailable'; fi
  echo '=== PostgreSQL services (names/status only) ==='
  if command -v brew >/dev/null 2>&1; then brew services list 2>&1; else echo 'Homebrew unavailable'; fi
  echo '=== Candidate backup/config paths (names and metadata only) ==='
  for base in "$HOME/Documents" "$HOME/Downloads" "$HOME/.codex"; do
    [ -d "$base" ] || continue
    find "$base" -maxdepth 6 \( -name node_modules -o -name .git -o -name Library \) -prune -o -type f \( -iname '*.dump' -o -iname '*.backup' -o -iname '*.sql' -o -iname '*.sql.gz' -o -name '.env' -o -name '.env.*' -o -iname '*backup*' \) -exec stat -f '%z %Sm %N' -t '%Y-%m-%dT%H:%M:%S%z' {} \; 2>/dev/null
  done
} > "$out"
printf 'Inventory saved locally: %s\n' "$out"
printf '%s\n' 'Review filenames for sensitive information before transferring. No file contents or credentials were collected.'
