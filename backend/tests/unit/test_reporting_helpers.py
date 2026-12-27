"""Unit tests for operational reporting helpers (timezone, DST, CSV safety, stats)."""

from datetime import UTC, date, datetime

import pytest
from fastapi import HTTPException

from app.domain.enums import DataProvenance
from app.schemas.reports import ObservationStatus, ReportingProvenanceClass
from app.services.reporting_service import (
    _build_completion_rate,
    _classify_provenance,
    _compute_stats_from_samples,
    _generate_hour_buckets,
    resolve_date_window,
    resolve_timezone,
    sanitize_csv_cell,
)


def test_resolve_timezone_valid_and_invalid_fallback() -> None:
    kolkata = resolve_timezone("Asia/Kolkata")
    assert kolkata.is_valid is True
    assert kolkata.fallback_applied is False
    assert kolkata.resolved_name == "Asia/Kolkata"

    ny = resolve_timezone("America/New_York")
    assert ny.is_valid is True
    assert ny.resolved_name == "America/New_York"

    for bad in (None, "", "   ", "Invalid/Timezone", "UTC'; DROP TABLE locations;--", "A" * 60):
        res = resolve_timezone(bad)
        assert res.is_valid is False
        assert res.fallback_applied is True
        assert res.resolved_name == "UTC"


def test_resolve_date_window_defaults_and_bounds() -> None:
    tz = resolve_timezone("Asia/Kolkata")
    # 2026-12-26 20:00 UTC is 2026-12-27 01:30 IST.
    now = datetime(2026, 12, 26, 20, 0, tzinfo=UTC)
    win = resolve_date_window(None, None, tz, now)
    assert win.end_date == date(2026, 12, 27)
    assert win.start_date == date(2026, 12, 21)
    assert win.inclusive_days == 7
    # 2026-12-21 00:00 IST == 2026-12-20 18:30 UTC
    assert win.utc_start == datetime(2026, 12, 20, 18, 30, tzinfo=UTC)
    # 2026-12-28 00:00 IST == 2026-12-27 18:30 UTC
    assert win.utc_end_exclusive == datetime(2026, 12, 27, 18, 30, tzinfo=UTC)

    # Exactly 93 inclusive days allowed (e.g. Jan 1 -> Apr 3 in non-leap year 2026 = 31+28+31+3=93)
    win_93 = resolve_date_window(date(2026, 1, 1), date(2026, 4, 3), tz, now)
    assert win_93.inclusive_days == 93

    # 94 inclusive days rejected
    with pytest.raises(HTTPException) as exc94:
        resolve_date_window(date(2026, 1, 1), date(2026, 4, 4), tz, now)
    assert exc94.value.status_code == 422

    # Inverted range rejected
    with pytest.raises(HTTPException) as exc_inv:
        resolve_date_window(date(2026, 4, 5), date(2026, 4, 1), tz, now)
    assert exc_inv.value.status_code == 422


def test_dst_hour_buckets_spring_forward_and_fall_back() -> None:
    ny = resolve_timezone("America/New_York")
    now = datetime(2026, 12, 1, 0, 0, tzinfo=UTC)

    # Spring-forward: 2026-03-08 has 23 local hours.
    spring = resolve_date_window(date(2026, 3, 8), date(2026, 3, 8), ny, now)
    spring_buckets = _generate_hour_buckets(spring)
    assert len(spring_buckets) == 23
    hours = [b.local_hour for b in spring_buckets]
    assert 2 not in hours

    # Fall-back: 2026-11-01 has 25 local hours with two distinct 01:00 entries.
    fall = resolve_date_window(date(2026, 11, 1), date(2026, 11, 1), ny, now)
    fall_buckets = _generate_hour_buckets(fall)
    assert len(fall_buckets) == 25
    one_am = [b for b in fall_buckets if b.local_hour == 1]
    assert len(one_am) == 2
    assert one_am[0].bucket_start_utc != one_am[1].bucket_start_utc
    assert one_am[0].utc_offset_label == "UTC-04:00"
    assert one_am[1].utc_offset_label == "UTC-05:00"


