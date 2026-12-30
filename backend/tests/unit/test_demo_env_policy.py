"""Isolated, database-independent unit tests for QB-002 demo environment safety policy.

Covers:
- `backend/scripts/demo_env_policy.py` directly (pure filesystem/env fixtures)
- `scripts/demo_env.sh` wrapper + shared policy module in isolated temp sandboxes
- `backend/scripts/seed_demo_abc_college.py` CLI validation gate (mocked session factory)
- Preservation of ordinary `app.core.config.Settings` default behaviour

No real `.env` files are read and no database connections are opened.
"""

from __future__ import annotations

import asyncio
import os
import shutil
import subprocess
import sys
from pathlib import Path
from unittest.mock import MagicMock

import pytest

from app.core.config import Settings
from scripts import seed_demo_abc_college as demo_seeder
from scripts.demo_env_policy import DemoEnvironmentError, validate_demo_environment

REPO_ROOT = Path(__file__).resolve().parents[3]
REAL_WRAPPER = REPO_ROOT / "scripts" / "demo_env.sh"
REAL_POLICY = REPO_ROOT / "backend" / "scripts" / "demo_env_policy.py"


def _make_wrapper_sandbox(
    tmp_path: Path,
    *,
    root_env: str | None = None,
    backend_env: str | None = None,
) -> tuple[Path, Path]:
    """Builds an isolated fake repo tree with real wrapper/policy and stub seeder."""
    scripts_dir = tmp_path / "scripts"
    backend_dir = tmp_path / "backend"
    backend_scripts = backend_dir / "scripts"
    scripts_dir.mkdir(parents=True)
    backend_scripts.mkdir(parents=True)

    wrapper_copy = scripts_dir / "demo_env.sh"
    shutil.copy2(REAL_WRAPPER, wrapper_copy)
    shutil.copy2(REAL_POLICY, backend_scripts / "demo_env_policy.py")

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


def _run_wrapper(
    wrapper: Path,
    args: tuple[str, ...] = ("seed",),
    *,
    env_override: dict[str, str] | None = None,
    include_qb_python: bool = True,
) -> subprocess.CompletedProcess[str]:
    env: dict[str, str] = {"PATH": os.environ.get("PATH", "/usr/bin:/bin")}
    if include_qb_python:
        env["QB_PYTHON"] = sys.executable
    if env_override:
        env.update(env_override)
    return subprocess.run(
        [str(wrapper), *args],
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )


# ---------------------------------------------------------------------------
# Direct policy module tests
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("raw_value", "expected"),
    [
        ("development", "development"),
        ("dev", "development"),
        ("local", "development"),
        ("DEV", "development"),
        ("  Local  ", "development"),
        ("test", "test"),
        ("testing", "test"),
        ("TESTING", "test"),
    ],
)
def test_policy_allows_explicit_approved_environments_and_aliases(
    tmp_path: Path, raw_value: str, expected: str
) -> None:
    result = validate_demo_environment(
        project_root=tmp_path,
        backend_root=tmp_path / "backend",
        environ={"ENVIRONMENT": raw_value},
    )
    assert result == expected


@pytest.mark.parametrize(
    ("env_line", "expected"),
    [
        ("ENVIRONMENT=development\n", "development"),
        ('ENVIRONMENT="dev"\n', "development"),
        ("export ENVIRONMENT='local' # local machine\n", "development"),
        ("environment=testing\n", "test"),
        ("ENVIRONMENT=test\r\n", "test"),
    ],
)
def test_policy_allows_explicit_dotenv_declarations(
    tmp_path: Path, env_line: str, expected: str
) -> None:
    backend_dir = tmp_path / "backend"
    backend_dir.mkdir()
    (backend_dir / ".env").write_text(env_line, encoding="utf-8")
    result = validate_demo_environment(
        project_root=tmp_path,
        backend_root=backend_dir,
        environ={},
    )
    assert result == expected


