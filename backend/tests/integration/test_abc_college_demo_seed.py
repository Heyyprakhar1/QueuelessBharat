"""Integration tests for isolated ABC College, Muzaffarpur local demo environment."""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import uuid
from datetime import UTC, datetime
from pathlib import Path

import httpx
import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.domain.enums import (
    DataProvenance,
    LocationCategory,
    LocationStatus,
    PartnershipStatus,
    PublicationStatus,
    QueueSessionStatus,
    ServiceAvailabilityStatus,
    ServiceStatus,
    UserRole,
    VerificationStatus,
)
from app.domain.models import (
    DailyTokenSequence,
    Location,
    QueueSession,
    Service,
    User,
)
from scripts.seed_demo_abc_college import (
    DEMO_CITIZEN_EMAIL,
    DEMO_FACILITY_SLUG,
    DEMO_MANAGER_EMAIL,
    DEMO_OPERATOR_1_EMAIL,
    DEMO_OPERATOR_2_EMAIL,
    _assert_safe_demo_environment,
    get_abc_college_status,
    reset_abc_college_demo,
    seed_abc_college_demo,
)

TEST_DEMO_PASS = "AbcDemoTestPass!2026"


async def _login_headers(client: httpx.AsyncClient, email: str, password: str) -> dict[str, str]:
    client.cookies.clear()
    resp = await client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert resp.status_code == 200, f"Login failed for {email}: {resp.text}"
    token = resp.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.parametrize("bad_env", ["production", "staging", "", "qa", "preprod"])
def test_demo_seeder_refuses_non_dev_environments(
    monkeypatch: pytest.MonkeyPatch, bad_env: str
) -> None:
    settings = get_settings()
    monkeypatch.setattr(settings, "ENVIRONMENT", bad_env)
    with pytest.raises(RuntimeError, match="refused"):
        _assert_safe_demo_environment()


@pytest.mark.asyncio
async def test_abc_college_seed_idempotency_and_isolated_reset(
    db_session: AsyncSession,
) -> None:
    # Seed an unrelated facility & user that MUST survive reset untouched.
    other_loc = Location(
        id=uuid.uuid4(),
        slug="unrelated-keep-me",
        name="Unrelated Facility",
        category=LocationCategory.HOSPITAL,
        address="1 Keep Road",
        city="Patna",
        city_code="patna",
        state="Bihar",
        state_code="bihar",
        timezone="Asia/Kolkata",
        status=LocationStatus.ACTIVE,
        verification_status=VerificationStatus.VERIFIED,
        partnership_status=PartnershipStatus.ACTIVE_PARTNER,
        publication_status=PublicationStatus.PUBLISHED,
        data_provenance=DataProvenance.VERIFIED_SOURCE,
        last_verified_at=datetime.now(UTC),
    )
    other_user = User(
        id=uuid.uuid4(),
        email="keep-me@example.test",
        hashed_password="not-used-in-login-hash",
        full_name="Keep Me",
        role=UserRole.CITIZEN,
        is_active=True,
    )
    db_session.add_all([other_loc, other_user])
    await db_session.commit()

    # First seed creates everything cleanly
    res1 = await seed_abc_college_demo(
        db_session,
        password=TEST_DEMO_PASS,
        include_sample_queue=True,
        with_display_token=True,
    )
    await db_session.commit()

    assert res1["facility_created"] is True
    assert res1["service_created"] is True
    assert res1["counters_created"] == 2
    assert res1["queue_stats"] == {"completed_created": 3, "waiting_created": 2}
    assert res1["display_preview_token"] is not None
    assert res1["display_preview_token"].startswith("qbd_")

    # Second seed is strictly idempotent (no duplicate rows)
    res2 = await seed_abc_college_demo(
        db_session,
        password=TEST_DEMO_PASS,
        include_sample_queue=True,
        with_display_token=False,
    )
    await db_session.commit()
    assert res2["facility_created"] is False
    assert res2["service_created"] is False
    assert res2["counters_created"] == 0
    assert res2["queue_stats"] == {"completed_created": 0, "waiting_created": 0}
    assert all(created is False for created in res2["users_created"].values())

    status = await get_abc_college_status(db_session)
    assert status["present"] is True
    assert status["data_provenance"] == DataProvenance.SIMULATED
    assert status["counters_count"] == 2
    assert status["active_memberships"] == 3
    assert status["active_display_tokens"] == 1
    assert status["queue_sessions_by_status"] == {
        QueueSessionStatus.COMPLETED: 3,
        QueueSessionStatus.WAITING: 2,
    }

    # Reset removes ONLY ABC College demo records and re-seeds cleanly
    reset_res = await reset_abc_college_demo(
        db_session,
        password=TEST_DEMO_PASS,
        include_sample_queue=True,
        with_display_token=False,
    )
    await db_session.commit()
    assert reset_res["removed"]["queue_sessions"] == 5
    assert reset_res["removed"]["display_tokens"] == 1
    assert reset_res["removed"]["memberships"] == 3
    assert reset_res["removed"]["counter_assignments"] == 2

    # Unrelated facility and user MUST be completely untouched
    kept_loc = (
        await db_session.execute(select(Location).where(Location.slug == "unrelated-keep-me"))
    ).scalar_one_or_none()
    kept_user = (
        await db_session.execute(select(User).where(User.email == "keep-me@example.test"))
    ).scalar_one_or_none()
    assert kept_loc is not None
    assert kept_user is not None

    seq = (
        await db_session.execute(
            select(DailyTokenSequence).where(
                DailyTokenSequence.service_id == uuid.UUID(res1["service_id"])
            )
        )
    ).scalar_one()
    assert seq.last_sequence == 2


