"""Shared fail-closed environment safety policy for ABC College local demo tooling.

Single source of truth reused by both `scripts/demo_env.sh` and
`backend/scripts/seed_demo_abc_college.py`.

Design invariants:
- Zero database or application-settings imports on module load.
- Reuses `python-dotenv`'s parser (`dotenv.parser.parse_stream`) instead of
  shell regexes or sourcing `.env` files as executable code.
- Requires an explicit `ENVIRONMENT` declaration in at least one supported
  source (process environment, `backend/.env`, or repository-root `.env`).
- Rejects missing, empty, malformed, unsupported, production, staging,
  conflicting (across sources), and duplicate (within any single source)
  declarations.
- Never echoes arbitrary raw values, secrets, or connection strings in errors.
"""

from __future__ import annotations

import argparse
import io
import os
import re
import sys
from collections.abc import Mapping
from pathlib import Path

from dotenv.parser import parse_stream

CANONICAL_ALLOWED_DEMO_ENVIRONMENTS: frozenset[str] = frozenset({"development", "test"})
DEMO_ENVIRONMENT_ALIASES: Mapping[str, str] = {
    "development": "development",
    "dev": "development",
    "local": "development",
    "test": "test",
    "testing": "test",
}
ALLOWED_DEMO_ENVIRONMENTS: frozenset[str] = frozenset(DEMO_ENVIRONMENT_ALIASES.keys())
_KNOWN_DISALLOWED_LABELS: frozenset[str] = frozenset({"production", "staging"})
_ENV_KEY_RE = re.compile(r"^\s*(?:export\s+)?environment\s*=", re.IGNORECASE)


class DemoEnvironmentError(RuntimeError):
    """Raised when demo environment configuration violates the fail-closed policy."""


def _safe_label(normalized: str) -> str:
    """Returns a non-sensitive diagnostic label for an ENVIRONMENT value."""
    if not normalized:
        return "<empty>"
    if normalized in DEMO_ENVIRONMENT_ALIASES:
        return repr(normalized)
    if normalized in _KNOWN_DISALLOWED_LABELS:
        return repr(normalized)
    return "<redacted unsupported value>"


def _canonicalize_env_value(raw_value: str | None, *, source_name: str) -> str:
    """Validates and canonicalizes a single declared ENVIRONMENT value."""
    normalized = (raw_value or "").strip().lower()
    if not normalized:
        raise DemoEnvironmentError(
            f"ABC College demo command refused: {source_name} declares an empty "
            "ENVIRONMENT value. Set ENVIRONMENT explicitly to one of: "
            f"{sorted(ALLOWED_DEMO_ENVIRONMENTS)}."
        )
    canonical = DEMO_ENVIRONMENT_ALIASES.get(normalized)
    if canonical is None:
        raise DemoEnvironmentError(
            f"ABC College demo command refused: {source_name} declares disallowed "
            f"ENVIRONMENT={_safe_label(normalized)}. Allowed values only: "
            f"{sorted(ALLOWED_DEMO_ENVIRONMENTS)}."
        )
    return canonical


def _extract_env_declarations_from_file(env_file: Path, *, source_name: str) -> list[str]:
    """Safely extracts all ENVIRONMENT declarations from a dotenv file.

    Returns a list of raw values in file order. Raises `DemoEnvironmentError`
    on unreadable files or malformed `ENVIRONMENT=` bindings.
    """
    if not env_file.is_file():
        return []
    try:
        content = env_file.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError) as exc:
        raise DemoEnvironmentError(
            f"ABC College demo command refused: unable to read {source_name} "
            f"({type(exc).__name__})."
        ) from exc

    values: list[str] = []
    for binding in parse_stream(io.StringIO(content)):
        if binding.error:
            raw_line = binding.original.string if binding.original is not None else ""
            if _ENV_KEY_RE.match(raw_line):
                raise DemoEnvironmentError(
                    f"ABC College demo command refused: {source_name} contains a "
                    "malformed or ambiguous ENVIRONMENT declaration."
                )
            continue
        if binding.key is not None and binding.key.strip().lower() == "environment":
            values.append(binding.value if binding.value is not None else "")
    return values


def _extract_env_declarations_from_environ(environ: Mapping[str, str]) -> list[str]:
    """Extracts all case-insensitive ENVIRONMENT keys from a process environment map."""
    return [val for key, val in environ.items() if key.strip().lower() == "environment"]


