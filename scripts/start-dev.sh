#!/usr/bin/env bash
# QueuelessBharat — Safe Local Development & UAT Backend Launcher (QB-011-R1)
#
# Modes (mutually exclusive):
#   --verify-only  Check connectivity & schema compatibility only (required for UAT).
#   --migrate      Delegate authorized advisory-locked Alembic upgrade to Python
#                  (`python -m app.db.schema_check --migrate --mode local-dev`).
#   (default)      Verify connectivity & schema; fail clearly with guidance if outdated.
#
# Options:
#   --host <host>        Uvicorn bind host (default: 127.0.0.1)
#   --port <port>        Uvicorn bind port (default: 8001)
#   --lock-timeout <s>   Advisory lock acquisition timeout seconds (default: 30)
#   --no-reload          Disable Uvicorn --reload
#   --check-only         Run preflight checks without migrating or launching Uvicorn
#   -h, --help           Show usage
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND_DIR="${PROJECT_ROOT}/backend"

MODE=""
CHECK_ONLY="false"
UVICORN_HOST="127.0.0.1"
UVICORN_PORT="8001"
LOCK_TIMEOUT=""
RELOAD_FLAG="--reload"

usage() {
  cat <<'EOF'
Usage: scripts/start-dev.sh [options]

Options:
  --verify-only         Verify DB connectivity and schema compatibility only (never migrates).
                        Use this mode for UAT databases such as queueless_uat.
  --migrate             Apply pending Alembic migrations via Python-authorized advisory lock
                        ONLY for isolated local dev/test databases on loopback hosts.
                        Mutually exclusive with --verify-only and --check-only.
  --check-only          Run read-only environment, connectivity, and schema checks, then exit.
                        Cannot be combined with --migrate.
  --lock-timeout <sec>  Bounded advisory lock wait timeout for --migrate (0.1..300s).
  --host <host>         Uvicorn bind host (default: 127.0.0.1).
  --port <port>         Uvicorn bind port (default: 8001).
  --no-reload           Start Uvicorn without --reload.
  -h, --help            Show this help message.

Environment:
  ENVIRONMENT           REQUIRED explicitly (development, dev, local, test, testing).
  QB_PYTHON             Optional explicit Python interpreter path.
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --verify-only)
      if [ "${MODE}" = "migrate" ]; then
        echo "[start-dev:ERROR] Conflicting options: --verify-only and --migrate cannot be combined." >&2
        exit 2
      fi
      MODE="verify"
      shift
      ;;
    --migrate)
      if [ "${MODE}" = "verify" ]; then
        echo "[start-dev:ERROR] Conflicting options: --migrate and --verify-only cannot be combined." >&2
        exit 2
      fi
      MODE="migrate"
      shift
      ;;
    --check-only)
      CHECK_ONLY="true"
      shift
      ;;
    --lock-timeout)
      LOCK_TIMEOUT="${2:-}"
      shift 2
      ;;
    --host)
      UVICORN_HOST="${2:-}"
      shift 2
      ;;
    --port)
      UVICORN_PORT="${2:-}"
      shift 2
      ;;
    --no-reload)
      RELOAD_FLAG=""
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "[start-dev:ERROR] Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

MODE="${MODE:-verify}"

if [ "${MODE}" = "migrate" ] && [ "${CHECK_ONLY}" = "true" ]; then
  echo "[start-dev:ERROR] Conflicting options: --check-only is strictly read-only and cannot be combined with --migrate." >&2
  exit 2
fi

resolve_python() {
  if [ -n "${QB_PYTHON+set}" ]; then
    if [ -z "${QB_PYTHON}" ] || [ ! -x "${QB_PYTHON}" ] || [ -d "${QB_PYTHON}" ]; then
      echo "[start-dev:ERROR] QB_PYTHON must point to an executable Python interpreter." >&2
      exit 1
    fi
    echo "${QB_PYTHON}"
    return 0
  fi

  local venv_python="${BACKEND_DIR}/.venv/bin/python"
  if [ -x "${venv_python}" ] && [ ! -d "${venv_python}" ]; then
    echo "${venv_python}"
    return 0
  fi
  if command -v uv >/dev/null 2>&1; then
    echo "uv run python"
    return 0
  fi
  echo "[start-dev:ERROR] No Python toolchain found. Set QB_PYTHON, install uv, or create backend/.venv." >&2
  exit 1
}