def test_sanitize_csv_cell_prevents_formula_injection() -> None:
    dangerous = [
        "=SUM(A1:A2)",
        "+1+1",
        "-2+3",
        "@cmd|' /C calc'!A0",
        "\t=1+1",
        "\r\n=1+1",
        "   =cmd",
        " \t\n +123",
        "\x00=1+1",
        "\u200b@evil()",
        "\ufeff-danger",
    ]
    for payload in dangerous:
        assert sanitize_csv_cell(payload).startswith("'"), f"Failed to neutralize {payload!r}"

    assert sanitize_csv_cell("General OPD") == "General OPD"
    assert sanitize_csv_cell("UTC-05:00") == "UTC-05:00"
    assert sanitize_csv_cell(42) == "42"
    assert sanitize_csv_cell(12.5) == "12.5"
    assert sanitize_csv_cell(None) == ""
    assert sanitize_csv_cell(True) == "true"


def test_observation_status_and_completion_rate_semantics() -> None:
    # Genuine zero activity
    zero_act = _compute_stats_from_samples(
        "total_queue_wait", [], cohort_size=0, excluded_missing=0, excluded_negative=0
    )
    assert zero_act.status == ObservationStatus.NO_ACTIVITY
    assert zero_act.avg_seconds is None

    # No valid observations (cohort existed but all excluded)
    no_valid = _compute_stats_from_samples(
        "total_queue_wait", [], cohort_size=2, excluded_missing=1, excluded_negative=1
    )
    assert no_valid.status == ObservationStatus.NO_VALID_OBSERVATIONS
    assert no_valid.avg_seconds is None

    # Low sample (< 5)
    low = _compute_stats_from_samples(
        "total_queue_wait",
        [60, 120, 180, 240],
        cohort_size=4,
        excluded_missing=0,
        excluded_negative=0,
    )
    assert low.status == ObservationStatus.INSUFFICIENT_SAMPLE
    assert low.is_low_sample is True
    assert low.avg_seconds == 150.0
    assert low.median_seconds == 150.0

    # Sufficient (>= 5)
    suff = _compute_stats_from_samples(
        "total_queue_wait",
        [60, 120, 180, 240, 300],
        cohort_size=5,
        excluded_missing=0,
        excluded_negative=0,
    )
    assert suff.status == ObservationStatus.SUFFICIENT
    assert suff.is_low_sample is False
    assert suff.min_seconds == 60.0
    assert suff.max_seconds == 300.0

    # Completion rate: zero denominator returns None
    rate_zero = _build_completion_rate(completed=0, cancelled=0, no_show=0, in_flight=3)
    assert rate_zero.rate is None
    assert rate_zero.denominator_terminal == 0
    assert rate_zero.in_flight_count == 3
    assert rate_zero.status == ObservationStatus.NO_VALID_OBSERVATIONS

    rate_empty = _build_completion_rate(completed=0, cancelled=0, no_show=0, in_flight=0)
    assert rate_empty.rate is None
    assert rate_empty.status == ObservationStatus.NO_ACTIVITY

    rate_ok = _build_completion_rate(completed=4, cancelled=1, no_show=1, in_flight=2)
    assert rate_ok.numerator_completed == 4
    assert rate_ok.denominator_terminal == 6
    assert rate_ok.in_flight_count == 2
    assert rate_ok.rate == round(4 / 6, 4)
    assert rate_ok.status == ObservationStatus.SUFFICIENT


def test_classify_provenance_rollup() -> None:
    assert (
        _classify_provenance(DataProvenance.SIMULATED, [DataProvenance.SIMULATED])
        == ReportingProvenanceClass.FULLY_SIMULATED_FIXTURE
    )
    assert (
        _classify_provenance(DataProvenance.SIMULATED, [DataProvenance.MANUALLY_MAINTAINED])
        == ReportingProvenanceClass.MIXED_PROVENANCE
    )
    assert (
        _classify_provenance(DataProvenance.VERIFIED_SOURCE, [DataProvenance.SIMULATED])
        == ReportingProvenanceClass.MIXED_PROVENANCE
    )
    assert (
        _classify_provenance(DataProvenance.MANUALLY_MAINTAINED, [DataProvenance.UNVERIFIED])
        == ReportingProvenanceClass.NON_SIMULATED
    )
