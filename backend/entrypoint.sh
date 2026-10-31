#!/bin/sh
set -e

# Wait for database connectivity if migrations or seeding are requested
if [ "${RUN_MIGRATIONS:-false}" = "true" ] || [ "${SEED_DATA:-false}" = "true" ]; then
    echo "Verifying database readiness..."
    MAX_RETRIES=${DB_MAX_RETRIES:-30}
    RETRY_INTERVAL=${DB_RETRY_INTERVAL:-2}
    RETRIES=0

    until python -c "
import sys
from app.core.config import get_settings
from sqlalchemy import create_engine, text

settings = get_settings()
try:
    engine = create_engine(settings.sync_database_url, connect_args={'connect_timeout': 3})
    with engine.connect() as conn:
        conn.execute(text('SELECT 1;'))
    sys.exit(0)
except Exception:
    sys.exit(1)
" > /dev/null 2>&1; do
        RETRIES=$((RETRIES + 1))
        if [ "$RETRIES" -ge "$MAX_RETRIES" ]; then
            echo "Database readiness check timed out after $MAX_RETRIES attempts. Exiting."
            exit 1
        fi
        echo "Database not ready yet (attempt $RETRIES/$MAX_RETRIES). Retrying in ${RETRY_INTERVAL}s..."
        sleep "$RETRY_INTERVAL"
    done
    echo "Database connection verified."
fi

# Run database migrations if requested
if [ "${RUN_MIGRATIONS:-false}" = "true" ]; then
    echo "Applying database migrations via Alembic..."
    alembic upgrade head
    echo "Database migrations applied successfully."
fi

# Run seed script if requested
if [ "${SEED_DATA:-false}" = "true" ]; then
    # Fail closed: reject missing, empty, or whitespace-only ENVIRONMENT
    if [ -z "${ENVIRONMENT:-}" ]; then
        echo "ERROR: SEED_DATA=true was requested, but ENVIRONMENT is not set or empty." >&2
        echo "Seed execution fails closed. Specify an explicit development/test environment." >&2
        exit 1
    fi

    ENV_LOWER=$(echo "$ENVIRONMENT" | tr '[:upper:]' '[:lower:]' | xargs)
    case "$ENV_LOWER" in
        development|dev|test|testing|local)
            # Explicitly recognized development/test environments
            ;;
        *)
            echo "ERROR: SEED_DATA=true is forbidden in '${ENVIRONMENT}' environment." >&2
            echo "Seeding is permitted only in explicitly recognized development/test environments." >&2
            exit 1
            ;;
    esac

    echo "Seeding initial platform data for environment: ${ENV_LOWER}..."
    python scripts/seed_data.py
    echo "Platform data seeded successfully."
fi

# Execute main container command with PID 1 signal propagation
exec "$@"