def test_policy_allows_equivalent_aliases_across_distinct_sources(tmp_path: Path) -> None:
    backend_dir = tmp_path / "backend"
    backend_dir.mkdir()
    (backend_dir / ".env").write_text("ENVIRONMENT=development\n", encoding="utf-8")
    (tmp_path / ".env").write_text("ENVIRONMENT=local\n", encoding="utf-8")
    result = validate_demo_environment(
        project_root=tmp_path,
        backend_root=backend_dir,
        environ={"ENVIRONMENT": "dev"},
        settings_environment="development",
        settings_provided=True,
    )
    assert result == "development"


def test_policy_rejects_missing_declaration_everywhere(tmp_path: Path) -> None:
    backend_dir = tmp_path / "backend"
    backend_dir.mkdir()
    (backend_dir / ".env").write_text("OTHER_KEY=value\n", encoding="utf-8")
    (tmp_path / ".env").write_text("# ENVIRONMENT=development\n", encoding="utf-8")
    with pytest.raises(DemoEnvironmentError, match="not explicitly declared"):
        validate_demo_environment(
            project_root=tmp_path,
            backend_root=backend_dir,
            environ={},
        )


@pytest.mark.parametrize("empty_value", ["", "   ", "\t"])
def test_policy_rejects_empty_shell_environment(tmp_path: Path, empty_value: str) -> None:
    with pytest.raises(DemoEnvironmentError, match="empty ENVIRONMENT"):
        validate_demo_environment(
            project_root=tmp_path,
            backend_root=tmp_path / "backend",
            environ={"ENVIRONMENT": empty_value},
        )


@pytest.mark.parametrize(
    "env_content",
    [
        "ENVIRONMENT=\n",
        'ENVIRONMENT=""\n',
        "ENVIRONMENT='   '\n",
        "export ENVIRONMENT=\n",
    ],
)
def test_policy_rejects_empty_dotenv_environment(tmp_path: Path, env_content: str) -> None:
    backend_dir = tmp_path / "backend"
    backend_dir.mkdir()
    (backend_dir / ".env").write_text(env_content, encoding="utf-8")
    with pytest.raises(DemoEnvironmentError, match="empty ENVIRONMENT"):
        validate_demo_environment(
            project_root=tmp_path,
            backend_root=backend_dir,
            environ={},
        )


@pytest.mark.parametrize("bad_env", ["production", "staging"])
def test_policy_rejects_production_and_staging(tmp_path: Path, bad_env: str) -> None:
    with pytest.raises(DemoEnvironmentError, match=bad_env):
        validate_demo_environment(
            project_root=tmp_path,
            backend_root=tmp_path / "backend",
            environ={"ENVIRONMENT": bad_env},
        )


@pytest.mark.parametrize("bad_env", ["qa", "preprod", "prod", "stage", "development#nospace"])
def test_policy_rejects_unsupported_and_redacts_value(tmp_path: Path, bad_env: str) -> None:
    with pytest.raises(DemoEnvironmentError, match="redacted unsupported value") as exc_info:
        validate_demo_environment(
            project_root=tmp_path,
            backend_root=tmp_path / "backend",
            environ={"ENVIRONMENT": bad_env},
        )
    assert bad_env not in str(exc_info.value)


def test_policy_never_leaks_secrets_or_connection_strings_in_errors(tmp_path: Path) -> None:
    fake_dsn = "postgres://demo_user:SUPER_SECRET_TOKEN_999@db.internal:5432/appdb"
    backend_dir = tmp_path / "backend"
    backend_dir.mkdir()
    (backend_dir / ".env").write_text(
        f"DATABASE_URL={fake_dsn}\nENVIRONMENT={fake_dsn}\n",
        encoding="utf-8",
    )
    with pytest.raises(DemoEnvironmentError) as exc_info:
        validate_demo_environment(
            project_root=tmp_path,
            backend_root=backend_dir,
            environ={},
        )
    msg = str(exc_info.value)
    assert "SUPER_SECRET_TOKEN_999" not in msg
    assert "demo_user" not in msg
    assert "db.internal" not in msg
    assert "redacted unsupported value" in msg