def _resolve_single_source(values: list[str], *, source_name: str) -> str | None:
    """Validates declarations within a single source, rejecting duplicates."""
    if not values:
        return None
    if len(values) > 1:
        raise DemoEnvironmentError(
            f"ABC College demo command refused: {source_name} contains "
            f"{len(values)} duplicate or ambiguous ENVIRONMENT declarations. "
            "Declare ENVIRONMENT exactly once per source."
        )
    return _canonicalize_env_value(values[0], source_name=source_name)


def validate_demo_environment(
    *,
    project_root: Path | None = None,
    backend_root: Path | None = None,
    environ: Mapping[str, str] | None = None,
    settings_environment: str | None = None,
    settings_provided: bool = False,
) -> str:
    """Validates explicit, consistent, authorized demo environment configuration.

    Checks all supported sources:
    1. Process environment (`os.environ` or supplied `environ`)
    2. `backend/.env` (when `backend_root` is provided)
    3. `<project_root>/.env` (when `project_root` is provided and distinct)
    4. Optional loaded `Settings.ENVIRONMENT` (when `settings_provided=True`)

    Returns the canonical approved environment name (`"development"` or `"test"`).
    Raises `DemoEnvironmentError` on any violation.
    """
    env_map = os.environ if environ is None else environ
    resolved_sources: list[tuple[str, str]] = []

    shell_values = _extract_env_declarations_from_environ(env_map)
    shell_canonical = _resolve_single_source(shell_values, source_name="process environment")
    if shell_canonical is not None:
        resolved_sources.append(("process environment", shell_canonical))

    seen_files: set[Path] = set()
    file_candidates: list[tuple[str, Path]] = []
    if backend_root is not None:
        file_candidates.append(("backend/.env", backend_root / ".env"))
    if project_root is not None:
        file_candidates.append((".env", project_root / ".env"))

    for source_name, env_path in file_candidates:
        try:
            real_path = env_path.resolve()
        except OSError:
            real_path = env_path
        if real_path in seen_files:
            continue
        seen_files.add(real_path)
        file_values = _extract_env_declarations_from_file(env_path, source_name=source_name)
        file_canonical = _resolve_single_source(file_values, source_name=source_name)
        if file_canonical is not None:
            resolved_sources.append((source_name, file_canonical))

    if not resolved_sources:
        raise DemoEnvironmentError(
            "ABC College demo command refused: ENVIRONMENT is not explicitly declared "
            "in the process environment, backend/.env, or .env. Set ENVIRONMENT explicitly "
            f"to one of: {sorted(ALLOWED_DEMO_ENVIRONMENTS)}. Application settings defaults "
            "cannot satisfy this requirement."
        )

    if settings_provided:
        settings_canonical = _canonicalize_env_value(
            settings_environment, source_name="application settings"
        )
        resolved_sources.append(("application settings", settings_canonical))

    distinct_canonicals = {canonical for _, canonical in resolved_sources}
    if len(distinct_canonicals) > 1:
        summary = ", ".join(f"{source}={canonical!r}" for source, canonical in resolved_sources)
        raise DemoEnvironmentError(
            "ABC College demo command refused: conflicting ENVIRONMENT declarations "
            f"across configuration sources ({summary}). All declared sources must "
            "resolve to the same allowed canonical environment."
        )

    return resolved_sources[0][1]


def _build_cli_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Validate ABC College local demo environment safety policy."
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="Validate configuration and exit 0 if allowed, 1 otherwise.",
    )
    parser.add_argument(
        "--project-root",
        type=Path,
        default=None,
        help="Repository root directory containing optional .env.",
    )
    parser.add_argument(
        "--backend-root",
        type=Path,
        default=None,
        help="Backend directory containing optional backend/.env.",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    args = _build_cli_parser().parse_args(argv)
    if not args.check:
        print("ERROR: --check is required.", file=sys.stderr)
        return 2
    default_backend = Path(__file__).resolve().parent.parent
    backend_root = args.backend_root if args.backend_root is not None else default_backend
    project_root = args.project_root if args.project_root is not None else backend_root.parent
    try:
        validate_demo_environment(project_root=project_root, backend_root=backend_root)
    except DemoEnvironmentError as exc:
        print(f"[demo_env:ERROR] {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
