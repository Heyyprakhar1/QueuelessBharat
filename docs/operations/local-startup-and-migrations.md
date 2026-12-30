# Local Startup, Migrations & Schema Reliability (QB-011 / QB-011-R1)

## 1. One-Command Local Startup

Use `scripts/start-dev.sh` with an explicit Python 3.12 interpreter (`QB_PYTHON`) and explicit `ENVIRONMENT` declaration:

```bash
export QB_PYTHON="$HOME/.local/share/queuelessbharat/verification/py312/bin/python"

# Verify connectivity & schema compatibility against an existing UAT database (read-only):
ENVIRONMENT=development \
  POSTGRES_SERVER=127.0.0.1 \
  POSTGRES_PORT=5435 \
  POSTGRES_DB=queueless_uat \
  POSTGRES_USER=qb \
  scripts/start-dev.sh --verify-only

# Isolated local development database with advisory-locked auto-migration:
ENVIRONMENT=development \
  POSTGRES_SERVER=127.0.0.1 \
  POSTGRES_PORT=5432 \
  POSTGRES_DB=queless_db \
  scripts/start-dev.sh --migrate
```

*(Supply `POSTGRES_PASSWORD` via your secure local environment — never commit credentials or hardcode them in scripts.)*

## 2. Startup & Migration Safety Rules

| Check / Mode | Behaviour |
|---|---|
| Direct Uvicorn startup (`app.main:app`) | FastAPI `lifespan` runs a bounded, read-only Alembic revision check (`app.db.schema_check.assert_schema_compatible`). Refuses startup with sanitized remediation guidance when the schema is outdated, uninitialized, or unknown. Never runs DDL/migrations inside lifespan. |
| `--verify-only` (default) | Verifies explicit environment, loopback DB target, connectivity, and Alembic schema head before starting Uvicorn. Never modifies the database. Required for `queueless_uat`. |
| `--migrate` | Delegates to `python -m app.db.schema_check --migrate --mode local-dev --expected-db <db> --target head`, which independently enforces Python-level authorization, acquires a bounded PostgreSQL advisory lock (`pg_try_advisory_lock`, `--lock-timeout 0.1..300s`, default `30s`), skips Alembic if already at head, and re-verifies live `current_database()` and post-upgrade revision on the same locked connection. **Permitted only** for loopback `queless_db`/`queless_demo` (`development`) and `queless_test`/`queless_demo_test` (`test`); dedicated demo DBs also enforce the read-only QB-002-R2 `qb_demo_meta.authorization_marker` check. Strictly refuses `production`, `staging`, remote hosts, `PG*` routing overrides, duplicate case-variant env keys, `DATABASE_URL`/`POSTGRES_*` conflicts, and `queueless_uat`. Mutually exclusive with `--verify-only` and `--check-only`. |
| Docker entrypoint (`backend/entrypoint.sh`) | Uses the same authorized, bounded advisory-locked runner (`--mode docker-entrypoint --expected-db <db>`) when `RUN_MIGRATIONS=true`, preventing duplicate migration execution across concurrent container startups while still refusing protected databases (`queueless_uat`, `postgres`, `template0`, `template1`). |

## 3. Health & Readiness Endpoints

- `GET /api/v1/health/live` — Process liveness (`200 {"status": "ok"}`, no DB dependency).
- `GET /api/v1/health` and `GET /api/v1/health/ready` — Database connectivity + Alembic schema readiness:
  - Connected + schema at head -> `200` (`status="ok"`, `database="connected"`, `schema_status="ready"`).
  - Connected + schema incompatible (`outdated`/`uninitialized`/`unknown_revision`) -> `503` (`status="degraded"`, `database="connected"`, `schema_status="incompatible"`).
  - Connected + schema check unavailable or timed out -> `503` (`status="degraded"`, `database="connected"`, `schema_status="unknown"`).
  - Disconnected -> `503` (`status="degraded"`, `database="disconnected"`, `schema_status="unknown"`).
  - Public responses never expose internal revision IDs or schema details.

## 4. Troubleshooting & Recovery

- **`Database schema is incompatible` on startup:** Confirm the effective DB target (`POSTGRES_SERVER`, `POSTGRES_PORT`, `POSTGRES_DB`, `DATABASE_URL`). Inspect pending revisions via `python -m alembic history` and current revision via `python -m alembic current`. Take a verified `pg_dump -Fc` backup before migrating any pre-existing UAT/operational database.
- **`unknown revision`:** Database points to a revision not in this branch's migration graph. Do **not** blindly run `alembic stamp` or reset; verify branch/database alignment first.
- **`Automatic migration refused for database 'queueless_uat'`:** Expected safeguard. Use `--verify-only` for UAT startup and run explicitly approved migrations separately after backup.