@pytest.mark.parametrize(
    ("shell_env", "backend_env", "root_env"),
    [
        ({"ENVIRONMENT": "development"}, "ENVIRONMENT=production\n", None),
        ({"ENVIRONMENT": "development"}, None, "ENVIRONMENT=staging\n"),
        ({"ENVIRONMENT": "development"}, "ENVIRONMENT=test\n", None),
        ({}, "ENVIRONMENT=development\n", "ENVIRONMENT=production\n"),
        ({}, "ENVIRONMENT=dev\n", "ENVIRONMENT=testing\n"),
    ],
)
def test_policy_rejects_conflicting_sources(
    tmp_path: Path,
    shell_env: dict[str, str],
    backend_env: str | None,
    root_env: str | None,
) -> None:
    backend_dir = tmp_path / "backend"
    backend_dir.mkdir()
    if backend_env is not None:
        (backend_dir / ".env").write_text(backend_env, encoding="utf-8")
    if root_env is not None:
        (tmp_path / ".env").write_text(root_env, encoding="utf-8")
    with pytest.raises(DemoEnvironmentError, match="(conflicting|disallowed)"):
        validate_demo_environment(
            project_root=tmp_path,
            backend_root=backend_dir,
            environ=shell_env,
        )


def test_policy_rejects_settings_mismatch(tmp_path: Path) -> None:
    with pytest.raises(DemoEnvironmentError, match="conflicting"):
        validate_demo_environment(
            project_root=tmp_path,
            backend_root=tmp_path / "backend",
            environ={"ENVIRONMENT": "development"},
            settings_environment="test",
            settings_provided=True,
        )


@pytest.mark.parametrize(
    "env_content",
    [
        "ENVIRONMENT=development\nENVIRONMENT=production\n",
        "ENVIRONMENT=development\nENVIRONMENT=development\n",
        "ENVIRONMENT=dev\nENVIRONMENT=local\n",
        "ENVIRONMENT=development\nenvironment=test\n",
        "export ENVIRONMENT=dev\nENVIRONMENT=dev\n",
    ],
)
def test_policy_rejects_duplicate_declarations_in_dotenv(tmp_path: Path, env_content: str) -> None:
    backend_dir = tmp_path / "backend"
    backend_dir.mkdir()
    (backend_dir / ".env").write_text(env_content, encoding="utf-8")
    with pytest.raises(DemoEnvironmentError, match="duplicate or ambiguous"):
        validate_demo_environment(
            project_root=tmp_path,
            backend_root=backend_dir,
            environ={},
        )


def test_policy_rejects_case_variant_duplicate_keys_in_process_env(tmp_path: Path) -> None:
    with pytest.raises(DemoEnvironmentError, match="duplicate or ambiguous"):
        validate_demo_environment(
            project_root=tmp_path,
            backend_root=tmp_path / "backend",
            environ={"ENVIRONMENT": "development", "environment": "development"},
        )


def test_policy_rejects_malformed_environment_line_without_failing_unrelated(
    tmp_path: Path,
) -> None:
    backend_dir = tmp_path / "backend"
    backend_dir.mkdir()
    (backend_dir / ".env").write_text('ENVIRONMENT="unclosed\n', encoding="utf-8")
    with pytest.raises(DemoEnvironmentError, match="malformed or ambiguous"):
        validate_demo_environment(
            project_root=tmp_path,
            backend_root=backend_dir,
            environ={},
        )

    # Unrelated malformed line must not block a valid ENVIRONMENT declaration.
    (backend_dir / ".env").write_text(
        'UNRELATED="unclosed\nENVIRONMENT=development\n',
        encoding="utf-8",
    )
    assert (
        validate_demo_environment(
            project_root=tmp_path,
            backend_root=backend_dir,
            environ={},
        )
        == "development"
    )


