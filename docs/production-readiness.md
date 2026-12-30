# Production readiness

This checklist keeps the live app safe before real warehouse and project data is entered.

## Required environment

- `NODE_ENV=production`
- `DATABASE_URL` points to the live Postgres database.
- `AUTH_DEV_BYPASS=false`
- `TELEGRAM_BOT_TOKEN` is set for Telegram Mini App auth.
- `SEED_ON_START=false` for the live database.
- `ALLOW_DATA_RESET=false` unless you are intentionally wiping a non-live database.
- `BACKUP_DIR` points to a persistent encrypted volume (default in Docker: `/var/lib/sever/backups`).
- `ALLOW_DATA_RESTORE=false` normally. Set it to `true` only for a planned restore window, then turn it off again.
- `WEB_DIST` points to the built web bundle if the API serves static files.

## Routing

The app is a single-page application served from the same origin as the API.

- `/apex`, `/warehouse`, `/projects`, `/contractors`, `/finance`, and `/me` must return `index.html`.
- `/api/*` must remain API JSON routes.
- `/health` must remain the health endpoint.
- `/calendar/*.ics` must remain calendar feed routes.
- Static assets under the web bundle must be served directly.

If a reverse proxy serves static files itself, configure fallback to `index.html` only for SPA paths. If the API serves the web bundle, proxy all app requests to the API.

## Smoke check

Run this after each deploy:

```bash
pnpm smoke:prod
```

Or against any host:

```bash
pnpm smoke -- https://your-host.example
```

The smoke check verifies `/health`, SPA fallback routes, API JSON 404 behavior, `/api/people/me`, and a bad calendar token.

## Client document exclusions (estimate editor)

Finance keeps presentation-only exclusions in the additive
`finance.project_estimate_exclusions` table. Unlike the existing `is_hidden`
merge marker, excluding a position from the client document keeps its internal
cost, staffing, warehouse reservations and ledger entries. The exclusion is
keyed to the operational source (or the manual estimate row) and survives source
snapshot regeneration. Older clients that omit `clientExcluded` do not clear it.
Historical invoice versions remain their original snapshots.

Deploy API and web together after a verified backup and prior-schema rehearsal.
Rollback to an older app image is schema-safe: leave the additive table intact,
and do not restore or delete operational records. The older code does not read
this table, so regenerating a current document on that rollback can show omitted
positions again (and may include their sale amount if it later changed). During
such a rollback, use already saved document snapshots and pause regeneration
until the corrected version is restored. Returning to the newer image honors the
persisted decisions again; no historical snapshot is rewritten.

## Backup policy

- Create a daily Postgres backup with retention appropriate for live operations.
- Create a manual backup before every large Warehouse CSV import.
- Test restore at least once on a separate test database before treating the live database as safe for real filling.

Example manual backup:

```bash
pg_dump "$DATABASE_URL" > "sever-backup-$(date +%Y-%m-%d-%H%M).sql"
```

Project command (custom-format backup plus immediate integrity check):

```bash
pnpm db:backup
```

Backups are written to the ignored `backups/` directory. Copy them to encrypted off-machine storage according to the deployment retention policy.

Owners can also use **Settings → Резервные копии**:

- **Скачать резервную копию** streams a verified PostgreSQL custom-format dump containing every module schema.
- **Восстановить базу** accepts only a valid custom-format dump, enters maintenance mode, creates a server-side pre-restore safety dump, and restores in one transaction.
- Production restore is unavailable until `ALLOW_DATA_RESTORE=true`; downloading backups remains available.
- Grant `data.backup` and especially `data.restore` only to trusted administrators. Backup files contain personal data and active session records.

The production image includes matching PostgreSQL 16 backup tools. Keep the `sever_backups` volume persistent and copy important backups off the application host.

Example restore rehearsal:

```bash
createdb sever_restore_test
psql sever_restore_test < sever-backup.sql
```
