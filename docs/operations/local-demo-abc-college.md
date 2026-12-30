# Local Demo Environment — ABC College, Muzaffarpur

> **SIMULATED LOCAL DEMO ONLY — STAGE B PROVISIONING REQUIRED.**
> Never run this seed command against `staging`, `production`, `queless_db`, `queless_test`, or any remote database. Both `backend/scripts/seed_demo_abc_college.py` and `scripts/demo_env.sh` enforce strict environment validation (`backend/scripts/demo_env_policy.py`) and database-target authorization (`backend/scripts/demo_db_policy.py`).
> **Current status:** Stage A code is implemented and database-independently verified. The demo CLI fails closed until **Stage B** provisions `queless_demo` / `queless_demo_test`, separated roles, and the protected `qb_demo_meta.authorization_marker` record. **QB-003 reset isolation remediation remains pending; live `reset` is not yet approved.**

---

## 1. What Gets Created (Isolated Dataset)

| Entity | Value | Provenance / Role |
|---|---|---|
| **Institution / Facility** | **ABC College, Muzaffarpur** (`abc-college-muzaffarpur`) | `SIMULATED`, `PRIVATE`, `COLLEGE`, `UNPARTNERED`, `PUBLISHED`, `UNVERIFIED`, `Asia/Kolkata` |
| **Service** | **Bonafide & Student Verification Desk** (`token_prefix="BN"`) | `SIMULATED`, `AVAILABLE`, FIFO |
| **Counters** | `Counter 1 - Document Verification`, `Counter 2 - Certificate Issuance` | Both `ACTIVE` |
| **Initial Sample Queue** *(optional)* | 3 completed sessions (`BN-D01`–`BN-D03`) + 2 waiting walk-ins (`BN-001`, `BN-002`); `DailyTokenSequence=2` so next check-in gets `BN-003` | Strictly classified as `FULLY_SIMULATED_FIXTURE` (excluded from real analytics totals) |

### Isolated Local Demo Accounts (`@abc-demo.example`)

| Role | Email | Facility Scope |
|---|---|---|
| **Facility Manager** | `manager@abc-demo.example` | `FACILITY_MANAGER` on ABC College |
| **Operator 1** | `operator1@abc-demo.example` | `OPERATOR` → `Counter 1 - Document Verification` |
| **Operator 2** | `operator2@abc-demo.example` | `OPERATOR` → `Counter 2 - Certificate Issuance` |
| **Citizen** | `citizen@abc-demo.example` | `CITIZEN` (no staff scope) |

**Password handling:** Supply your own local password via `ABC_DEMO_PASSWORD` (minimum 8 chars) or pass `--use-local-default` to use the non-production local dev passphrase `abc-college-demo-local`. Never reuse these credentials anywhere else.

---

## 2. Quick Start Commands

### Step 1 — Start the local application stack

**Option A — Docker Compose (recommended):**
```bash
cp .env.example .env
chmod 600 .env
# Populate POSTGRES_PASSWORD and AUTH_SECRET_KEY (and keep ENVIRONMENT=development)
docker compose up -d --build
```

**Option B — Direct dev servers (backend + frontend):**
Ensure PostgreSQL 16 is running and migrated (`alembic upgrade head`), then run:
- Backend: `uvicorn app.main:app --host 127.0.0.1 --port 8000` (with `ENVIRONMENT=development`)
- Frontend: `cd frontend && npm run dev` (at `http://localhost:5173`)

### Step 2 — Seed ABC College, Muzaffarpur (idempotent; requires Stage B provisioning)

**Authorized database targets (Policy D-07 / D-08 / D-09):**

| Environment (Canonical) | Allowed Demo Database | Notes |
|---|---|---|
| `development` (`development`, `dev`, `local`) | `queless_demo` | Dedicated local demo database |
| `test` (`test`, `testing`) | `queless_demo_test` | Dedicated demo test database |

| Database Class | Demo CLI Eligible? | Purpose |
|---|---|---|
| `queless_db` | **NO** | Ordinary local application development database |
| `queless_test`, `queless_pytest_tmp` | **NO** | General automated pytest suite (managed by existing test safeguards) |
| `postgres`, `template0`, `template1` | **NO** | PostgreSQL system databases |
| Staging / production / unrecognized DBs | **NO** | Strictly refused |