def test_policy_never_executes_dotenv_as_shell_code(tmp_path: Path) -> None:
    marker = tmp_path / "should_not_exist"
    backend_dir = tmp_path / "backend"
    backend_dir.mkdir()
    (backend_dir / ".env").write_text(
        f"ENVIRONMENT=$(touch {marker})\n",
        encoding="utf-8",
    )
    with pytest.raises(DemoEnvironmentError, match="redacted unsupported value"):
        validate_demo_environment(
            project_root=tmp_path,
            backend_root=backend_dir,
            environ={},
        )
    assert not marker.exists()


def test_ordinary_settings_default_unchanged(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("ENVIRONMENT", raising=False)
    monkeypatch.chdir(tmp_path)
    settings = Settings(_env_file=None)
    assert settings.ENVIRONMENT == "development"


# ---------------------------------------------------------------------------
# Wrapper + shared policy consistency & interpreter selection tests
# ---------------------------------------------------------------------------


def test_wrapper_rejects_missing_environment_before_seeder(tmp_path: Path) -> None:
    wrapper, _ = _make_wrapper_sandbox(tmp_path)
    res = _run_wrapper(wrapper)
    assert res.returncode == 1
    assert "not explicitly declared" in res.stderr
    assert "CHILD_ENV=" not in res.stdout


@pytest.mark.parametrize("bad_env", ["production", "staging", "", "qa", "preprod"])
def test_wrapper_rejects_disallowed_shell_environment(tmp_path: Path, bad_env: str) -> None:
    wrapper, _ = _make_wrapper_sandbox(tmp_path, backend_env="ENVIRONMENT=development\n")
    res = _run_wrapper(wrapper, env_override={"ENVIRONMENT": bad_env})
    assert res.returncode == 1
    assert "refused" in res.stderr.lower()
    assert "CHILD_ENV=" not in res.stdout


@pytest.mark.parametrize("good_env", ["development", "dev", "local", "test", "testing"])
def test_wrapper_preserves_caller_shell_environment(tmp_path: Path, good_env: str) -> None:
    wrapper, _ = _make_wrapper_sandbox(tmp_path)
    res = _run_wrapper(wrapper, env_override={"ENVIRONMENT": good_env})
    assert res.returncode == 0
    assert f"CHILD_ENV={good_env}|" in res.stdout


def test_wrapper_preserves_unset_shell_when_dotenv_valid(tmp_path: Path) -> None:
    wrapper, _ = _make_wrapper_sandbox(tmp_path, backend_env="ENVIRONMENT=development\n")
    res = _run_wrapper(wrapper)
    assert res.returncode == 0
    assert "CHILD_ENV=<UNSET>|" in res.stdout


def test_wrapper_rejects_conflicting_and_duplicate_dotenv(tmp_path: Path) -> None:
    wrapper, _ = _make_wrapper_sandbox(
        tmp_path,
        backend_env="ENVIRONMENT=development\n",
        root_env="ENVIRONMENT=production\n",
    )
    res_conflict = _run_wrapper(wrapper)
    assert res_conflict.returncode == 1
    assert "CHILD_ENV=" not in res_conflict.stdout

    wrapper2, _ = _make_wrapper_sandbox(
        tmp_path / "dup",
        backend_env="ENVIRONMENT=dev\nENVIRONMENT=local\n",
    )
    res_dup = _run_wrapper(wrapper2)
    assert res_dup.returncode == 1
    assert "duplicate or ambiguous" in res_dup.stderr
    assert "CHILD_ENV=" not in res_dup.stdout


def test_wrapper_respects_qb_python_override_over_venv(tmp_path: Path) -> None:
    wrapper, backend_dir = _make_wrapper_sandbox(tmp_path)
    venv_bin = backend_dir / ".venv" / "bin"
    venv_bin.mkdir(parents=True)
    fake_venv_py = venv_bin / "python"
    fake_venv_py.write_text("#!/bin/sh\necho WRONG_INTERPRETER\nexit 99\n", encoding="utf-8")
    fake_venv_py.chmod(0o755)

    res = _run_wrapper(wrapper, env_override={"ENVIRONMENT": "development"})
    assert res.returncode == 0
    assert "CHILD_ENV=development|" in res.stdout
    assert "WRONG_INTERPRETER" not in res.stdout


@pytest.mark.parametrize("bad_python", ["", "/nonexistent/python3.12"])
def test_wrapper_fails_closed_on_invalid_qb_python(tmp_path: Path, bad_python: str) -> None:
    wrapper, backend_dir = _make_wrapper_sandbox(tmp_path)
    venv_bin = backend_dir / ".venv" / "bin"
    venv_bin.mkdir(parents=True)
    fake_venv_py = venv_bin / "python"
    fake_venv_py.write_text(f"#!{sys.executable}\nprint('FALLBACK_USED')\n", encoding="utf-8")
    fake_venv_py.chmod(0o755)

    res = _run_wrapper(
        wrapper,
        env_override={"QB_PYTHON": bad_python, "ENVIRONMENT": "development"},
        include_qb_python=False,
    )
    assert res.returncode == 1
    assert "QB_PYTHON" in res.stderr
    assert "FALLBACK_USED" not in res.stdout


def test_wrapper_never_executes_dotenv_or_leaks_secret(tmp_path: Path) -> None:
    marker = tmp_path / "pwned"
    secret = "postgres://user:TOP_SECRET_123@host/db"
    wrapper, _ = _make_wrapper_sandbox(
        tmp_path,
        backend_env=f"DATABASE_URL={secret}\nENVIRONMENT=$(touch {marker})\n",
    )
    res = _run_wrapper(wrapper)
    assert res.returncode == 1
    assert not marker.exists()
    assert "TOP_SECRET_123" not in res.stderr
    assert "CHILD_ENV=" not in res.stdout


# ---------------------------------------------------------------------------
# Direct Python entry-point validation (before any DB session/mutation)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("cmd", ["seed", "status", "reset"])
def test_seeder_cli_rejects_before_opening_db_session(
    monkeypatch: pytest.MonkeyPatch, cmd: str
) -> None:
    session_factory = MagicMock(side_effect=AssertionError("DB session must not be opened"))
    monkeypatch.setattr(demo_seeder, "async_session_factory", session_factory)
    monkeypatch.setattr(
        demo_seeder,
        "_assert_safe_demo_environment",
        MagicMock(side_effect=DemoEnvironmentError("ABC College demo command refused: test")),
    )
    monkeypatch.setattr(
        demo_seeder,
        "_assert_safe_demo_database_target",
        MagicMock(side_effect=AssertionError("DB target check must not run after env failure")),
    )

    argv = [cmd]
    if cmd == "reset":
        argv.append("--confirm-reset-abc-college-demo")
    args = demo_seeder._build_parser().parse_args(argv)
    with pytest.raises(DemoEnvironmentError, match="refused"):
        asyncio.run(demo_seeder._run_cli(args))
    session_factory.assert_not_called()


def test_seeder_direct_entry_rejects_missing_and_conflicting_env(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    fake_backend = tmp_path / "backend"
    fake_scripts = fake_backend / "scripts"
    fake_scripts.mkdir(parents=True)
    monkeypatch.setattr(demo_seeder, "__file__", str(fake_scripts / "seed_demo_abc_college.py"))
    monkeypatch.delenv("ENVIRONMENT", raising=False)
    monkeypatch.setattr(
        demo_seeder, "get_settings", MagicMock(return_value=MagicMock(ENVIRONMENT="development"))
    )

    with pytest.raises(DemoEnvironmentError, match="not explicitly declared"):
        demo_seeder._assert_safe_demo_environment()

    # Even if shell says development, conflicting settings must be rejected.
    monkeypatch.setenv("ENVIRONMENT", "development")
    monkeypatch.setattr(
        demo_seeder, "get_settings", MagicMock(return_value=MagicMock(ENVIRONMENT="production"))
    )
    with pytest.raises(DemoEnvironmentError, match="disallowed"):
        demo_seeder._assert_safe_demo_environment()


# ---------------------------------------------------------------------------
# R5 — Explicit declaration invariant (settings is cross-check only)
# ---------------------------------------------------------------------------


def test_r5_no_explicit_source_with_development_settings_rejected(tmp_path: Path) -> None:
    with pytest.raises(DemoEnvironmentError, match="not explicitly declared"):
        validate_demo_environment(
            project_root=tmp_path,
            backend_root=tmp_path / "backend",
            environ={},
            settings_environment="development",
            settings_provided=True,
        )


def test_r5_no_explicit_source_with_test_settings_rejected(tmp_path: Path) -> None:
    with pytest.raises(DemoEnvironmentError, match="not explicitly declared"):
        validate_demo_environment(
            project_root=tmp_path,
            backend_root=tmp_path / "backend",
            environ={},
            settings_environment="test",
            settings_provided=True,
        )


def test_r5_explicit_local_with_development_settings_allowed(tmp_path: Path) -> None:
    assert (
        validate_demo_environment(
            project_root=tmp_path,
            backend_root=tmp_path / "backend",
            environ={"ENVIRONMENT": "local"},
            settings_environment="development",
            settings_provided=True,
        )
        == "development"
    )


def test_r5_explicit_testing_with_test_settings_allowed(tmp_path: Path) -> None:
    assert (
        validate_demo_environment(
            project_root=tmp_path,
            backend_root=tmp_path / "backend",
            environ={"ENVIRONMENT": "testing"},
            settings_environment="test",
            settings_provided=True,
        )
        == "test"
    )


def test_r5_explicit_development_with_test_settings_rejected(tmp_path: Path) -> None:
    with pytest.raises(DemoEnvironmentError, match="conflicting"):
        validate_demo_environment(
            project_root=tmp_path,
            backend_root=tmp_path / "backend",
            environ={"ENVIRONMENT": "development"},
            settings_environment="test",
            settings_provided=True,
        )


def test_r5_explicit_testing_with_development_settings_rejected(tmp_path: Path) -> None:
    with pytest.raises(DemoEnvironmentError, match="conflicting"):
        validate_demo_environment(
            project_root=tmp_path,
            backend_root=tmp_path / "backend",
            environ={"ENVIRONMENT": "testing"},
            settings_environment="development",
            settings_provided=True,
        )


def test_r5_empty_explicit_declaration_with_valid_settings_rejected(tmp_path: Path) -> None:
    with pytest.raises(DemoEnvironmentError, match="empty ENVIRONMENT"):
        validate_demo_environment(
            project_root=tmp_path,
            backend_root=tmp_path / "backend",
            environ={"ENVIRONMENT": "   "},
            settings_environment="development",
            settings_provided=True,
        )


def test_r5_duplicate_declarations_with_valid_settings_rejected(tmp_path: Path) -> None:
    backend_dir = tmp_path / "backend"
    backend_dir.mkdir()
    (backend_dir / ".env").write_text(
        "ENVIRONMENT=development\nENVIRONMENT=development\n",
        encoding="utf-8",
    )
    with pytest.raises(DemoEnvironmentError, match="duplicate or ambiguous"):
        validate_demo_environment(
            project_root=tmp_path,
            backend_root=backend_dir,
            environ={},
            settings_environment="development",
            settings_provided=True,
        )


# ---------------------------------------------------------------------------
# R1 — Subprocess proof: policy runs BEFORE Settings / engine / session import
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("case_name", "shell_env", "backend_env", "expected_fragment"),
    [
        ("missing", {}, None, "not explicitly declared"),
        ("empty", {"ENVIRONMENT": ""}, None, "empty ENVIRONMENT"),
        ("unsupported", {"ENVIRONMENT": "qa"}, None, "redacted unsupported value"),
        ("production", {"ENVIRONMENT": "production"}, None, "production"),
        (
            "conflicting",
            {"ENVIRONMENT": "development"},
            "ENVIRONMENT=production\n",
            "disallowed",
        ),
        (
            "duplicate",
            {},
            "ENVIRONMENT=dev\nENVIRONMENT=local\n",
            "duplicate or ambiguous",
        ),
    ],
)
def test_r1_direct_cli_rejects_before_importing_settings_or_db_engine(
    tmp_path: Path,
    case_name: str,
    shell_env: dict[str, str],
    backend_env: str | None,
    expected_fragment: str,
) -> None:
    """Isolated subprocess blocks app.* and sqlalchemy imports during rejected CLI runs."""
    fake_backend = tmp_path / "backend"
    fake_scripts = fake_backend / "scripts"
    fake_scripts.mkdir(parents=True)
    shutil.copy2(REAL_POLICY, fake_scripts / "demo_env_policy.py")
    real_db_policy = REPO_ROOT / "backend" / "scripts" / "demo_db_policy.py"
    shutil.copy2(real_db_policy, fake_scripts / "demo_db_policy.py")
    real_seeder = REPO_ROOT / "backend" / "scripts" / "seed_demo_abc_college.py"
    shutil.copy2(real_seeder, fake_scripts / "seed_demo_abc_college.py")
    if backend_env is not None:
        (fake_backend / ".env").write_text(backend_env, encoding="utf-8")

    # Install a meta_path blocker that fails loudly if settings, db, domain, or sqlalchemy load.
    probe = (
        "import runpy, sys\n"
        "FORBIDDEN = ('app', 'sqlalchemy')\n"
        "class Blocker:\n"
        "    def find_spec(self, fullname, path, target=None):\n"
        "        top = fullname.split('.')[0]\n"
        "        if top in FORBIDDEN:\n"
        "            raise AssertionError(f'FORBIDDEN_IMPORT:{fullname}')\n"
        "        return None\n"
        "sys.meta_path.insert(0, Blocker())\n"
        f"sys.argv = [{str(fake_scripts / 'seed_demo_abc_college.py')!r}, 'seed']\n"
        "try:\n"
        f"    runpy.run_path({str(fake_scripts / 'seed_demo_abc_college.py')!r}, "
        "run_name='__main__')\n"
        "finally:\n"
        "    loaded = sorted(m for m in sys.modules if m.split('.')[0] in FORBIDDEN)\n"
        "    assert not loaded, f'FORBIDDEN_LOADED:{loaded}'\n"
    )
    env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "PYTHONDONTWRITEBYTECODE": "1"}
    env.update(shell_env)
    res = subprocess.run(
        [sys.executable, "-c", probe],
        cwd=str(fake_backend),
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    assert res.returncode == 1, f"{case_name}: rc={res.returncode} stderr={res.stderr}"
    assert "FORBIDDEN_IMPORT" not in res.stderr
    assert "FORBIDDEN_LOADED" not in res.stderr
    assert expected_fragment in res.stderr


# ---------------------------------------------------------------------------
# R4 — Exception sanitization (no secrets/DSNs in stdout or stderr)
# ---------------------------------------------------------------------------


def test_r4_main_suppresses_sensitive_unexpected_exceptions(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    dsn_secret = "postgresql+asyncpg://svc_admin:ULTRA_SECRET_PW_42@prod.internal:5432/live_db"
    monkeypatch.setattr(sys, "argv", ["seed_demo_abc_college.py", "seed"])
    monkeypatch.setattr(
        demo_seeder,
        "_assert_safe_demo_environment",
        MagicMock(side_effect=RuntimeError(f"Connection failed: {dsn_secret}")),
    )

    with pytest.raises(SystemExit) as exc_info:
        demo_seeder.main()

    assert exc_info.value.code == 1
    captured = capsys.readouterr()
    assert captured.out == ""
    assert "RuntimeError" in captured.err
    assert "ULTRA_SECRET_PW_42" not in captured.err
    assert "svc_admin" not in captured.err
    assert "prod.internal" not in captured.err
    assert "live_db" not in captured.err
    assert "postgresql+asyncpg://" not in captured.err


def test_r4_main_suppresses_sensitive_session_init_failure(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    from scripts.demo_db_policy import AuthorizedDemoTarget

    token_secret = "qbd_SENSITIVE_TOKEN_SENTINEL_789"
    target = AuthorizedDemoTarget(
        canonical_env="development",
        host="127.0.0.1",
        port=5432,
        database="queless_demo",
        via_database_url=True,
    )
    monkeypatch.setattr(
        sys, "argv", ["seed_demo_abc_college.py", "seed", "--expected-db", "queless_demo"]
    )
    monkeypatch.setattr(
        demo_seeder, "_assert_safe_demo_environment", MagicMock(return_value="development")
    )
    monkeypatch.setattr(
        demo_seeder, "_assert_safe_demo_database_target", MagicMock(return_value=target)
    )
    monkeypatch.setattr(
        demo_seeder,
        "_load_session_factory",
        MagicMock(side_effect=ValueError(f"Bad config value: {token_secret}")),
    )

    with pytest.raises(SystemExit) as exc_info:
        demo_seeder.main()

    assert exc_info.value.code == 1
    captured = capsys.readouterr()
    assert captured.out == ""
    assert "ValueError" in captured.err
    assert token_secret not in captured.err
    assert token_secret not in captured.out


def test_r4_main_preserves_sanitized_policy_and_password_errors(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    from unittest.mock import AsyncMock

    from scripts.demo_db_policy import AuthorizedDemoTarget

    class _NoopCtx:
        async def __aenter__(self):
            return MagicMock()

        async def __aexit__(self, exc_type, exc, tb):
            return False

    target = AuthorizedDemoTarget(
        canonical_env="development",
        host="127.0.0.1",
        port=5432,
        database="queless_demo",
        via_database_url=True,
    )
    monkeypatch.setattr(
        sys, "argv", ["seed_demo_abc_college.py", "seed", "--expected-db", "queless_demo"]
    )
    monkeypatch.setattr(
        demo_seeder,
        "_assert_safe_demo_environment",
        MagicMock(side_effect=DemoEnvironmentError("ABC College demo command refused: safe msg")),
    )
    with pytest.raises(SystemExit) as exc_info:
        demo_seeder.main()
    assert exc_info.value.code == 1
    assert "safe msg" in capsys.readouterr().err

    monkeypatch.setattr(
        demo_seeder, "_assert_safe_demo_environment", MagicMock(return_value="development")
    )
    monkeypatch.setattr(
        demo_seeder, "_assert_safe_demo_database_target", MagicMock(return_value=target)
    )
    monkeypatch.setattr(
        demo_seeder, "verify_live_database_authorization", AsyncMock(return_value="queless_demo")
    )
    monkeypatch.setattr(
        demo_seeder,
        "_resolve_demo_password",
        MagicMock(
            side_effect=demo_seeder.DemoPasswordError(
                "ABC_DEMO_PASSWORD must be at least 8 characters long."
            )
        ),
    )
    monkeypatch.setattr(demo_seeder, "_load_session_factory", MagicMock(return_value=_NoopCtx))
    with pytest.raises(SystemExit) as exc_info2:
        demo_seeder.main()
    assert exc_info2.value.code == 1
    assert "at least 8 characters" in capsys.readouterr().err