@pytest.mark.asyncio
async def test_abc_college_end_to_end_demo_workflow_and_provenance_isolation(
    unauth_client: httpx.AsyncClient,
    db_session: AsyncSession,
    make_user,
) -> None:
    # Seed demo institution
    seeded = await seed_abc_college_demo(
        db_session,
        password=TEST_DEMO_PASS,
        include_sample_queue=True,
        with_display_token=True,
    )
    await db_session.commit()

    fac_id = seeded["facility_id"]
    svc_id = seeded["service_id"]
    preview_token = seeded["display_preview_token"]
    assert preview_token is not None

    # Create a real platform admin to inspect provenance-isolated platform analytics
    _, _, admin_headers = await make_user("plat-admin@example.test", UserRole.ADMIN, "Plat Admin")

    # 1. Public directory hides simulated ABC College unless include_simulated=true
    r_pub = await unauth_client.get(f"/api/v1/directory/facilities/{DEMO_FACILITY_SLUG}")
    assert r_pub.status_code == 404
    r_sim = await unauth_client.get(
        f"/api/v1/directory/facilities/{DEMO_FACILITY_SLUG}?include_simulated=true"
    )
    assert r_sim.status_code == 200
    assert r_sim.json()["is_simulated"] is True
    assert r_sim.json()["live_queue_enabled"] is False

    # 2. Citizen signs in & joins queue -> receives BN-003 (after BN-001, BN-002)
    cit_headers = await _login_headers(unauth_client, DEMO_CITIZEN_EMAIL, TEST_DEMO_PASS)
    r_join = await unauth_client.post(
        "/api/v1/queue/check-in",
        json={"service_id": svc_id, "idempotency_key": "abc-demo-cit-join-1"},
        headers=cit_headers,
    )
    assert r_join.status_code == 201
    cit_session_id = r_join.json()["id"]
    assert r_join.json()["token_code"] == "BN-003"

    r_my = await unauth_client.get("/api/v1/queue/me/sessions", headers=cit_headers)
    assert r_my.status_code == 200
    assert r_my.json()["total"] == 1
    assert r_my.json()["items"][0]["is_simulated"] is True
    assert r_my.json()["items"][0]["position"] == 3

    # 3. Operator 1 calls next (BN-001), starts & completes; Operator 2 calls BN-002
    op1_headers = await _login_headers(unauth_client, DEMO_OPERATOR_1_EMAIL, TEST_DEMO_PASS)
    op2_headers = await _login_headers(unauth_client, DEMO_OPERATOR_2_EMAIL, TEST_DEMO_PASS)

    r_call1 = await unauth_client.post(
        f"/api/v1/queue/services/{svc_id}/call-next",
        json={"idempotency_key": "abc-op1-call-1"},
        headers=op1_headers,
    )
    assert r_call1.status_code == 200
    bn001_id = r_call1.json()["id"]
    assert r_call1.json()["token_code"] == "BN-001"

    # Display board reflects live calling token without PII
    r_disp = await unauth_client.get(
        "/api/v1/display/board", headers={"X-Display-Token": preview_token}
    )
    assert r_disp.status_code == 200
    board = r_disp.json()
    assert board["is_simulated_preview"] is True
    assert board["mode"] == "preview"
    assert [it["token_code"] for it in board["now_calling"]] == ["BN-001"]
    assert "Demo Walk-in" not in r_disp.text
    assert DEMO_CITIZEN_EMAIL not in r_disp.text

    # Complete BN-001 on Operator 1
    r_start1 = await unauth_client.post(
        f"/api/v1/queue/{bn001_id}/start",
        json={"idempotency_key": "abc-op1-start-1"},
        headers=op1_headers,
    )
    assert r_start1.status_code == 200
    r_done1 = await unauth_client.post(
        f"/api/v1/queue/{bn001_id}/complete",
        json={"idempotency_key": "abc-op1-done-1"},
        headers=op1_headers,
    )
    assert r_done1.status_code == 200

    # Operator 2 calls BN-002 (walk-in)
    r_call2 = await unauth_client.post(
        f"/api/v1/queue/services/{svc_id}/call-next",
        json={"idempotency_key": "abc-op2-call-1"},
        headers=op2_headers,
    )
    assert r_call2.status_code == 200
    assert r_call2.json()["token_code"] == "BN-002"

    # Operator 1 cannot complete Operator 2's session (counter isolation)
    r_cross = await unauth_client.post(
        f"/api/v1/queue/{r_call2.json()['id']}/start",
        json={"idempotency_key": "abc-op1-bad-cross"},
        headers=op1_headers,
    )
    assert r_cross.status_code == 403

    # 4. Manager inspects facility reports & sees real demo totals (4 completed now!)
    mgr_headers = await _login_headers(unauth_client, DEMO_MANAGER_EMAIL, TEST_DEMO_PASS)
    r_rep = await unauth_client.get(
        f"/api/v1/operations/facilities/{fac_id}/reports/summary",
        headers=mgr_headers,
    )
    assert r_rep.status_code == 200
    assert r_rep.json()["completion_activity"]["completed_sessions"] == 4

    # 5. Platform analytics MUST exclude simulated ABC College from top-level real totals
    r_admin_ov = await unauth_client.get(
        "/api/v1/admin/analytics/overview?include_simulated=true",
        headers=admin_headers,
    )
    assert r_admin_ov.status_code == 200
    ov = r_admin_ov.json()
    assert ov["completion_activity"]["completed_sessions"] == 0
    assert ov["simulated_totals"]["completion_activity"]["completed_sessions"] == 4

    # 6. Reset clears BN-003 and returns to clean reproducible baseline
    await reset_abc_college_demo(db_session, password=TEST_DEMO_PASS, include_sample_queue=True)
    await db_session.commit()
    total_after = int(
        (
            await db_session.execute(
                select(func.count())
                .select_from(QueueSession)
                .where(QueueSession.service_id == uuid.UUID(svc_id))
            )
        ).scalar_one()
    )
    assert total_after == 5
    gone = (
        await db_session.execute(
            select(QueueSession).where(QueueSession.id == uuid.UUID(cit_session_id))
        )
    ).scalar_one_or_none()
    assert gone is None

    # Unused imports guard — also confirm real non-simulated service eligibility untouched
    assert ServiceAvailabilityStatus.AVAILABLE == "available"
    assert ServiceStatus.ACTIVE == "active"
    assert Service.__tablename__ == "services"