PY_CMD="$(resolve_python)"

run_python() {
  if [ "${PY_CMD}" = "uv run python" ]; then
    uv run python "$@"
  else
    "${PY_CMD}" "$@"
  fi
}

cd "${BACKEND_DIR}"

# 1. Validate explicit approved local/test ENVIRONMENT via existing shared QB-002 policy.
run_python scripts/demo_env_policy.py \
  --check \
  --project-root "${PROJECT_ROOT}" \
  --backend-root "${BACKEND_DIR}"

# 2. Extract and pre-check effective DB target (loopback-only, no routing overrides).
EFFECTIVE_DB="$(run_python - <<'PY'
import ipaddress
import os
import sys
from urllib.parse import urlsplit
from app.core.config import get_settings

for key in ("PGHOST", "PGHOSTADDR", "PGPORT", "PGDATABASE", "PGSERVICE", "PGSERVICEFILE", "PGOPTIONS"):
    if key in os.environ:
        print(f"[start-dev:ERROR] Refused: unsupported libpq routing override {key} is set.", file=sys.stderr)
        sys.exit(1)

settings = get_settings()
parts = urlsplit(settings.sync_database_url)
raw_host = (parts.hostname or "").strip().lower()
try:
    host = str(ipaddress.ip_address(raw_host))
except ValueError:
    host = raw_host
if host not in {"localhost", "127.0.0.1", "::1"}:
    print("[start-dev:ERROR] Refused: non-loopback or remote database host detected.", file=sys.stderr)
    sys.exit(1)
db_name = (parts.path or "").lstrip("/")
if not db_name:
    print("[start-dev:ERROR] Refused: database name is missing.", file=sys.stderr)
    sys.exit(1)
print(db_name)
PY
)"

# 3. Check database connectivity (bounded timeout; never logs credentials/DSN).
run_python - <<'PY'
import sys
from sqlalchemy import create_engine, text
from app.core.config import get_settings

settings = get_settings()
engine = create_engine(settings.sync_database_url, connect_args={"connect_timeout": 4})
try:
    with engine.connect() as conn:
        conn.execute(text("SELECT 1"))
    print("[start-dev] Database connectivity verified.")
except Exception as exc:
    print(
        f"[start-dev:ERROR] Database unreachable ({type(exc).__name__}). "
        "Start PostgreSQL and verify host/port configuration.",
        file=sys.stderr,
    )
    sys.exit(1)
finally:
    engine.dispose()
PY

# 4. Schema compatibility check (+ Python-authorized locked migration when --migrate).
if [ "${MODE}" = "migrate" ]; then
  MIGRATE_ARGS=(-m app.db.schema_check --migrate --mode local-dev --expected-db "${EFFECTIVE_DB}" --target head)
  if [ -n "${LOCK_TIMEOUT}" ]; then
    MIGRATE_ARGS+=(--lock-timeout "${LOCK_TIMEOUT}")
  fi
  run_python "${MIGRATE_ARGS[@]}"
  run_python -m app.db.schema_check --check
else
  if ! run_python -m app.db.schema_check --check; then
    echo "[start-dev:ERROR] Schema check failed in --verify-only mode. No migrations were applied." >&2
    exit 1
  fi
fi

if [ "${CHECK_ONLY}" = "true" ]; then
  echo "[start-dev] Preflight checks passed (--check-only)."
  exit 0
fi

echo "[start-dev] Starting Uvicorn on ${UVICORN_HOST}:${UVICORN_PORT}..."
UVICORN_ARGS=(-m uvicorn app.main:app --host "${UVICORN_HOST}" --port "${UVICORN_PORT}")
if [ -n "${RELOAD_FLAG}" ]; then
  UVICORN_ARGS+=("${RELOAD_FLAG}")
fi
if [ "${PY_CMD}" = "uv run python" ]; then
  exec uv run python "${UVICORN_ARGS[@]}"
else
  exec "${PY_CMD}" "${UVICORN_ARGS[@]}"
fi