- **Remote database prohibition (D-09):** Only local loopback hosts (`localhost`, `127.0.0.1`, `::1`) are currently eligible. Remote hosts, public/arbitrary private IPs, and unsupported routing options (`query`/`fragment`, `PGHOST`, `PGSERVICE`, etc.) are rejected with no override flag. Docker Compose service host `postgres` remains rejected until Stage B establishes verified local container context.
- **Required environment declaration:** `ENVIRONMENT` must be explicitly declared in the process environment, `backend/.env`, or `.env` as one of `development`, `dev`, `local`, `test`, or `testing`. Missing, empty, malformed, unsupported, `staging`, `production`, duplicate (within one source), or conflicting (across sources) declarations are rejected before settings initialization or database access.
- **Required database declaration:** Explicitly set either `DATABASE_URL` or both `POSTGRES_DB` and `POSTGRES_SERVER` (standard port `5432` default applies if `POSTGRES_PORT` is omitted). Application defaults never satisfy authorization. Database identities (`queless_demo`, `queless_demo_test`) are compared strictly and case-sensitively with no whitespace trimming or percent-encoding across config, `DATABASE_URL`, `--expected-db`, live `current_database()`, and marker checks.
- **Required protected marker:** A single enabled row in `qb_demo_meta.authorization_marker` (matching `application_id='queuelessbharat'`, `database_name`, `environment`, `purpose='abc_college_local_demo'`, `marker_version=1`, `is_authorized=true`) must be provisioned separately in Stage B. The demo CLI never creates or modifies its marker.
- **Required CLI confirmations:** `seed` requires `--expected-db <db>`. `reset` requires **both** `--expected-db <db>` and `--confirm-reset-abc-college-demo`. `status` enforces environment, target, live `current_database()`, and marker checks without requiring mutation confirmation.

**Python interpreter selection:** Set `QB_PYTHON` to select an explicit Python 3.12 interpreter (recommended). If `QB_PYTHON` is unset, `scripts/demo_env.sh` falls back to `backend/.venv/bin/python` and then `uv run python`.

> **Stage B notice:** The examples below document the target CLI contract and **will fail closed** until Stage B provisions the dedicated demo database, roles, and protected marker.

```bash
# Example with explicit Python 3.12 interpreter (requires Stage B provisioning):
export QB_PYTHON=/path/to/python3.12/bin/python

# With explicit custom local password (when ENVIRONMENT and target DB are declared):
ABC_DEMO_PASSWORD="YourLocalDemoPass!123" \
  scripts/demo_env.sh seed --expected-db queless_demo --with-display-token

# Or with documented local-only default passphrase:
scripts/demo_env.sh seed --expected-db queless_demo --use-local-default --with-display-token
```

Inside an **already-configured local Docker backend container** (only after Stage B establishes verified container context and marker provisioning):
```bash
# The container must already have an explicitly authorized ENVIRONMENT and target DB
# configured. Never override a staging or production container configuration.
docker compose exec backend \
  python scripts/seed_demo_abc_college.py seed --expected-db queless_demo --use-local-default --with-display-token
```

> **Note:** Never pass `-e ENVIRONMENT=development` or `ENVIRONMENT=development` to override a `staging`, `production`, or `test` configuration. Conflicting declarations across sources are rejected before settings initialization or database access. Furthermore, `ENVIRONMENT=development` alone does **not** establish database-target authorization.

> Copy the printed one-time preview display URL (`/display#token=qbd_...`). It is stored as a SHA-256 hash only and expires in 14 days.

### Step 3 — Check status (read-only; requires Stage B provisioning)

```bash
# Enforces environment, target, live current_database(), and marker verification:
scripts/demo_env.sh status
```

### Step 4 — Reset ONLY ABC College demo data (opt-in; NOT APPROVED FOR LIVE USE UNTIL QB-003)

> **Warning:** QB-003 reset isolation remediation remains pending. Do not run live `reset` until both Stage B provisioning and QB-003 remediation are complete and approved.

Never drops tables, never truncates, and never touches any other facility or non-`@abc-demo.example` account:
```bash
scripts/demo_env.sh reset \
  --expected-db queless_demo \
  --confirm-reset-abc-college-demo --use-local-default --with-display-token
```

To start with a completely empty queue (0 tokens): add `--no-sample-queue`.

### Expected Validation & Authorization Failures

| Condition | Behaviour |
|---|---|
| `ENVIRONMENT` omitted from shell, `backend/.env`, and `.env` (even if app settings default to `development`) | Refused before settings/DB initialization (`not explicitly declared`) |
| `ENVIRONMENT=""` or whitespace-only | Refused (`empty ENVIRONMENT value`) |
| `ENVIRONMENT=production` or `staging` | Refused (`disallowed ENVIRONMENT`) |
| Unsupported value (e.g. `qa`, `preprod`, URL/secret) | Refused with redacted value (`<redacted unsupported value>`) |
| Duplicate `ENVIRONMENT=` lines in one `.env` file or case-variant duplicates in shell | Refused (`duplicate or ambiguous`) |
| Conflicting canonical environments across sources (e.g. shell `development` vs `.env` `production` or `test`) | Refused (`conflicting ENVIRONMENT declarations`) |
| Malformed `ENVIRONMENT=` syntax in `.env` (e.g. unclosed quote) | Refused (`malformed or ambiguous`) |
| Missing/empty explicit `DATABASE_URL` or `POSTGRES_DB`/`POSTGRES_SERVER` | Refused (`explicit database target is required`) |
| `queless_db`, `queless_test`, `queless_pytest_tmp`, `postgres`, `template0`/`1`, or unrecognized DB | Refused (`prohibited` / `unrecognized database`) |
| Incompatible pairing (`development` + `queless_demo_test`, or `test` + `queless_demo`) | Refused (`requires database ...`) |
| Remote/public/private IP, unsupported scheme, query/fragment routing params, or `PG*` override vars | Refused (no remote override exists) |
| Docker host `postgres` without verified Stage B container context | Refused (`not yet eligible`) |
| Conflicting `DATABASE_URL` vs `POSTGRES_SERVER`/`POSTGRES_PORT`/`POSTGRES_DB` or duplicate target keys | Refused (`disagrees` / `conflicting` / `duplicate`) |
| Missing/mismatched `--expected-db` on `seed` or `reset`, or missing `--confirm-reset-abc-college-demo` on `reset` | Refused before opening any DB session |
| Live `current_database()` mismatch, missing/disabled/invalid/multiple `qb_demo_meta.authorization_marker` rows, or marker query error | Refused before any mutation or commit (sanitized error) |
| `QB_PYTHON` set to empty/non-executable path or directory | Refused immediately without falling back to `backend/.venv` |

