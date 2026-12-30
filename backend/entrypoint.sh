#!/bin/sh
set -e

# Fail fast on invalid application configuration BEFORE any database retry loop.
# Emits only safe error categories/field identifiers — never raw exception strings or secrets.
python -c "
import re
import sys
from pydantic import ValidationError
from pydantic_settings import SettingsError
from app.core.config import get_settings

try:
    get_settings()
except ValidationError as exc:
    safe_items = []
    for err in exc.errors()[:10]:
        loc = '.'.join(str(part) for part in err.get('loc', ())) or '<root>'
        err_type = str(err.get('type', 'validation_error'))
        safe_items.append(f'{loc}:{err_type}')
    detail = ', '.join(safe_items) if safe_items else 'validation_error'
    print(f'ERROR: Invalid backend configuration (ValidationError): {detail}', file=sys.stderr)
    sys.exit(1)
except SettingsError as exc:
    match = re.search(r'field \"([A-Za-z_][A-Za-z0-9_]*)\"', str(exc))
    field_info = f'field={match.group(1)}' if match else 'parse_error'
    print(f'ERROR: Invalid backend configuration (SettingsError): {field_info}', file=sys.stderr)
    sys.exit(1)
except Exception as exc:
    print(f'ERROR: Invalid backend configuration ({type(exc).__name__})', file=sys.stderr)
    sys.exit(1)
"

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
except Exception as exc:
    # Log only the exception class so credentials/URLs are never leaked.
    print(f'DB check error: {type(exc).__name__}', file=sys.stderr)
    sys.exit(1)
"; do
        RETRIES=$((RETRIES + 1))
        if [ "$RETRIES" -ge "$MAX_RETRIES" ]; then
            echo "Database readiness check timed out after $MAX_RETRIES attempts. Exiting." >&2
            exit 1
        fi
        echo "Database not ready yet (attempt $RETRIES/$MAX_RETRIES). Retrying in ${RETRY_INTERVAL}s..."
        sleep "$RETRY_INTERVAL"
    done
    echo "Database connection verified."
fi

# Run database migrations if requested (authorized + bounded advisory lock
# so concurrent container starts never execute duplicate migrations).
if [ "${RUN_MIGRATIONS:-false}" = "true" ]; then
    echo "Applying database migrations via authorized locked Alembic runner..."
    EXPECTED_DB="$(python -c "
import sys
from urllib.parse import urlsplit
from app.core.config import get_settings
s = get_settings()
db = (urlsplit(s.sync_database_url).path or '').lstrip('/')
if not db:
    print('ERROR: Unable to determine target database name.', file=sys.stderr)
    sys.exit(1)
print(db)
")"
    python -m app.db.schema_check --migrate --mode docker-entrypoint --expected-db "${EXPECTED_DB}" --target head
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
