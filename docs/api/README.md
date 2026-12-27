# API Documentation Index

All application endpoints are mounted under `/api/v1` via [`backend/app/api/router.py`](../../backend/app/api/router.py). Interactive OpenAPI documentation is available **only** in non-production environments at `/api/v1/docs`.

## Existing Detailed Guides
- [Authentication API](./auth-api.md) (`auth.py`) — CSRF, registration, login, refresh rotation, logout, Google OIDC, and admin user management.
- [Queue Engine API](./queue-api.md) (`queue.py`) — citizen check-in, single-active-session enforcement, operator desk, call/recall/start/complete/no-show/cancel.

## Additional Mounted Endpoint Modules (Detailed Guides Planned Post-Pilot)

| Module | Endpoints | Access Scope | Notes |
|---|---:|---|---|
| `health.py` | 1 | Public | `GET /api/v1/health` (and `/health`); bounded `DB_HEALTHCHECK_TIMEOUT_SECONDS` (default `2.5s`), returns `503` degraded on timeout/outage. |
| `directory.py` | 17 | Public read (4) / Admin write & audit (13) | Public directory lookup + admin facility/service review, publication, and audit ledger (`/api/v1/admin/directory/audit-logs`). |
| `locations.py` | 4 | Public read / Privileged write | Location discovery and metadata endpoints. |
| `services.py` | 5 | Public read / Authenticated observations / Privileged write | Service listing, live queue-status, and authenticated citizen wait observations. |
| `planner.py` | 1 | Public read | `GET /api/v1/planner/{service_id}/visit-plan` with strict freshness boundary suppression. |
| `counters.py` | 2 | Facility-scoped staff / Admin | Counter creation and listing. |
| `tenancy.py` | 7 | Facility manager / Admin | Explicit facility-scoped memberships and counter assignments. |
| `partnerships.py` | 7 | Admin only | Partner applications, representative verification, readiness checks, and activation/suspension transitions. |
| `operations.py` | 12 | Facility-scoped operator / Manager / Admin | Scope, summary, readiness, counter/service availability, settings, and authorized queue handoff. |
| `reports.py` | 8 | Facility manager / Admin (6) + Admin analytics (2) | Summary, daily/hourly/service/counter breakdowns, aggregate CSV export (formula-neutralized, zero PII), provenance-isolated platform analytics. |
| `display.py` | 5 | Facility manager / Admin (4) + `X-Display-Token` (1) | SHA-256 hashed `qbd_` display tokens (max 10 active/facility, atomic rotate/revoke) and read-only `GET /api/v1/display/board` with `Cache-Control: no-store`. |

*Note: Only English (`en`) and Hindi (`hi`) are officially supported application languages.*
