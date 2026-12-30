#!/usr/bin/env bash
# QueuelessBharat — Isolated Local Demo Environment Helper (ABC College, Muzaffarpur)
# Enforces strict fail-closed environment validation via the shared Python policy module
# (`backend/scripts/demo_env_policy.py`). Never sources .env files as shell code and never
# injects ENVIRONMENT=development.
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND_DIR="${PROJECT_ROOT}/backend"

resolve_python() {
  # Explicit caller override (e.g., isolated Python 3.12 verification environment).
  # Never silently fall back if QB_PYTHON is explicitly set to an invalid path.
  if [ -n "${QB_PYTHON+set}" ]; then
    if [ -z "${QB_PYTHON}" ] || [ ! -x "${QB_PYTHON}" ] || [ -d "${QB_PYTHON}" ]; then
      echo "[demo_env:ERROR] QB_PYTHON must point to an executable Python interpreter." >&2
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
  echo "[demo_env:ERROR] No Python toolchain found. Set QB_PYTHON, install uv, or create backend/.venv." >&2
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

validate_environment_safety() {
  # Delegate parsing and policy checks strictly to the single shared Python validator
  # using the resolved interpreter. Caller environment is preserved verbatim.
  local policy_script="${BACKEND_DIR}/scripts/demo_env_policy.py"
  if [ ! -f "${policy_script}" ]; then
    echo "[demo_env:ERROR] Missing demo environment policy module: backend/scripts/demo_env_policy.py" >&2
    exit 1
  fi
  run_python "${policy_script}" \
    --check \
    --project-root "${PROJECT_ROOT}" \
    --backend-root "${BACKEND_DIR}"
}

run_seeder() {
  cd "${BACKEND_DIR}"
  validate_environment_safety
  # Preserve caller environment verbatim without injecting ENVIRONMENT=development.
  run_python scripts/seed_demo_abc_college.py "$@"
}

usage() {
  cat <<'EOF'
Usage: scripts/demo_env.sh <command> [options]

Commands:
  seed --expected-db <db> [--with-display-token] [--no-sample-queue] [--use-local-default]
      Idempotently create ABC College, Muzaffarpur demo institution & accounts.
  status [--expected-db <db>]
      Show read-only summary of the ABC College demo dataset.
  reset --expected-db <db> --confirm-reset-abc-college-demo [--with-display-token] [--no-sample-queue] [--use-local-default]
      Reset ONLY ABC College demo data (never touches other facilities or users).

Environment:
  ENVIRONMENT         REQUIRED explicitly in process environment, backend/.env, or .env.
                      Allowed values: development, dev, local, test, testing.
                      Missing, empty, malformed, unsupported, staging, production,
                      duplicate (within one source), or conflicting (across sources)
                      declarations are refused before database access.
  DATABASE TARGET     REQUIRED explicitly via DATABASE_URL or POSTGRES_DB + POSTGRES_SERVER.
                      development/dev/local -> queless_demo
                      test/testing          -> queless_demo_test
                      Remote hosts, unprovisioned markers, and conflicting target fields
                      are refused before mutation (requires Stage B provisioning).
  QB_PYTHON           Optional explicit path to the Python interpreter to use
                      (takes precedence over backend/.venv/bin/python and uv).
  ABC_DEMO_PASSWORD   Optional demo account password (min 8 chars).
                      Pass --use-local-default for the documented local-only passphrase.
EOF
}

cmd="${1:-help}"
if [ $# -gt 0 ]; then
  shift
fi

case "${cmd}" in
  seed|status|reset)
    run_seeder "${cmd}" "$@"
    ;;
  help|-h|--help)
    usage
    ;;
  *)
    echo "[demo_env:ERROR] Unknown command: ${cmd}" >&2
    usage >&2
    exit 1
    ;;
esac