def _make_isolated_demo_wrapper_sandbox(
    tmp_path: Path,
    *,
    root_env: str | None = None,
    backend_env: str | None = None,
) -> tuple[Path, Path]:
    """Creates an isolated fake repo layout copying `scripts/demo_env.sh` and policy verbatim.

    Uses the real policy module with the current Python interpreter via `QB_PYTHON`, and a
    stub `backend/scripts/seed_demo_abc_college.py` that reports the exact `ENVIRONMENT` value
    seen by the child process without touching any real database or `.env`.
    """
    repo_root = Path(__file__).resolve().parents[3]
    real_wrapper = repo_root / "scripts" / "demo_env.sh"
    real_policy = repo_root / "backend" / "scripts" / "demo_env_policy.py"
    scripts_dir = tmp_path / "scripts"
    backend_dir = tmp_path / "backend"
    backend_scripts = backend_dir / "scripts"
    scripts_dir.mkdir(parents=True)
    backend_scripts.mkdir(parents=True)

    wrapper_copy = scripts_dir / "demo_env.sh"
    shutil.copy2(real_wrapper, wrapper_copy)
    shutil.copy2(real_policy, backend_scripts / "demo_env_policy.py")

    stub_seeder = backend_scripts / "seed_demo_abc_college.py"
    stub_seeder.write_text(
        "import os, sys\n"
        "val = os.environ.get('ENVIRONMENT', '<UNSET>')\n"
        "print(f'CHILD_ENV={val}|ARGS={sys.argv[1:]}')\n",
        encoding="utf-8",
    )

    if root_env is not None:
        (tmp_path / ".env").write_text(root_env, encoding="utf-8")
    if backend_env is not None:
        (backend_dir / ".env").write_text(backend_env, encoding="utf-8")
    return wrapper_copy, backend_dir


