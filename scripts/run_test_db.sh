#!/usr/bin/env bash
# QueuelessBharat — Isolated PostgreSQL Test Container Runner
# Starts a dedicated, isolated test container for pytest suites,
# applies Alembic migrations, runs tests with TESTING=true, and cleans up.
set -euo pipefail

CONTAINER_NAME="queless-test-pg"
TEST_PORT="${TEST_POSTGRES_PORT:-5433}"
TEST_DB="${TEST_POSTGRES_DB:-queless_test}"
TEST_USER="${TEST_POSTGRES_USER:-queless_user}"
TEST_PASSWORD="${TEST_POSTGRES_PASSWORD:-queuelessbharat}"
PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# Resolve the Python toolchain to use for migrations and tests.
# Prefers a project-local virtual environment (.venv) so the script works
# with or without a globally installed `uv` on PATH.
resolve_python() {
  local venv_python="${PROJECT_ROOT}/backend/.venv/bin/python"
  if [ -x "${venv_python}" ]; then
    echo "${venv_python}"
    return 0
  fi
  if command -v uv >/dev/null 2>&1; then
    echo "uv run"
    return 0
  fi
  log_err "No Python toolchain found. Install uv or create backend/.venv."
  exit 1
}

PY_TOOLCHAIN="$(resolve_python)"

log() {
  echo -e "\033[1;34m[run_test_db]\033[0m $*"
}

log_err() {
  echo -e "\033[1;31m[run_test_db:ERROR]\033[0m $*" >&2
}

start_container() {
  # If container is already running, check if it's healthy
  if docker ps --format '{{.Names}}' | grep -q "^${CONTAINER_NAME}$"; then
    log "Container ${CONTAINER_NAME} is already running."
    return 0
  fi

  # If container exists but is stopped, remove it first
  if docker ps -a --format '{{.Names}}' | grep -q "^${CONTAINER_NAME}$"; then
    log "Removing existing stopped container ${CONTAINER_NAME}..."
    docker rm -f "${CONTAINER_NAME}" >/dev/null 2>&1 || true
  fi

  log "Starting isolated test PostgreSQL container: ${CONTAINER_NAME} on port ${TEST_PORT}..."
  docker run -d \
    --name "${CONTAINER_NAME}" \
    -e POSTGRES_DB="${TEST_DB}" \
    -e POSTGRES_USER="${TEST_USER}" \
    -e POSTGRES_PASSWORD="${TEST_PASSWORD}" \
    -p "${TEST_PORT}:5432" \
    postgres:16-alpine >/dev/null

  log "Waiting for PostgreSQL in ${CONTAINER_NAME} to become ready..."
  local retries=30
  until docker exec "${CONTAINER_NAME}" pg_isready -U "${TEST_USER}" -d "${TEST_DB}" >/dev/null 2>&1; do
    retries=$((retries - 1))
    if [ "$retries" -le 0 ]; then
      log_err "PostgreSQL failed to become ready in ${CONTAINER_NAME}"
      docker logs "${CONTAINER_NAME}" | tail -n 20
      docker rm -f "${CONTAINER_NAME}" >/dev/null 2>&1 || true
      exit 1
    fi
    sleep 0.5
  done

  log "PostgreSQL is ready in ${CONTAINER_NAME} on port ${TEST_PORT}."
}

run_with_toolchain() {
  # Executes the provided command using the resolved Python toolchain.
  if [ "${PY_TOOLCHAIN}" = "uv run" ]; then
    uv run "$@"
  else
    "${PY_TOOLCHAIN}" -m "$@"
  fi
}

apply_migrations() {
  log "Applying Alembic migrations to test database '${TEST_DB}'..."
  (
    cd "${PROJECT_ROOT}/backend"
    TESTING=true \
    EXPECTED_TEST_DB="${TEST_DB}" \
    POSTGRES_SERVER=localhost \
    POSTGRES_PORT="${TEST_PORT}" \
    POSTGRES_DB="${TEST_DB}" \
    POSTGRES_USER="${TEST_USER}" \
    POSTGRES_PASSWORD="${TEST_PASSWORD}" \
    run_with_toolchain alembic upgrade head
  )
  log "Alembic migrations completed successfully."
}

stop_container() {
  log "Stopping and removing test container: ${CONTAINER_NAME}..."
  docker rm -f "${CONTAINER_NAME}" >/dev/null 2>&1 || true
  log "Cleanup complete."
}

run_tests() {
  local exit_code=0
  trap stop_container EXIT INT TERM

  start_container
  apply_migrations

  log "Executing backend tests with TESTING=true..."
  (
    cd "${PROJECT_ROOT}/backend"
    TESTING=true \
    EXPECTED_TEST_DB="${TEST_DB}" \
    POSTGRES_SERVER=localhost \
    POSTGRES_PORT="${TEST_PORT}" \
    POSTGRES_DB="${TEST_DB}" \
    POSTGRES_USER="${TEST_USER}" \
    POSTGRES_PASSWORD="${TEST_PASSWORD}" \
    run_with_toolchain pytest "$@"
  ) || exit_code=$?

  return $exit_code
}

show_status() {
  if docker ps --format '{{.Names}}' | grep -q "^${CONTAINER_NAME}$"; then
    log "Container ${CONTAINER_NAME} is RUNNING."
    docker exec "${CONTAINER_NAME}" pg_isready -U "${TEST_USER}" -d "${TEST_DB}" || true
  else
    log "Container ${CONTAINER_NAME} is NOT running."
  fi
}

cmd="${1:-test}"
if [ $# -gt 0 ]; then
  shift
fi

case "$cmd" in
  start)
    start_container
    apply_migrations
    ;;
  stop)
    stop_container
    ;;
  status)
    show_status
    ;;
  test)
    run_tests "$@"
    ;;
  *)
    log_err "Unknown command: $cmd"
    echo "Usage: $0 {test [pytest_args]|start|stop|status}"
    exit 1
    ;;
esac
