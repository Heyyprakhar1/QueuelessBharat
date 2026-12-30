"""Targeted unit tests for Phase 3A.6C P1 remediation (AUD-01 & AUD-02)."""

import os
import re
import subprocess
import sys
import uuid
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.core.config import get_settings
from app.domain.enums import (
    DataProvenance,
    LocationCategory,
    LocationStatus,
    PartnershipStatus,
    PublicationStatus,
    VerificationStatus,
)
from app.services.operations_service import OperationsService

ENTRYPOINT_PATH = Path(__file__).resolve().parents[3] / "backend" / "entrypoint.sh"


def _extract_entrypoint_config_check() -> str:
    """Extracts the exact inline python -c config-validation block from entrypoint.sh."""
    text = ENTRYPOINT_PATH.read_text(encoding="utf-8")
    match = re.search(r'python -c "\n(.*?)\n"', text, re.DOTALL)
    assert match is not None, "Could not locate config validation block in entrypoint.sh"
    return match.group(1)


def _run_config_check(extra_env: dict[str, str]) -> subprocess.CompletedProcess[str]:
    script = _extract_entrypoint_config_check()
    env = {
        "PATH": os.environ.get("PATH", ""),
        "PYTHONPATH": str(ENTRYPOINT_PATH.parent),
        "ENVIRONMENT": "development",
        "AUTH_SECRET_KEY": "safe-test-key-min-32-chars-not-a-real-secret-value!",
        "POSTGRES_PASSWORD": "safe-test-password-placeholder",
    }
    env.update(extra_env)
    return subprocess.run(
        [sys.executable, "-c", script],
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )


def test_aud01_entrypoint_passes_valid_config() -> None:
    res = _run_config_check({})
    assert res.returncode == 0
    assert res.stderr == ""


def test_aud01_entrypoint_sanitizes_settings_error_without_leaking_values() -> None:
    sentinel = "SUPER_SECRET_SENTINEL_XYZ_987654"
    res = _run_config_check({"TRUSTED_PROXIES": f"'[\"{sentinel}\"]'"})
    assert res.returncode == 1
    assert "ERROR: Invalid backend configuration (SettingsError): field=TRUSTED_PROXIES" in (
        res.stderr
    )
    assert sentinel not in res.stderr
    assert sentinel not in res.stdout


def test_aud01_entrypoint_sanitizes_validation_error_without_leaking_secret() -> None:
    sentinel_secret = "PLACEHOLDER_SECRET_LEAK_CHECK_1234567890"
    res = _run_config_check(
        {
            "ENVIRONMENT": "production",
            "DEBUG": "false",
            "AUTH_SECRET_KEY": sentinel_secret,
            "ALLOWED_ORIGINS": '["https://app.example.in"]',
            "RATE_LIMIT_ENABLED": "true",
            "RATE_LIMIT_BACKEND": "valkey",
            "VALKEY_URL": "rediss://valkey.internal:6379/0",
            "DATABASE_URL": "postgresql+asyncpg://u:LEAK_DB_PW_999@db.internal:5432/queless_db",
            "POSTGRES_PASSWORD": "LEAK_DB_PW_999",
        }
    )
    assert res.returncode == 1
    assert "ERROR: Invalid backend configuration (ValidationError):" in res.stderr
    assert sentinel_secret not in res.stderr
    assert "LEAK_DB_PW_999" not in res.stderr


@pytest.mark.asyncio
async def test_aud02_unconfigured_qr_origin_warning_matches_blocking_behavior(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    settings = get_settings()
    monkeypatch.setattr(settings, "PUBLIC_APP_BASE_URL", None)

    loc_id = uuid.uuid4()
    fake_loc = SimpleNamespace(
        id=loc_id,
        name="Civic Test Office",
        slug="civic-test-office",
        city="Pune",
        state="Maharashtra",
        address="1 Civic Way",
        timezone="Asia/Kolkata",
        category=LocationCategory.GOVERNMENT_OFFICE,
        status=LocationStatus.ACTIVE,
        partnership_status=PartnershipStatus.UNPARTNERED,
        publication_status=PublicationStatus.PUBLISHED,
        verification_status=VerificationStatus.VERIFIED,
        data_provenance=DataProvenance.VERIFIED_SOURCE,
        advisory_no_show_minutes=10,
        operating_hours=None,
        operational_support_contact=None,
        last_verified_at=None,
        is_archived=False,
    )

    class _FakeScalarResult:
        def __init__(self, value):
            self._value = value

        def scalar_one_or_none(self):
            return self._value

        def scalars(self):
            return self

        def all(self):
            return self._value

    fake_session = AsyncMock()
    # When services list is empty and can_manage=False, only services lookup runs.
    fake_session.execute.side_effect = [
        _FakeScalarResult([]),
    ]

    svc = OperationsService(fake_session)
    monkeypatch.setattr(
        svc,
        "_require_facility_read_scope",
        AsyncMock(return_value=(fake_loc, "OPERATOR", False, None, False)),
    )

    actor = SimpleNamespace(id=uuid.uuid4(), role="OPERATOR")
    resp = await svc.get_facility_summary(facility_id=loc_id, actor=actor)  # type: ignore[arg-type]

    assert resp.public_app_base_url is None
    assert resp.public_app_origin_status == "unconfigured"
    assert resp.public_app_origin_warning is not None
    assert "blocked" in resp.public_app_origin_warning.lower()
    assert "local/test-only" in resp.public_app_origin_warning.lower()
    assert "qr links use the current browser origin" not in resp.public_app_origin_warning.lower()