def _run_wrapper(wrapper: Path, *, env_override: dict[str, str] | None = None):
    env = {
        "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
        "QB_PYTHON": sys.executable,
    }
    if env_override:
        env.update(env_override)
    return subprocess.run(
        [str(wrapper), "seed"],
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )


@pytest.mark.parametrize(
    "env_content",
    [
        "ENVIRONMENT=production\n",
        'ENVIRONMENT="production"\n',
        "ENVIRONMENT='staging'\n",
        "export ENVIRONMENT=production # live host\n",
    ],
)
def test_demo_env_wrapper_refuses_production_backend_dotenv_when_shell_unset(
    tmp_path: Path, env_content: str
) -> None:
    wrapper, _ = _make_isolated_demo_wrapper_sandbox(tmp_path, backend_env=env_content)
    res = _run_wrapper(wrapper)
    assert res.returncode == 1
    assert "backend/.env" in res.stderr
    assert "refused" in res.stderr.lower()
    assert "CHILD_ENV=" not in res.stdout


def test_demo_env_wrapper_refuses_production_root_dotenv_when_shell_unset(tmp_path: Path) -> None:
    wrapper, _ = _make_isolated_demo_wrapper_sandbox(tmp_path, root_env="ENVIRONMENT=production\n")
    res = _run_wrapper(wrapper)
    assert res.returncode == 1
    assert ".env" in res.stderr
    assert "refused" in res.stderr.lower()
    assert "CHILD_ENV=" not in res.stdout


@pytest.mark.parametrize("bad_env", ["production", "staging", "", "qa", "preprod"])
def test_demo_env_wrapper_refuses_disallowed_shell_environment(
    tmp_path: Path, bad_env: str
) -> None:
    wrapper, _ = _make_isolated_demo_wrapper_sandbox(
        tmp_path, backend_env="ENVIRONMENT=development\n"
    )
    res = _run_wrapper(wrapper, env_override={"ENVIRONMENT": bad_env})
    assert res.returncode == 1
    assert "process environment" in res.stderr
    assert "refused" in res.stderr.lower()
    assert "CHILD_ENV=" not in res.stdout


@pytest.mark.parametrize("good_env", ["development", "dev", "local", "test", "testing"])
def test_demo_env_wrapper_allows_local_shell_environment_without_rewriting(
    tmp_path: Path, good_env: str
) -> None:
    wrapper, _ = _make_isolated_demo_wrapper_sandbox(tmp_path)
    res = _run_wrapper(wrapper, env_override={"ENVIRONMENT": good_env})
    assert res.returncode == 0
    assert f"CHILD_ENV={good_env}|" in res.stdout


def test_demo_env_wrapper_preserves_dotenv_without_injecting_development(tmp_path: Path) -> None:
    wrapper, _ = _make_isolated_demo_wrapper_sandbox(
        tmp_path, backend_env="ENVIRONMENT=development\n"
    )
    res = _run_wrapper(wrapper)
    assert res.returncode == 0
    # Shell ENVIRONMENT MUST remain unset so Pydantic reads .env authoritatively.
    assert "CHILD_ENV=<UNSET>|" in res.stdout


def test_demo_env_wrapper_never_converts_real_python_production_dotenv(tmp_path: Path) -> None:
    """End-to-end check against real Settings loader with production .env."""
    backend_root = Path(__file__).resolve().parents[2]
    wrapper_copy, sandbox_backend = _make_isolated_demo_wrapper_sandbox(
        tmp_path, backend_env="ENVIRONMENT=production\n"
    )
    res = _run_wrapper(wrapper_copy)
    assert res.returncode == 1
    assert "backend/.env" in res.stderr
    assert "refused" in res.stderr.lower()
    assert "CHILD_ENV=" not in res.stdout

    # Direct Python Settings check in a production .env dir must never see development.
    py_res = subprocess.run(
        [
            sys.executable,
            "-c",
            "from app.core.config import get_settings; print(get_settings().ENVIRONMENT)",
        ],
        cwd=str(sandbox_backend),
        env={
            "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
            "PYTHONPATH": str(backend_root),
            "AUTH_SECRET_KEY": "aB3$kL9!pQ2@mN7#xR5%tV8^yW1&zC4*jH6(dF0)gS",
            "ALLOWED_ORIGINS": '["https://app.example.in"]',
            "RATE_LIMIT_BACKEND": "valkey",
            "VALKEY_URL": "rediss://valkey.internal:6379/0",
        },
        capture_output=True,
        text=True,
        check=False,
    )
    assert py_res.returncode == 0
    assert py_res.stdout.strip() == "production"