---

## 3. End-to-End Local Testing Walkthrough

1. **Citizen Join & Track (`citizen@abc-demo.example`):**
   - Open `/simulation` (dev-only sandbox) → select **Muzaffarpur** → **ABC College, Muzaffarpur** → **Bonafide & Student Verification Desk**.
   - Sign in as `citizen@abc-demo.example` and click **Issue Digital Token** → receives **`BN-003`**.
   - Open `/tokens` to see live queue pass, position, turn alerts, offline/stale indicators, and EN/HI toggle.
   - *(Why `/simulation`? Because `ABC College, Muzaffarpur` is strictly `SIMULATED`, `/facilities/abc-college-muzaffarpur/services/<id>?sim=1&entry=qr` intentionally shows the simulated banner + `?entry=qr` notice and disables the "live" check-in button so simulated data can never masquerade as a live institution.)*
2. **Operator Counter Workflow (`operator1@abc-demo.example` / `operator2@abc-demo.example`):**
   - Sign in and open `/partner/queue`.
   - Operator 1 clicks **Call next** (`BN-001`), **Recall**, **Start service**, **Complete** (or **No-show**).
   - Operator 2 operates Counter 2 independently (`BN-002`); cross-counter mutation is denied (`403`).
   - Open `/partner/walk-in` to issue a no-smartphone walk-in token.
3. **Live Lobby Display (`manager@abc-demo.example`):**
   - Open `/partner/displays` to create/rotate/revoke `preview` display credentials, **or** open the one-time `/display#token=qbd_...` URL printed during seed.
   - Confirm **`SIMULATED PREVIEW`** badge, live token updates, and zero citizen names/emails.
4. **QR Poster & Signage (`manager@abc-demo.example`):**
   - Open `/partner/services` → click **Facility QR poster** or row menu **Printable QR poster**.
   - Verify the poster displays **SAMPLE / TEST DATA — NOT A LIVE INSTITUTION** and a local-only origin notice on `localhost`.
5. **Operational Reports (`manager@abc-demo.example`):**
   - Open `/partner/reports` to inspect actual demo session metrics (completed count updates live as operators finish tokens) and export aggregate CSV.
   - On `/control/analytics` (as a platform admin), ABC College is **excluded** from real top-level totals by default and shown strictly under simulated totals when enabled.
6. **Language Verification:**
   - Switch between **EN** and **हिं (Hindi)** across Citizen, Partner, and Display screens.

---

## 4. Safety Invariants

- Zero hardcoded production credentials.
- Requires explicit `ENVIRONMENT` declaration in process environment, `backend/.env`, or `.env` (never silently defaults or injects `development`).
- Rejects missing, empty, malformed, unsupported, `staging`, `production`, duplicate (within one source), and conflicting (across sources) `ENVIRONMENT` declarations consistently in both `scripts/demo_env.sh` and `backend/scripts/seed_demo_abc_college.py`.
- Never executes or sources `.env` files as shell code; validation uses `python-dotenv`.
- Validation and authorization errors redact arbitrary raw values, DSNs, credentials, and driver payloads so secrets are never printed.
- Direct demo CLI execution enforces D-07 (`queless_demo` / `queless_demo_test`), D-08 (combined environment, static target, pairing, `--expected-db`, live `current_database()`, and protected `qb_demo_meta.authorization_marker` verification on the same session), and D-09 (no remote hosts or overrides).
- Re-running `seed` never overwrites existing account passwords or duplicates queue sessions.
- `reset` requires both `--expected-db <db>` and `--confirm-reset-abc-college-demo` and scopes deletions exclusively to `abc-college-muzaffarpur` and `@abc-demo.example` idempotency records. (**QB-003 reset isolation remediation remains pending; live `reset` is not yet approved.**)
- **Stage B pending:** The demo CLI remains non-operational against live infrastructure until Stage B provisions the dedicated databases, separated provisioning/runtime roles, and read-only protected marker.
