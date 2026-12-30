"""Operational reporting and platform analytics service (Phase 2F.2).

Design guarantees:
- Strict authorization enforced via AccessScopeService BEFORE running report SQL.
- All report SQL applies explicit facility/service scope predicates.
- Explicit cohort separation:
  * intake_cohort -> queue_sessions.issued_date
  * completion_activity -> queue_sessions.status='COMPLETED' AND completed_at in UTC window
  * current_snapshot -> point-in-time counts at generated_at
- No mixing of IN_SERVICE sessions into completed-session wait/duration statistics.
- Handed-off sessions counted exactly once at facility and service levels.
- Counter breakdown never blindly attributes missing completion events to starting counter
  and never computes per-counter durations/rankings/SLA from handed-off sessions.
- Validated IANA timezones with explicit UTC fallback and structured warnings.
- Facility-local date ranges converted to sargable UTC range predicates.
- Strict separation of non-simulated, mixed-provenance, and simulated records.
"""

import csv
import io
import uuid
from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import HTTPException, status
from sqlalchemy import bindparam, func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.domain.enums import (
    CounterStatus,
    DataProvenance,
    PartnershipStatus,
    PublicationStatus,
    QueueEventType,
    QueueSessionStatus,
    VerificationStatus,
)
from app.domain.exceptions import OperationNotPermittedError, ResourceNotFoundError
from app.domain.models import Counter, Location, QueueSession, Service, User
from app.schemas.reports import (
    DEFAULT_REPORT_WINDOW_DAYS,
    LOW_SAMPLE_THRESHOLD,
    MAX_REPORT_WINDOW_DAYS,
    AdminAnalyticsFacilitiesResponse,
    AdminAnalyticsOverviewResponse,
    AdminAnalyticsWindowMeta,
    AdminDirectoryPosture,
    AdminFacilityAnalyticsItem,
    AdminProvenanceBreakdown,
    CompletionActivityMetrics,
    CompletionRateMetric,
    CounterBreakdownItem,
    CurrentOperationalSnapshot,
    DailyReportPoint,
    DataQualityWarning,
    ExportDataset,
    FacilityCountersReportResponse,
    FacilityDailyReportResponse,
    FacilityHourlyReportResponse,
    FacilityReportSummaryResponse,
    FacilityServicesReportResponse,
    HourlyReportPoint,
    IntakeCohortMetrics,
    MetricStats,
    ObservationStatus,
    ProvenanceScopedTotals,
    ReportDataQuality,
    ReportFacilityMeta,
    ReportingProvenanceClass,
    ReportWindowMeta,
    ServiceBreakdownItem,
    WarningSeverity,
)
from app.services.access_scope_service import AccessScopeService

_CSV_DANGEROUS_PREFIXES = ("=", "+", "-", "@", "\t", "\r", "\n")
_CSV_STRIP_CHARS = (
    " \t\r\n\v\f\x00\x01\x02\x03\x04\x05\x06\x07\x08\x0b\x0c\x0e\x0f"
    "\x10\x11\x12\x13\x14\x15\x16\x17\x18\x19\x1a\x1b\x1c\x1d\x1e\x1f"
    "\x7f\u00a0\u200b\u200c\u200d\ufeff"
)
_MAX_CSV_EXPORT_ROWS = 5_000
_MAX_EXPORT_SERVICES_COUNTERS = 500
_KNOWN_SAFE_PG_TIMEZONES: frozenset[str] = frozenset({"UTC", "Asia/Kolkata"})

METRIC_LIMITATIONS: list[str] = [
    "Wait and service-duration aggregates use only status='COMPLETED' sessions inside "
    "the completion window; IN_SERVICE sessions are never mixed in.",
    "Historical wait averages are never derived from estimated wait snapshots or "
    "wait_observations.",
    "Handed-off sessions are counted once in facility and service completion totals.",
    "Unsupported metrics omitted: historical counter utilization, operator rankings, "
    "and SLA compliance percentages.",
]

COUNTER_METRIC_LIMITATIONS: list[str] = [
    "Per-counter service duration, staff efficiency, operator rankings, historical "
    "counter utilization, and SLA percentages are intentionally omitted because "
    "ServiceSession.counter_id records only the starting counter for handed-off sessions.",
    "Missing completion events are attributed to ServiceSession.counter_id only when "
    "persisted evidence establishes zero handoffs and a single unambiguous counter.",
]


@dataclass(frozen=True, slots=True)
class ResolvedTimezone:
    """Validated IANA timezone resolution with explicit fallback metadata."""

    configured: str | None
    resolved_name: str
    tzinfo: ZoneInfo
    is_valid: bool
    fallback_applied: bool


@dataclass(frozen=True, slots=True)
class ResolvedDateWindow:
    """Validated inclusive calendar window mapped to UTC bounds."""

    start_date: date
    end_date: date
    inclusive_days: int
    utc_start: datetime
    utc_end_exclusive: datetime
    tz: ResolvedTimezone


@dataclass(frozen=True, slots=True)
class HourBucket:
    """Unique hour bucket preserving DST fall-back separation via UTC start."""

    bucket_start_utc: datetime
    local_date: date
    local_hour: int
    utc_offset_label: str


def _format_utc_offset_label(dt_local: datetime) -> str:
    """Formats offset as 'UTC+05:30' / 'UTC-05:00' so it never starts with '-' in CSV."""
    offset = dt_local.utcoffset()
    if offset is None:
        return "UTC+00:00"
    total_minutes = int(offset.total_seconds() // 60)
    sign = "+" if total_minutes >= 0 else "-"
    abs_minutes = abs(total_minutes)
    hours, minutes = divmod(abs_minutes, 60)
    return f"UTC{sign}{hours:02d}:{minutes:02d}"


def resolve_timezone(raw_tz: str | None) -> ResolvedTimezone:
    """Validates an IANA timezone name; falls back explicitly to UTC if invalid/missing."""
    cleaned = (raw_tz or "").strip()
    if not cleaned or len(cleaned) > 50 or any(ch in cleaned for ch in ("\x00", ";", "'", '"')):
        return ResolvedTimezone(
            configured=raw_tz,
            resolved_name="UTC",
            tzinfo=ZoneInfo("UTC"),
            is_valid=False,
            fallback_applied=True,
        )
    try:
        tz = ZoneInfo(cleaned)
        return ResolvedTimezone(
            configured=raw_tz,
            resolved_name=cleaned,
            tzinfo=tz,
            is_valid=True,
            fallback_applied=False,
        )
    except (ZoneInfoNotFoundError, ValueError):
        return ResolvedTimezone(
            configured=raw_tz,
            resolved_name="UTC",
            tzinfo=ZoneInfo("UTC"),
            is_valid=False,
            fallback_applied=True,
        )


def resolve_date_window(
    start_date: date | None,
    end_date: date | None,
    tz: ResolvedTimezone,
    now_utc: datetime,
) -> ResolvedDateWindow:
    """Validates start/end dates (default 7 inclusive days, max 93 inclusive days)."""
    today_local = now_utc.astimezone(tz.tzinfo).date()
    resolved_end = end_date if end_date is not None else today_local
    resolved_start = (
        start_date
        if start_date is not None
        else resolved_end - timedelta(days=DEFAULT_REPORT_WINDOW_DAYS - 1)
    )
    if resolved_start > resolved_end:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="start_date must not be after end_date.",
        )
    inclusive_days = (resolved_end - resolved_start).days + 1
    if inclusive_days > MAX_REPORT_WINDOW_DAYS:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=(
                f"Reporting window cannot exceed {MAX_REPORT_WINDOW_DAYS} inclusive calendar days "
                f"(requested {inclusive_days})."
            ),
        )
    end_next = resolved_end + timedelta(days=1)
    start_local = datetime(
        resolved_start.year,
        resolved_start.month,
        resolved_start.day,
        0,
        0,
        tzinfo=tz.tzinfo,
        fold=0,
    )
    end_local_excl = datetime(
        end_next.year,
        end_next.month,
        end_next.day,
        0,
        0,
        tzinfo=tz.tzinfo,
        fold=0,
    )
    return ResolvedDateWindow(
        start_date=resolved_start,
        end_date=resolved_end,
        inclusive_days=inclusive_days,
        utc_start=start_local.astimezone(UTC),
        utc_end_exclusive=end_local_excl.astimezone(UTC),
        tz=tz,
    )


def _generate_hour_buckets(window: ResolvedDateWindow) -> list[HourBucket]:
    """Iterates UTC hours inside `[utc_start, utc_end_exclusive)` to preserve DST accuracy."""
    buckets: list[HourBucket] = []
    # Align down to exact UTC hour boundary? No: half-hour zones (+05:30) start at :30 UTC,
    # so stepping +1 hour from utc_start yields exact facility-local hourly boundaries.
    cursor = window.utc_start
    while cursor < window.utc_end_exclusive:
        local_dt = cursor.astimezone(window.tz.tzinfo)
        buckets.append(
            HourBucket(
                bucket_start_utc=cursor,
                local_date=local_dt.date(),
                local_hour=local_dt.hour,
                utc_offset_label=_format_utc_offset_label(local_dt),
            )
        )
        cursor += timedelta(hours=1)
    return buckets


def _classify_provenance(
    location_provenance: str,
    service_provenances: list[str],
) -> ReportingProvenanceClass:
    """Computes reporting rollup from existing `data_provenance` values only."""
    loc_sim = location_provenance == DataProvenance.SIMULATED
    if not service_provenances:
        return (
            ReportingProvenanceClass.FULLY_SIMULATED_FIXTURE
            if loc_sim
            else ReportingProvenanceClass.NON_SIMULATED
        )
    all_svc_sim = all(p == DataProvenance.SIMULATED for p in service_provenances)
    any_svc_sim = any(p == DataProvenance.SIMULATED for p in service_provenances)
    if loc_sim and all_svc_sim:
        return ReportingProvenanceClass.FULLY_SIMULATED_FIXTURE
    if loc_sim != any_svc_sim or (loc_sim and not all_svc_sim):
        return ReportingProvenanceClass.MIXED_PROVENANCE
    return ReportingProvenanceClass.NON_SIMULATED


def _observation_status(
    sample_count: int,
    cohort_size: int,
    excluded_anomalies: int,
) -> ObservationStatus:
    if sample_count >= LOW_SAMPLE_THRESHOLD:
        return ObservationStatus.SUFFICIENT
    if sample_count > 0:
        return ObservationStatus.INSUFFICIENT_SAMPLE
    if cohort_size > 0 or excluded_anomalies > 0:
        return ObservationStatus.NO_VALID_OBSERVATIONS
    return ObservationStatus.NO_ACTIVITY


def _round_opt(value: float | None, digits: int = 2) -> float | None:
    if value is None:
        return None
    return round(float(value), digits)


def _build_metric_stats(
    metric_name: str,
    *,
    cohort_size: int,
    sample_count: int,
    avg_s: float | None,
    median_s: float | None,
    p95_s: float | None,
    min_s: float | None,
    max_s: float | None,
    excluded_missing: int,
    excluded_negative: int,
    metric_basis: str = "completed_at",
) -> MetricStats:
    has_samples = sample_count > 0
    return MetricStats(
        metric_name=metric_name,
        metric_basis=metric_basis,
        status=_observation_status(sample_count, cohort_size, excluded_missing + excluded_negative),
        sample_count=sample_count,
        low_sample_threshold=LOW_SAMPLE_THRESHOLD,
        is_low_sample=0 < sample_count < LOW_SAMPLE_THRESHOLD,
        avg_seconds=_round_opt(avg_s) if has_samples else None,
        median_seconds=_round_opt(median_s) if has_samples else None,
        p95_seconds=_round_opt(p95_s) if has_samples else None,
        min_seconds=_round_opt(min_s) if has_samples else None,
        max_seconds=_round_opt(max_s) if has_samples else None,
        excluded_missing_count=excluded_missing,
        excluded_negative_count=excluded_negative,
    )


def _compute_stats_from_samples(
    metric_name: str,
    samples: list[float],
    *,
    cohort_size: int,
    excluded_missing: int,
    excluded_negative: int,
) -> MetricStats:
    """Computes exact linear-interpolated percentile_cont stats from in-memory samples."""
    n = len(samples)
    if n == 0:
        return _build_metric_stats(
            metric_name,
            cohort_size=cohort_size,
            sample_count=0,
            avg_s=None,
            median_s=None,
            p95_s=None,
            min_s=None,
            max_s=None,
            excluded_missing=excluded_missing,
            excluded_negative=excluded_negative,
        )
    s = sorted(samples)

    def _pct(p: float) -> float:
        if n == 1:
            return s[0]
        idx = p * (n - 1)
        lo = int(idx)
        hi = min(lo + 1, n - 1)
        frac = idx - lo
        return s[lo] + (s[hi] - s[lo]) * frac

    return _build_metric_stats(
        metric_name,
        cohort_size=cohort_size,
        sample_count=n,
        avg_s=sum(s) / n,
        median_s=_pct(0.5),
        p95_s=_pct(0.95),
        min_s=s[0],
        max_s=s[-1],
        excluded_missing=excluded_missing,
        excluded_negative=excluded_negative,
    )


def _build_completion_rate(
    completed: int,
    cancelled: int,
    no_show: int,
    in_flight: int,
) -> CompletionRateMetric:
    terminal = completed + cancelled + no_show
    if terminal == 0:
        status_val = (
            ObservationStatus.NO_VALID_OBSERVATIONS
            if in_flight > 0
            else ObservationStatus.NO_ACTIVITY
        )
        rate = None
    else:
        status_val = (
            ObservationStatus.SUFFICIENT
            if terminal >= LOW_SAMPLE_THRESHOLD
            else ObservationStatus.INSUFFICIENT_SAMPLE
        )
        rate = round(completed / terminal, 4)
    return CompletionRateMetric(
        numerator_completed=completed,
        denominator_terminal=terminal,
        in_flight_count=in_flight,
        rate=rate,
        status=status_val,
    )


def sanitize_csv_cell(value: Any) -> str:
    """Prevents CSV/spreadsheet formula injection including leading whitespace/control chars."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int | float):
        return str(value)
    text_val = str(value)
    if not text_val:
        return ""
    stripped = text_val.lstrip(_CSV_STRIP_CHARS)
    if text_val.startswith(_CSV_DANGEROUS_PREFIXES) or (
        stripped and stripped.startswith(_CSV_DANGEROUS_PREFIXES)
    ):
        return "'" + text_val
    return text_val


def _parse_uuid_safe(raw: Any) -> uuid.UUID | None:
    if raw is None:
        return None
    if isinstance(raw, uuid.UUID):
        return raw
    try:
        return uuid.UUID(str(raw))
    except (ValueError, TypeError):
        return None


def _build_data_quality_warnings(
    *,
    tz: ResolvedTimezone,
    legacy_no_issued: int,
    missing_ts: int,
    negative_dur: int,
    invalid_called_ts: int,
    missing_first_call: int,
    dup_terminal: int,
    conflict_terminal: int,
    dup_starts: int,
    dup_handoffs: int,
    unknown_completion_counter: int,
    provenance_class: ReportingProvenanceClass | None = None,
    environment: str,
    is_prod_telemetry: bool,
) -> list[DataQualityWarning]:
    warnings: list[DataQualityWarning] = []
    if tz.fallback_applied:
        warnings.append(
            DataQualityWarning(
                code="invalid_timezone_fallback_utc",
                severity=WarningSeverity.WARNING,
                message=(
                    f"Configured facility timezone '{tz.configured or ''}' is invalid; "
                    "explicitly fell back to UTC for windowing and local-date aggregation."
                ),
            )
        )
    if legacy_no_issued > 0:
        warnings.append(
            DataQualityWarning(
                code="legacy_sessions_without_issued_date",
                severity=WarningSeverity.WARNING,
                message=(
                    f"{legacy_no_issued} session(s) checked in during the window lack "
                    "issued_date and are excluded from issued_date intake-cohort totals."
                ),
                count=legacy_no_issued,
            )
        )
    if missing_ts > 0:
        warnings.append(
            DataQualityWarning(
                code="missing_timestamp_anomalies",
                severity=WarningSeverity.WARNING,
                message=(
                    f"{missing_ts} completed-session metric observation(s) were excluded "
                    "due to missing required timestamps."
                ),
                count=missing_ts,
            )
        )
    if negative_dur > 0:
        warnings.append(
            DataQualityWarning(
                code="negative_duration_anomalies",
                severity=WarningSeverity.WARNING,
                message=(
                    f"{negative_dur} negative timestamp duration(s) were excluded from aggregates."
                ),
                count=negative_dur,
            )
        )
    if invalid_called_ts > 0:
        warnings.append(
            DataQualityWarning(
                code="invalid_called_event_timestamps",
                severity=WarningSeverity.WARNING,
                message=(
                    f"{invalid_called_ts} CALLED event(s) occurred before checked_in_at "
                    "and were excluded from first-call wait calculations."
                ),
                count=invalid_called_ts,
            )
        )
    if missing_first_call > 0:
        warnings.append(
            DataQualityWarning(
                code="missing_first_call_events",
                severity=WarningSeverity.INFO,
                message=(
                    f"{missing_first_call} completed session(s) have no reliable CALLED event; "
                    "first_call_wait reports a separate sample count."
                ),
                count=missing_first_call,
            )
        )
    if dup_terminal > 0:
        warnings.append(
            DataQualityWarning(
                code="duplicate_terminal_events",
                severity=WarningSeverity.WARNING,
                message=(
                    f"{dup_terminal} duplicate SERVICE_COMPLETED event(s) detected; "
                    "session-level totals still count each completed session once."
                ),
                count=dup_terminal,
            )
        )
    if conflict_terminal > 0:
        warnings.append(
            DataQualityWarning(
                code="conflicting_terminal_events",
                severity=WarningSeverity.WARNING,
                message=(
                    f"{conflict_terminal} conflicting terminal event set(s) detected; "
                    "ambiguous completing counters are classified as unknown."
                ),
                count=conflict_terminal,
            )
        )
    if dup_starts > 0:
        warnings.append(
            DataQualityWarning(
                code="duplicate_start_events",
                severity=WarningSeverity.WARNING,
                message=(
                    f"{dup_starts} duplicate SERVICE_STARTED event(s) detected; "
                    "counter starts deduplicate by queue session."
                ),
                count=dup_starts,
            )
        )
    if dup_handoffs > 0:
        warnings.append(
            DataQualityWarning(
                code="duplicate_handoff_events",
                severity=WarningSeverity.WARNING,
                message=(
                    f"{dup_handoffs} logically duplicate SESSION_HANDED_OFF event(s) detected "
                    "and deduplicated from handoff counts."
                ),
                count=dup_handoffs,
            )
        )
    if unknown_completion_counter > 0:
        warnings.append(
            DataQualityWarning(
                code="unknown_completing_counter",
                severity=WarningSeverity.INFO,
                message=(
                    f"{unknown_completion_counter} completed session(s) lack unambiguous "
                    "completing-counter evidence and are tracked separately."
                ),
                count=unknown_completion_counter,
            )
        )
    if provenance_class == ReportingProvenanceClass.FULLY_SIMULATED_FIXTURE:
        warnings.append(
            DataQualityWarning(
                code="simulated_fixture_data",
                severity=WarningSeverity.INFO,
                message=(
                    "This report covers fully simulated fixture records, not real-world adoption."
                ),
            )
        )
    elif provenance_class == ReportingProvenanceClass.MIXED_PROVENANCE:
        warnings.append(
            DataQualityWarning(
                code="mixed_provenance_data",
                severity=WarningSeverity.WARNING,
                message=(
                    "Selected scope mixes simulated and non-simulated provenance records. "
                    "Do not interpret as real-world operational adoption."
                ),
            )
        )
    if not is_prod_telemetry:
        warnings.append(
            DataQualityWarning(
                code="non_production_environment",
                severity=WarningSeverity.INFO,
                message=(
                    f"Generated in '{environment}' environment. Non-simulated records in "
                    "dev/test/staging/UAT must not be treated as real-world adoption."
                ),
            )
        )
    return warnings


class ReportingService:
    """Authorized, database-backed operational reporting and analytics engine."""

    def __init__(self, session: AsyncSession) -> None:
        self.session = session
        self.access = AccessScopeService(session)

    async def _validate_pg_timezone(self, tz: ResolvedTimezone) -> ResolvedTimezone:
        """Confirms a Python-valid IANA timezone is also recognized by PostgreSQL."""
        if not tz.is_valid or tz.resolved_name in _KNOWN_SAFE_PG_TIMEZONES:
            return tz
        exists = (
            await self.session.execute(
                text("SELECT 1 FROM pg_timezone_names WHERE name = :tz LIMIT 1"),
                {"tz": tz.resolved_name},
            )
        ).scalar_one_or_none()
        if exists is None:
            return ResolvedTimezone(
                configured=tz.configured,
                resolved_name="UTC",
                tzinfo=ZoneInfo("UTC"),
                is_valid=False,
                fallback_applied=True,
            )
        return tz

    async def _authorize_and_scope_facility(
        self,
        *,
        facility_id: uuid.UUID,
        actor: User,
        requested_service_ids: list[uuid.UUID] | None,
        start_date: date | None,
        end_date: date | None,
    ) -> tuple[Location, list[Service], ReportFacilityMeta, ResolvedDateWindow, ReportWindowMeta]:
        """Authorizes FACILITY_MANAGER/ADMIN BEFORE executing any report query."""
        # Enforce authorization first; raises 403/404 before any aggregate query runs.
        await self.access.require_facility_manager(actor, facility_id)

        location = (
            await self.session.execute(select(Location).where(Location.id == facility_id))
        ).scalar_one_or_none()
        if location is None:
            raise ResourceNotFoundError("Location", str(facility_id))

        all_services = list(
            (
                await self.session.execute(
                    select(Service)
                    .where(Service.location_id == facility_id)
                    .order_by(Service.name.asc(), Service.id.asc())
                )
            )
            .scalars()
            .all()
        )
        services_by_id = {s.id: s for s in all_services}

        if requested_service_ids:
            dedup_ids = list(dict.fromkeys(requested_service_ids))
            foreign = [sid for sid in dedup_ids if sid not in services_by_id]
            if foreign:
                raise OperationNotPermittedError(
                    "Forbidden: One or more requested service IDs do not belong to this facility."
                )
            selected_services = [services_by_id[sid] for sid in dedup_ids]
        else:
            selected_services = all_services

        now_utc = datetime.now(UTC)
        tz = await self._validate_pg_timezone(resolve_timezone(location.timezone))
        window = resolve_date_window(start_date, end_date, tz, now_utc)

        settings = get_settings()
        is_prod = settings.ENVIRONMENT == "production"

        svc_provs = [s.data_provenance for s in selected_services]
        prov_class = _classify_provenance(location.data_provenance, svc_provs)

        fac_meta = ReportFacilityMeta(
            id=location.id,
            slug=location.slug,
            name=location.name,
            city=location.city,
            state=location.state,
            data_provenance=location.data_provenance,
            partnership_status=location.partnership_status,
            publication_status=location.publication_status,
            verification_status=location.verification_status,
            provenance_classification=prov_class,
            simulated_records_included=prov_class
            in (
                ReportingProvenanceClass.FULLY_SIMULATED_FIXTURE,
                ReportingProvenanceClass.MIXED_PROVENANCE,
            ),
            mixed_provenance_included=prov_class == ReportingProvenanceClass.MIXED_PROVENANCE,
            selected_service_ids=[s.id for s in selected_services],
        )
        win_meta = ReportWindowMeta(
            start_date=window.start_date,
            end_date=window.end_date,
            inclusive_days=window.inclusive_days,
            utc_start=window.utc_start,
            utc_end_exclusive=window.utc_end_exclusive,
            configured_timezone=tz.configured,
            resolved_timezone=tz.resolved_name,
            timezone_valid=tz.is_valid,
            timezone_fallback_applied=tz.fallback_applied,
            generated_at=now_utc,
            low_sample_threshold=LOW_SAMPLE_THRESHOLD,
            environment=settings.ENVIRONMENT,
            is_production_telemetry=is_prod,
        )
        return location, selected_services, fac_meta, window, win_meta

    async def _query_intake_cohort(
        self,
        service_ids: list[uuid.UUID],
        start_date: date,
        end_date: date,
        utc_start: datetime,
        utc_end: datetime,
    ) -> IntakeCohortMetrics:
        if not service_ids:
            return IntakeCohortMetrics(
                total_issued=0,
                completed_count=0,
                cancelled_count=0,
                no_show_count=0,
                in_flight_count=0,
                terminal_outcome_count=0,
                completion_rate=_build_completion_rate(0, 0, 0, 0),
                legacy_without_issued_date_in_window=0,
            )

        stmt = text(
            """
            SELECT
                COUNT(*) AS total_issued,
                COUNT(*) FILTER (WHERE status = 'COMPLETED') AS completed_count,
                COUNT(*) FILTER (WHERE status = 'CANCELLED') AS cancelled_count,
                COUNT(*) FILTER (WHERE status = 'NO_SHOW') AS no_show_count,
                COUNT(*) FILTER (
                    WHERE status IN ('WAITING', 'CALLED', 'IN_SERVICE')
                ) AS in_flight_count
            FROM queue_sessions
            WHERE service_id = ANY(:service_ids)
              AND issued_date >= :start_date
              AND issued_date <= :end_date
            """
        )
        row = (
            await self.session.execute(
                stmt,
                {
                    "service_ids": service_ids,
                    "start_date": start_date,
                    "end_date": end_date,
                },
            )
        ).one()

        legacy_stmt = text(
            """
            SELECT COUNT(*)
            FROM queue_sessions
            WHERE service_id = ANY(:service_ids)
              AND issued_date IS NULL
              AND checked_in_at >= :utc_start
              AND checked_in_at < :utc_end
            """
        )
        legacy_count = int(
            (
                await self.session.execute(
                    legacy_stmt,
                    {
                        "service_ids": service_ids,
                        "utc_start": utc_start,
                        "utc_end": utc_end,
                    },
                )
            ).scalar_one()
        )
        completed = int(row.completed_count or 0)
        cancelled = int(row.cancelled_count or 0)
        no_show = int(row.no_show_count or 0)
        in_flight = int(row.in_flight_count or 0)
        return IntakeCohortMetrics(
            total_issued=int(row.total_issued or 0),
            completed_count=completed,
            cancelled_count=cancelled,
            no_show_count=no_show,
            in_flight_count=in_flight,
            terminal_outcome_count=completed + cancelled + no_show,
            completion_rate=_build_completion_rate(completed, cancelled, no_show, in_flight),
            legacy_without_issued_date_in_window=legacy_count,
        )

    async def _query_completion_activity(
        self,
        service_ids: list[uuid.UUID],
        utc_start: datetime,
        utc_end: datetime,
    ) -> tuple[CompletionActivityMetrics, int, int]:
        """Returns completion-cohort aggregates plus (invalid_called_ts, missing_first_call)."""
        if not service_ids:
            empty_wait = _build_metric_stats(
                "total_queue_wait",
                cohort_size=0,
                sample_count=0,
                avg_s=None,
                median_s=None,
                p95_s=None,
                min_s=None,
                max_s=None,
                excluded_missing=0,
                excluded_negative=0,
            )
            empty_fc = empty_wait.model_copy(update={"metric_name": "first_call_wait"})
            empty_dur = empty_wait.model_copy(update={"metric_name": "service_duration"})
            return (
                CompletionActivityMetrics(
                    completed_sessions=0,
                    total_queue_wait=empty_wait,
                    first_call_wait=empty_fc,
                    service_duration=empty_dur,
                ),
                0,
                0,
            )

        stmt = text(
            """
            WITH completed AS (
                SELECT
                    qs.id,
                    qs.checked_in_at,
                    qs.service_started_at,
                    qs.completed_at
                FROM queue_sessions qs
                WHERE qs.service_id = ANY(:service_ids)
                  AND qs.status = 'COMPLETED'
                  AND qs.completed_at >= :utc_start
                  AND qs.completed_at < :utc_end
            ),
            called_agg AS (
                SELECT
                    qe.queue_session_id,
                    MIN(qe.event_time) FILTER (
                        WHERE qe.event_time >= c.checked_in_at
                    ) AS first_called_at,
                    COUNT(*) FILTER (
                        WHERE qe.event_time < c.checked_in_at
                    ) AS invalid_called_count
                FROM queue_events qe
                JOIN completed c ON c.id = qe.queue_session_id
                WHERE qe.event_type = 'CALLED'
                  AND qe.service_id = ANY(:service_ids)
                GROUP BY qe.queue_session_id
            ),
            base AS (
                SELECT
                    c.id,
                    CASE
                        WHEN c.checked_in_at IS NOT NULL AND c.service_started_at IS NOT NULL
                        THEN EXTRACT(EPOCH FROM (c.service_started_at - c.checked_in_at))
                    END AS wait_s,
                    CASE
                        WHEN c.checked_in_at IS NOT NULL AND ca.first_called_at IS NOT NULL
                        THEN EXTRACT(EPOCH FROM (ca.first_called_at - c.checked_in_at))
                    END AS fc_s,
                    CASE
                        WHEN c.service_started_at IS NOT NULL AND c.completed_at IS NOT NULL
                        THEN EXTRACT(EPOCH FROM (c.completed_at - c.service_started_at))
                    END AS dur_s,
                    COALESCE(ca.invalid_called_count, 0) AS invalid_called_count,
                    (c.checked_in_at IS NULL OR c.service_started_at IS NULL) AS wait_missing,
                    (ca.first_called_at IS NULL) AS fc_missing,
                    (c.service_started_at IS NULL OR c.completed_at IS NULL) AS dur_missing
                FROM completed c
                LEFT JOIN called_agg ca ON ca.queue_session_id = c.id
            )
            SELECT
                COUNT(*) AS completed_sessions,
                COUNT(*) FILTER (WHERE wait_s >= 0) AS wait_n,
                AVG(wait_s) FILTER (WHERE wait_s >= 0) AS wait_avg,
                percentile_cont(0.5) WITHIN GROUP (ORDER BY wait_s)
                    FILTER (WHERE wait_s >= 0) AS wait_p50,
                percentile_cont(0.95) WITHIN GROUP (ORDER BY wait_s)
                    FILTER (WHERE wait_s >= 0) AS wait_p95,
                MIN(wait_s) FILTER (WHERE wait_s >= 0) AS wait_min,
                MAX(wait_s) FILTER (WHERE wait_s >= 0) AS wait_max,
                COUNT(*) FILTER (WHERE wait_missing) AS wait_excl_missing,
                COUNT(*) FILTER (WHERE NOT wait_missing AND wait_s < 0) AS wait_excl_neg,

                COUNT(*) FILTER (WHERE fc_s >= 0) AS fc_n,
                AVG(fc_s) FILTER (WHERE fc_s >= 0) AS fc_avg,
                percentile_cont(0.5) WITHIN GROUP (ORDER BY fc_s)
                    FILTER (WHERE fc_s >= 0) AS fc_p50,
                percentile_cont(0.95) WITHIN GROUP (ORDER BY fc_s)
                    FILTER (WHERE fc_s >= 0) AS fc_p95,
                MIN(fc_s) FILTER (WHERE fc_s >= 0) AS fc_min,
                MAX(fc_s) FILTER (WHERE fc_s >= 0) AS fc_max,
                COUNT(*) FILTER (WHERE fc_missing AND invalid_called_count = 0) AS fc_excl_missing,
                COUNT(*) FILTER (WHERE fc_missing AND invalid_called_count > 0) AS fc_excl_neg,
                COALESCE(SUM(invalid_called_count), 0) AS invalid_called_ts,
                COUNT(*) FILTER (WHERE fc_missing) AS missing_fc_events,

                COUNT(*) FILTER (WHERE dur_s >= 0) AS dur_n,
                AVG(dur_s) FILTER (WHERE dur_s >= 0) AS dur_avg,
                percentile_cont(0.5) WITHIN GROUP (ORDER BY dur_s)
                    FILTER (WHERE dur_s >= 0) AS dur_p50,
                percentile_cont(0.95) WITHIN GROUP (ORDER BY dur_s)
                    FILTER (WHERE dur_s >= 0) AS dur_p95,
                MIN(dur_s) FILTER (WHERE dur_s >= 0) AS dur_min,
                MAX(dur_s) FILTER (WHERE dur_s >= 0) AS dur_max,
                COUNT(*) FILTER (WHERE dur_missing) AS dur_excl_missing,
                COUNT(*) FILTER (WHERE NOT dur_missing AND dur_s < 0) AS dur_excl_neg
            FROM base
            """
        )
        r = (
            await self.session.execute(
                stmt,
                {
                    "service_ids": service_ids,
                    "utc_start": utc_start,
                    "utc_end": utc_end,
                },
            )
        ).one()
        cohort = int(r.completed_sessions or 0)
        wait_stats = _build_metric_stats(
            "total_queue_wait",
            cohort_size=cohort,
            sample_count=int(r.wait_n or 0),
            avg_s=r.wait_avg,
            median_s=r.wait_p50,
            p95_s=r.wait_p95,
            min_s=r.wait_min,
            max_s=r.wait_max,
            excluded_missing=int(r.wait_excl_missing or 0),
            excluded_negative=int(r.wait_excl_neg or 0),
        )
        fc_stats = _build_metric_stats(
            "first_call_wait",
            cohort_size=cohort,
            sample_count=int(r.fc_n or 0),
            avg_s=r.fc_avg,
            median_s=r.fc_p50,
            p95_s=r.fc_p95,
            min_s=r.fc_min,
            max_s=r.fc_max,
            excluded_missing=int(r.fc_excl_missing or 0),
            excluded_negative=int(r.fc_excl_neg or 0),
        )
        dur_stats = _build_metric_stats(
            "service_duration",
            cohort_size=cohort,
            sample_count=int(r.dur_n or 0),
            avg_s=r.dur_avg,
            median_s=r.dur_p50,
            p95_s=r.dur_p95,
            min_s=r.dur_min,
            max_s=r.dur_max,
            excluded_missing=int(r.dur_excl_missing or 0),
            excluded_negative=int(r.dur_excl_neg or 0),
        )
        return (
            CompletionActivityMetrics(
                completed_sessions=cohort,
                total_queue_wait=wait_stats,
                first_call_wait=fc_stats,
                service_duration=dur_stats,
            ),
            int(r.invalid_called_ts or 0),
            int(r.missing_fc_events or 0),
        )

    async def _query_staffed_active_counters_by_service(
        self,
        service_ids: list[uuid.UUID],
    ) -> dict[uuid.UUID, int]:
        """Counts active counters staffed by an unreleased assignment + active authorized member.

        Matches Phase 2E operational capacity semantics and strictly verifies:
        - Counter.status == 'active'
        - CounterAssignment.released_at IS NULL
        - FacilityMembership.is_active IS TRUE AND revoked_at IS NULL
        - FacilityMembership.location_id == Service.location_id (no cross-facility leakage)
        - FacilityMembership.user_id == CounterAssignment.user_id
        - Role authorization: FACILITY_MANAGER OR assigned_service_id == Counter.service_id
        - User.is_active IS TRUE
        """
        if not service_ids:
            return {}
        rows = (
            await self.session.execute(
                text(
                    """
                    SELECT
                        c.service_id,
                        COUNT(DISTINCT c.id) AS staffed_active
                    FROM counters c
                    JOIN services s ON s.id = c.service_id
                    JOIN counter_assignments ca
                      ON ca.counter_id = c.id
                     AND ca.released_at IS NULL
                    JOIN facility_memberships fm
                      ON fm.id = ca.facility_membership_id
                     AND fm.user_id = ca.user_id
                     AND fm.location_id = s.location_id
                     AND fm.is_active IS TRUE
                     AND fm.revoked_at IS NULL
                     AND (
                         fm.facility_role = 'FACILITY_MANAGER'
                         OR fm.assigned_service_id = c.service_id
                     )
                    JOIN users u
                      ON u.id = fm.user_id
                     AND u.is_active IS TRUE
                    WHERE c.service_id = ANY(:service_ids)
                      AND c.status = 'active'
                    GROUP BY c.service_id
                    """
                ),
                {"service_ids": service_ids},
            )
        ).all()
        return {r.service_id: int(r.staffed_active or 0) for r in rows}

    async def _query_snapshot(
        self,
        service_ids: list[uuid.UUID],
        generated_at: datetime,
    ) -> CurrentOperationalSnapshot:
        if not service_ids:
            return CurrentOperationalSnapshot(
                generated_at=generated_at,
                waiting_now=0,
                called_now=0,
                in_service_now=0,
                active_counters_now=0,
                staffed_active_counters_now=0,
                unstaffed_active_counters_now=0,
                paused_counters_now=0,
                maintenance_counters_now=0,
                inactive_counters_now=0,
                total_counters=0,
            )

        qs_stmt = (
            select(QueueSession.status, func.count(QueueSession.id))
            .where(
                QueueSession.service_id.in_(service_ids),
                QueueSession.status.in_(
                    (
                        QueueSessionStatus.WAITING,
                        QueueSessionStatus.CALLED,
                        QueueSessionStatus.IN_SERVICE,
                    )
                ),
            )
            .group_by(QueueSession.status)
        )
        qs_counts = {row[0]: int(row[1]) for row in (await self.session.execute(qs_stmt)).all()}

        cnt_stmt = (
            select(Counter.status, func.count(Counter.id))
            .where(Counter.service_id.in_(service_ids))
            .group_by(Counter.status)
        )
        cnt_counts = {row[0]: int(row[1]) for row in (await self.session.execute(cnt_stmt)).all()}
        staffed_map = await self._query_staffed_active_counters_by_service(service_ids)
        active_now = cnt_counts.get(CounterStatus.ACTIVE, 0)
        staffed_now = sum(staffed_map.values())

        return CurrentOperationalSnapshot(
            generated_at=generated_at,
            waiting_now=qs_counts.get(QueueSessionStatus.WAITING, 0),
            called_now=qs_counts.get(QueueSessionStatus.CALLED, 0),
            in_service_now=qs_counts.get(QueueSessionStatus.IN_SERVICE, 0),
            active_counters_now=active_now,
            staffed_active_counters_now=staffed_now,
            unstaffed_active_counters_now=max(0, active_now - staffed_now),
            paused_counters_now=cnt_counts.get(CounterStatus.PAUSED, 0),
            maintenance_counters_now=cnt_counts.get(CounterStatus.MAINTENANCE, 0),
            inactive_counters_now=cnt_counts.get(CounterStatus.INACTIVE, 0),
            total_counters=sum(cnt_counts.values()),
        )

    async def _analyze_event_and_counter_attribution(
        self,
        service_ids: list[uuid.UUID],
        utc_start: datetime,
        utc_end: datetime,
    ) -> dict[str, Any]:
        """Set-based PostgreSQL counter attribution with O(counters) Python memory.

        Preserves identical semantics to event-level inspection:
        - Deduplicates multiple SERVICE_STARTED events per queue_session_id.
        - Deduplicates logically duplicate SESSION_HANDED_OFF events by idempotency_key
          and (queue_session_id, source_counter_id, destination_counter_id, event_time).
        - Validates UUID strings inside JSONB metadata before casting.
        - Attributes completions to SERVICE_COMPLETED event counter when unambiguous;
          infers from ServiceSession.counter_id ONLY when zero handoffs, zero conflicting
          terminal events, and a single unambiguous counter exist; otherwise counts as
          unknown_completing_counter_count.
        """
        result: dict[str, Any] = {
            "started_by_counter": defaultdict(int),
            "completed_event_by_counter": defaultdict(int),
            "completed_inferred_by_counter": defaultdict(int),
            "handoffs_in_by_counter": defaultdict(int),
            "handoffs_out_by_counter": defaultdict(int),
            "unknown_starting_counter_count": 0,
            "unknown_completing_counter_count": 0,
            "duplicate_terminal_events": 0,
            "conflicting_terminal_events": 0,
            "duplicate_start_events": 0,
            "duplicate_handoff_events": 0,
        }
        if not service_ids:
            return result

        # 1. SERVICE_STARTED attribution + duplicate start count (O(counters) rows).
        start_rows = (
            await self.session.execute(
                text(
                    """
                    WITH per_session AS (
                        SELECT
                            queue_session_id,
                            COUNT(*) AS ev_cnt,
                            COUNT(DISTINCT counter_id) FILTER (
                                WHERE counter_id IS NOT NULL
                            ) AS distinct_cids,
                            MIN(counter_id::text) FILTER (
                                WHERE counter_id IS NOT NULL
                            ) AS only_cid
                        FROM queue_events
                        WHERE service_id = ANY(:service_ids)
                          AND event_type = :event_type
                          AND event_time >= :utc_start
                          AND event_time < :utc_end
                        GROUP BY queue_session_id
                    )
                    SELECT
                        CASE WHEN distinct_cids = 1 THEN only_cid ELSE NULL END AS resolved_cid,
                        COUNT(*) AS session_cnt,
                        COALESCE(SUM(GREATEST(ev_cnt - 1, 0)), 0) AS dup_cnt
                    FROM per_session
                    GROUP BY 1
                    """
                ),
                {
                    "service_ids": service_ids,
                    "event_type": QueueEventType.SERVICE_STARTED.value,
                    "utc_start": utc_start,
                    "utc_end": utc_end,
                },
            )
        ).all()
        for resolved_cid, session_cnt, dup_cnt in start_rows:
            result["duplicate_start_events"] += int(dup_cnt or 0)
            if resolved_cid is None:
                result["unknown_starting_counter_count"] += int(session_cnt or 0)
            else:
                parsed = _parse_uuid_safe(resolved_cid)
                if parsed is not None:
                    result["started_by_counter"][parsed] += int(session_cnt or 0)

        # 2. SESSION_HANDED_OFF in/out + logical duplicate count (O(counters) rows).
        uuid_re = "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
        hf_rows = (
            await self.session.execute(
                text(
                    """
                    WITH hf AS (
                        SELECT
                            id,
                            queue_session_id,
                            idempotency_key,
                            CASE
                                WHEN (metadata->>'source_counter_id') ~ :uuid_re
                                THEN metadata->>'source_counter_id'
                                ELSE NULL
                            END AS src_cid,
                            CASE
                                WHEN (metadata->>'destination_counter_id') ~ :uuid_re
                                THEN metadata->>'destination_counter_id'
                                ELSE counter_id::text
                            END AS dst_cid,
                            event_time
                        FROM queue_events
                        WHERE service_id = ANY(:service_ids)
                          AND event_type = :event_type
                          AND event_time >= :utc_start
                          AND event_time < :utc_end
                    ),
                    dedup_idem AS (
                        SELECT
                            *,
                            CASE
                                WHEN idempotency_key IS NOT NULL
                                THEN ROW_NUMBER() OVER (
                                    PARTITION BY queue_session_id, idempotency_key
                                    ORDER BY event_time ASC, id ASC
                                )
                                ELSE 1
                            END AS rn_idem
                        FROM hf
                    ),
                    dedup_logical AS (
                        SELECT
                            *,
                            ROW_NUMBER() OVER (
                                PARTITION BY
                                    queue_session_id,
                                    COALESCE(src_cid, ''),
                                    COALESCE(dst_cid, ''),
                                    event_time
                                ORDER BY event_time ASC, id ASC
                            ) AS rn_log
                        FROM dedup_idem
                        WHERE rn_idem = 1
                    ),
                    kept AS (
                        SELECT src_cid, dst_cid
                        FROM dedup_logical
                        WHERE rn_log = 1
                    )
                    SELECT 'out' AS dir, src_cid AS cid, COUNT(*) AS cnt
                    FROM kept
                    WHERE src_cid IS NOT NULL
                    GROUP BY src_cid
                    UNION ALL
                    SELECT 'in' AS dir, dst_cid AS cid, COUNT(*) AS cnt
                    FROM kept
                    WHERE dst_cid IS NOT NULL
                    GROUP BY dst_cid
                    UNION ALL
                    SELECT
                        'dup' AS dir,
                        NULL AS cid,
                        (SELECT COUNT(*) FROM hf) - (SELECT COUNT(*) FROM kept) AS cnt
                    """
                ),
                {
                    "service_ids": service_ids,
                    "event_type": QueueEventType.SESSION_HANDED_OFF.value,
                    "utc_start": utc_start,
                    "utc_end": utc_end,
                    "uuid_re": uuid_re,
                },
            )
        ).all()
        for direction, cid_str, cnt in hf_rows:
            cnt_i = int(cnt or 0)
            if direction == "dup":
                result["duplicate_handoff_events"] = cnt_i
            elif cid_str is not None:
                parsed = _parse_uuid_safe(cid_str)
                if parsed is not None:
                    if direction == "out":
                        result["handoffs_out_by_counter"][parsed] += cnt_i
                    elif direction == "in":
                        result["handoffs_in_by_counter"][parsed] += cnt_i

        # 3. Completed-session counter attribution + terminal anomalies (single CTE scan).
        comp_rows = (
            await self.session.execute(
                text(
                    """
                    WITH completed AS (
                        SELECT id
                        FROM queue_sessions
                        WHERE service_id = ANY(:service_ids)
                          AND status = 'COMPLETED'
                          AND completed_at >= :utc_start
                          AND completed_at < :utc_end
                    ),
                    ev_agg AS (
                        SELECT
                            c.id AS qsid,
                            COUNT(qe.id) FILTER (
                                WHERE qe.event_type = 'SERVICE_COMPLETED'
                            ) AS comp_ev_cnt,
                            COUNT(DISTINCT qe.counter_id) FILTER (
                                WHERE qe.event_type = 'SERVICE_COMPLETED'
                                  AND qe.counter_id IS NOT NULL
                            ) AS comp_distinct_cids,
                            MIN(qe.counter_id::text) FILTER (
                                WHERE qe.event_type = 'SERVICE_COMPLETED'
                                  AND qe.counter_id IS NOT NULL
                            ) AS comp_min_cid,
                            BOOL_OR(
                                qe.event_type IN ('CANCELLED', 'NO_SHOW')
                            ) AS has_other_terminal,
                            BOOL_OR(
                                qe.event_type = 'SESSION_HANDED_OFF'
                            ) AS had_handoff,
                            COUNT(DISTINCT qe.counter_id) FILTER (
                                WHERE qe.event_type = 'SERVICE_STARTED'
                                  AND qe.counter_id IS NOT NULL
                            ) AS start_distinct_cids,
                            MIN(qe.counter_id::text) FILTER (
                                WHERE qe.event_type = 'SERVICE_STARTED'
                                  AND qe.counter_id IS NOT NULL
                            ) AS start_min_cid
                        FROM completed c
                        LEFT JOIN queue_events qe
                          ON qe.queue_session_id = c.id
                         AND qe.event_type IN (
                             'SERVICE_COMPLETED', 'CANCELLED', 'NO_SHOW',
                             'SESSION_HANDED_OFF', 'SERVICE_STARTED'
                         )
                        GROUP BY c.id
                    ),
                    needs_inf AS (
                        SELECT qsid
                        FROM ev_agg
                        WHERE comp_distinct_cids = 0
                          AND NOT COALESCE(has_other_terminal, false)
                          AND NOT COALESCE(had_handoff, false)
                    ),
                    ss_agg AS (
                        SELECT
                            ss.queue_session_id AS qsid,
                            COUNT(DISTINCT ss.counter_id) FILTER (
                                WHERE ss.counter_id IS NOT NULL
                            ) AS ss_distinct_cids,
                            BOOL_OR(ss.counter_id IS NULL) AS ss_has_null,
                            MIN(ss.counter_id::text) FILTER (
                                WHERE ss.counter_id IS NOT NULL
                            ) AS ss_min_cid
                        FROM service_sessions ss
                        JOIN needs_inf ni ON ni.qsid = ss.queue_session_id
                        GROUP BY ss.queue_session_id
                    ),
                    classified AS (
                        SELECT
                            GREATEST(ev.comp_ev_cnt - 1, 0) AS dup_term,
                            (
                                COALESCE(ev.has_other_terminal, false)
                                OR ev.comp_distinct_cids > 1
                            ) AS is_conflict,
                            CASE
                                WHEN COALESCE(ev.has_other_terminal, false)
                                  OR ev.comp_distinct_cids > 1
                                THEN 'unknown'
                                WHEN ev.comp_distinct_cids = 1
                                THEN 'event'
                                WHEN NOT COALESCE(ev.had_handoff, false)
                                 AND COALESCE(sa.ss_distinct_cids, 0) = 1
                                 AND NOT COALESCE(sa.ss_has_null, false)
                                 AND (
                                     ev.start_distinct_cids = 0
                                     OR (
                                         ev.start_distinct_cids = 1
                                         AND ev.start_min_cid = sa.ss_min_cid
                                     )
                                 )
                                THEN 'inferred'
                                ELSE 'unknown'
                            END AS basis,
                            CASE
                                WHEN NOT (
                                    COALESCE(ev.has_other_terminal, false)
                                    OR ev.comp_distinct_cids > 1
                                )
                                 AND ev.comp_distinct_cids = 1
                                THEN ev.comp_min_cid
                                WHEN NOT (
                                    COALESCE(ev.has_other_terminal, false)
                                    OR ev.comp_distinct_cids > 1
                                )
                                 AND ev.comp_distinct_cids = 0
                                 AND NOT COALESCE(ev.had_handoff, false)
                                 AND COALESCE(sa.ss_distinct_cids, 0) = 1
                                 AND NOT COALESCE(sa.ss_has_null, false)
                                 AND (
                                     ev.start_distinct_cids = 0
                                     OR (
                                         ev.start_distinct_cids = 1
                                         AND ev.start_min_cid = sa.ss_min_cid
                                     )
                                 )
                                THEN sa.ss_min_cid
                                ELSE NULL
                            END AS resolved_cid
                        FROM ev_agg ev
                        LEFT JOIN ss_agg sa ON sa.qsid = ev.qsid
                    )
                    SELECT basis, resolved_cid, COUNT(*) AS cnt
                    FROM classified
                    GROUP BY basis, resolved_cid
                    UNION ALL
                    SELECT 'dup_terminal' AS basis, NULL AS resolved_cid,
                           COALESCE(SUM(dup_term), 0) AS cnt
                    FROM classified
                    UNION ALL
                    SELECT 'conflict_terminal' AS basis, NULL AS resolved_cid,
                           COUNT(*) FILTER (WHERE is_conflict) AS cnt
                    FROM classified
                    """
                ),
                {
                    "service_ids": service_ids,
                    "utc_start": utc_start,
                    "utc_end": utc_end,
                },
            )
        ).all()
        for basis, cid_str, cnt in comp_rows:
            cnt_i = int(cnt or 0)
            if basis == "dup_terminal":
                result["duplicate_terminal_events"] = cnt_i
            elif basis == "conflict_terminal":
                result["conflicting_terminal_events"] = cnt_i
            elif basis == "unknown":
                result["unknown_completing_counter_count"] += cnt_i
            elif cid_str is not None:
                parsed = _parse_uuid_safe(cid_str)
                if parsed is not None:
                    if basis == "event":
                        result["completed_event_by_counter"][parsed] += cnt_i
                    elif basis == "inferred":
                        result["completed_inferred_by_counter"][parsed] += cnt_i

        return result

    async def _query_summary_event_anomalies(
        self,
        service_ids: list[uuid.UUID],
        utc_start: datetime,
        utc_end: datetime,
    ) -> dict[str, int]:
        """Computes event-anomaly and unknown-counter totals in SQL with O(1) memory."""
        if not service_ids:
            return {
                "duplicate_terminal_events": 0,
                "conflicting_terminal_events": 0,
                "duplicate_start_events": 0,
                "duplicate_handoff_events": 0,
                "unknown_completing_counter_count": 0,
            }

        start_dup = int(
            (
                await self.session.execute(
                    text(
                        """
                        SELECT COALESCE(SUM(cnt - 1), 0)
                        FROM (
                            SELECT queue_session_id, COUNT(*) AS cnt
                            FROM queue_events
                            WHERE service_id = ANY(:service_ids)
                              AND event_type = 'SERVICE_STARTED'
                              AND event_time >= :utc_start
                              AND event_time < :utc_end
                            GROUP BY queue_session_id
                            HAVING COUNT(*) > 1
                        ) d
                        """
                    ),
                    {
                        "service_ids": service_ids,
                        "utc_start": utc_start,
                        "utc_end": utc_end,
                    },
                )
            ).scalar_one()
        )

        handoff_dup = int(
            (
                await self.session.execute(
                    text(
                        """
                        WITH hf AS (
                            SELECT
                                queue_session_id,
                                idempotency_key,
                                COALESCE(
                                    metadata->>'source_counter_id', ''
                                ) AS src_cid,
                                COALESCE(
                                    metadata->>'destination_counter_id',
                                    COALESCE(counter_id::text, '')
                                ) AS dst_cid,
                                event_time
                            FROM queue_events
                            WHERE service_id = ANY(:service_ids)
                              AND event_type = 'SESSION_HANDED_OFF'
                              AND event_time >= :utc_start
                              AND event_time < :utc_end
                        ),
                        dedup_idem AS (
                            SELECT
                                *,
                                CASE
                                    WHEN idempotency_key IS NOT NULL
                                    THEN ROW_NUMBER() OVER (
                                        PARTITION BY queue_session_id, idempotency_key
                                        ORDER BY event_time ASC
                                    )
                                    ELSE 1
                                END AS rn_idem
                            FROM hf
                        ),
                        dedup_logical AS (
                            SELECT
                                *,
                                ROW_NUMBER() OVER (
                                    PARTITION BY queue_session_id, src_cid, dst_cid, event_time
                                    ORDER BY event_time ASC
                                ) AS rn_log
                            FROM dedup_idem
                            WHERE rn_idem = 1
                        )
                        SELECT
                            (SELECT COUNT(*) FROM hf)
                            - (SELECT COUNT(*) FROM dedup_logical WHERE rn_log = 1)
                        """
                    ),
                    {
                        "service_ids": service_ids,
                        "utc_start": utc_start,
                        "utc_end": utc_end,
                    },
                )
            ).scalar_one()
        )

        comp_row = (
            await self.session.execute(
                text(
                    """
                    WITH completed AS (
                        SELECT id
                        FROM queue_sessions
                        WHERE service_id = ANY(:service_ids)
                          AND status = 'COMPLETED'
                          AND completed_at >= :utc_start
                          AND completed_at < :utc_end
                    ),
                    ev_agg AS (
                        SELECT
                            c.id AS qsid,
                            COUNT(qe.id) FILTER (
                                WHERE qe.event_type = 'SERVICE_COMPLETED'
                            ) AS comp_ev_cnt,
                            COUNT(DISTINCT qe.counter_id) FILTER (
                                WHERE qe.event_type = 'SERVICE_COMPLETED'
                                  AND qe.counter_id IS NOT NULL
                            ) AS comp_distinct_cids,
                            BOOL_OR(
                                qe.event_type IN ('CANCELLED', 'NO_SHOW')
                            ) AS has_other_terminal,
                            BOOL_OR(
                                qe.event_type = 'SESSION_HANDED_OFF'
                            ) AS had_handoff,
                            COUNT(DISTINCT qe.counter_id) FILTER (
                                WHERE qe.event_type = 'SERVICE_STARTED'
                                  AND qe.counter_id IS NOT NULL
                            ) AS start_distinct_cids,
                            MIN(qe.counter_id::text) FILTER (
                                WHERE qe.event_type = 'SERVICE_STARTED'
                                  AND qe.counter_id IS NOT NULL
                            ) AS start_min_cid
                        FROM completed c
                        LEFT JOIN queue_events qe
                          ON qe.queue_session_id = c.id
                         AND qe.event_type IN (
                             'SERVICE_COMPLETED', 'CANCELLED', 'NO_SHOW',
                             'SESSION_HANDED_OFF', 'SERVICE_STARTED'
                         )
                        GROUP BY c.id
                    ),
                    needs_inf AS (
                        SELECT qsid, start_distinct_cids, start_min_cid
                        FROM ev_agg
                        WHERE comp_distinct_cids = 0
                          AND NOT COALESCE(has_other_terminal, false)
                          AND NOT COALESCE(had_handoff, false)
                    ),
                    ss_agg AS (
                        SELECT
                            ss.queue_session_id AS qsid,
                            COUNT(DISTINCT ss.counter_id) FILTER (
                                WHERE ss.counter_id IS NOT NULL
                            ) AS ss_distinct_cids,
                            BOOL_OR(ss.counter_id IS NULL) AS ss_has_null,
                            MIN(ss.counter_id::text) FILTER (
                                WHERE ss.counter_id IS NOT NULL
                            ) AS ss_min_cid
                        FROM service_sessions ss
                        JOIN needs_inf ni ON ni.qsid = ss.queue_session_id
                        GROUP BY ss.queue_session_id
                    )
                    SELECT
                        COALESCE(SUM(GREATEST(comp_ev_cnt - 1, 0)), 0) AS dup_terminal,
                        COUNT(*) FILTER (
                            WHERE COALESCE(has_other_terminal, false)
                               OR comp_distinct_cids > 1
                        ) AS conflict_terminal,
                        COUNT(*) FILTER (
                            WHERE COALESCE(has_other_terminal, false)
                               OR comp_distinct_cids > 1
                               OR (
                                   comp_distinct_cids = 0
                                   AND (
                                       COALESCE(had_handoff, false)
                                       OR COALESCE(sa.ss_distinct_cids, 0) != 1
                                       OR COALESCE(sa.ss_has_null, false)
                                       OR (
                                           ev.start_distinct_cids > 0
                                           AND (
                                               ev.start_distinct_cids != 1
                                               OR ev.start_min_cid != sa.ss_min_cid
                                           )
                                       )
                                   )
                               )
                        ) AS unknown_completion_counter
                    FROM ev_agg ev
                    LEFT JOIN ss_agg sa ON sa.qsid = ev.qsid
                    """
                ),
                {
                    "service_ids": service_ids,
                    "utc_start": utc_start,
                    "utc_end": utc_end,
                },
            )
        ).one()

        return {
            "duplicate_terminal_events": int(comp_row.dup_terminal or 0),
            "conflicting_terminal_events": int(comp_row.conflict_terminal or 0),
            "duplicate_start_events": start_dup,
            "duplicate_handoff_events": int(handoff_dup or 0),
            "unknown_completing_counter_count": int(comp_row.unknown_completion_counter or 0),
        }

    async def get_facility_summary(
        self,
        *,
        facility_id: uuid.UUID,
        actor: User,
        service_ids: list[uuid.UUID] | None = None,
        start_date: date | None = None,
        end_date: date | None = None,
    ) -> FacilityReportSummaryResponse:
        """Returns facility-scoped operational summary separating intake, completion, live."""
        _loc, services, fac_meta, window, win_meta = await self._authorize_and_scope_facility(
            facility_id=facility_id,
            actor=actor,
            requested_service_ids=service_ids,
            start_date=start_date,
            end_date=end_date,
        )
        svc_ids = [s.id for s in services]
        intake = await self._query_intake_cohort(
            svc_ids, window.start_date, window.end_date, window.utc_start, window.utc_end_exclusive
        )
        completion, invalid_called_ts, missing_fc = await self._query_completion_activity(
            svc_ids, window.utc_start, window.utc_end_exclusive
        )
        snapshot = await self._query_snapshot(svc_ids, win_meta.generated_at)
        ev_info = await self._query_summary_event_anomalies(
            svc_ids, window.utc_start, window.utc_end_exclusive
        )

        missing_ts = (
            completion.total_queue_wait.excluded_missing_count
            + completion.service_duration.excluded_missing_count
        )
        neg_dur = (
            completion.total_queue_wait.excluded_negative_count
            + completion.first_call_wait.excluded_negative_count
            + completion.service_duration.excluded_negative_count
        )
        dq = ReportDataQuality(
            legacy_sessions_without_issued_date=intake.legacy_without_issued_date_in_window,
            missing_timestamp_anomalies=missing_ts,
            negative_duration_anomalies=neg_dur,
            invalid_called_event_timestamps=invalid_called_ts,
            missing_first_call_events=missing_fc,
            duplicate_terminal_events_detected=ev_info["duplicate_terminal_events"],
            conflicting_terminal_events_detected=ev_info["conflicting_terminal_events"],
            duplicate_start_events_detected=ev_info["duplicate_start_events"],
            duplicate_handoff_events_detected=ev_info["duplicate_handoff_events"],
            unknown_completion_counter_count=ev_info["unknown_completing_counter_count"],
            warnings=_build_data_quality_warnings(
                tz=window.tz,
                legacy_no_issued=intake.legacy_without_issued_date_in_window,
                missing_ts=missing_ts,
                negative_dur=neg_dur,
                invalid_called_ts=invalid_called_ts,
                missing_first_call=missing_fc,
                dup_terminal=ev_info["duplicate_terminal_events"],
                conflict_terminal=ev_info["conflicting_terminal_events"],
                dup_starts=ev_info["duplicate_start_events"],
                dup_handoffs=ev_info["duplicate_handoff_events"],
                unknown_completion_counter=ev_info["unknown_completing_counter_count"],
                provenance_class=fac_meta.provenance_classification,
                environment=win_meta.environment,
                is_prod_telemetry=win_meta.is_production_telemetry,
            ),
        )
        return FacilityReportSummaryResponse(
            facility=fac_meta,
            window=win_meta,
            intake_cohort=intake,
            completion_activity=completion,
            current_snapshot=snapshot,
            data_quality=dq,
            metric_limitations=list(METRIC_LIMITATIONS),
        )

    async def get_facility_daily(
        self,
        *,
        facility_id: uuid.UUID,
        actor: User,
        service_ids: list[uuid.UUID] | None = None,
        start_date: date | None = None,
        end_date: date | None = None,
    ) -> FacilityDailyReportResponse:
        """Returns bounded daily time series (zero-filled across facility-local calendar days)."""
        _loc, services, fac_meta, window, win_meta = await self._authorize_and_scope_facility(
            facility_id=facility_id,
            actor=actor,
            requested_service_ids=service_ids,
            start_date=start_date,
            end_date=end_date,
        )
        svc_ids = [s.id for s in services]
        tz_name = window.tz.resolved_name

        intake_by_day: dict[date, Any] = {}
        legacy_by_day: dict[date, int] = {}
        comp_by_day: dict[date, Any] = {}

        if svc_ids:
            intake_rows = (
                await self.session.execute(
                    text(
                        """
                        SELECT
                            issued_date AS local_date,
                            COUNT(*) AS issued_count,
                            COUNT(*) FILTER (WHERE status = 'COMPLETED') AS completed_count,
                            COUNT(*) FILTER (WHERE status = 'CANCELLED') AS cancelled_count,
                            COUNT(*) FILTER (WHERE status = 'NO_SHOW') AS no_show_count,
                            COUNT(*) FILTER (
                                WHERE status IN ('WAITING', 'CALLED', 'IN_SERVICE')
                            ) AS in_flight_count
                        FROM queue_sessions
                        WHERE service_id = ANY(:service_ids)
                          AND issued_date >= :start_date
                          AND issued_date <= :end_date
                        GROUP BY issued_date
                        """
                    ),
                    {
                        "service_ids": svc_ids,
                        "start_date": window.start_date,
                        "end_date": window.end_date,
                    },
                )
            ).all()
            intake_by_day = {r.local_date: r for r in intake_rows}

            legacy_rows = (
                await self.session.execute(
                    text(
                        """
                        SELECT
                            CAST(checked_in_at AT TIME ZONE :tz AS date) AS local_date,
                            COUNT(*) AS cnt
                        FROM queue_sessions
                        WHERE service_id = ANY(:service_ids)
                          AND issued_date IS NULL
                          AND checked_in_at >= :utc_start
                          AND checked_in_at < :utc_end
                        GROUP BY 1
                        """
                    ),
                    {
                        "service_ids": svc_ids,
                        "tz": tz_name,
                        "utc_start": window.utc_start,
                        "utc_end": window.utc_end_exclusive,
                    },
                )
            ).all()
            legacy_by_day = {r.local_date: int(r.cnt) for r in legacy_rows}

            comp_rows = (
                await self.session.execute(
                    text(
                        """
                        WITH completed AS (
                            SELECT
                                qs.id,
                                CAST(qs.completed_at AT TIME ZONE :tz AS date) AS local_date,
                                qs.checked_in_at,
                                qs.service_started_at,
                                qs.completed_at
                            FROM queue_sessions qs
                            WHERE qs.service_id = ANY(:service_ids)
                              AND qs.status = 'COMPLETED'
                              AND qs.completed_at >= :utc_start
                              AND qs.completed_at < :utc_end
                        ),
                        called_agg AS (
                            SELECT
                                qe.queue_session_id,
                                MIN(qe.event_time) FILTER (
                                    WHERE qe.event_time >= c.checked_in_at
                                ) AS first_called_at,
                                COUNT(*) FILTER (
                                    WHERE qe.event_time < c.checked_in_at
                                ) AS invalid_called_count
                            FROM queue_events qe
                            JOIN completed c ON c.id = qe.queue_session_id
                            WHERE qe.event_type = 'CALLED'
                            GROUP BY qe.queue_session_id
                        ),
                        base AS (
                            SELECT
                                c.local_date,
                                CASE
                                    WHEN c.checked_in_at IS NOT NULL
                                     AND c.service_started_at IS NOT NULL
                                    THEN EXTRACT(
                                        EPOCH FROM (c.service_started_at - c.checked_in_at)
                                    )
                                END AS wait_s,
                                CASE
                                    WHEN c.checked_in_at IS NOT NULL
                                     AND ca.first_called_at IS NOT NULL
                                    THEN EXTRACT(EPOCH FROM (ca.first_called_at - c.checked_in_at))
                                END AS fc_s,
                                CASE
                                    WHEN c.service_started_at IS NOT NULL
                                     AND c.completed_at IS NOT NULL
                                    THEN EXTRACT(EPOCH FROM (c.completed_at - c.service_started_at))
                                END AS dur_s,
                                COALESCE(ca.invalid_called_count, 0) AS invalid_called_count,
                                (c.checked_in_at IS NULL OR c.service_started_at IS NULL)
                                    AS wait_missing,
                                (ca.first_called_at IS NULL) AS fc_missing,
                                (c.service_started_at IS NULL OR c.completed_at IS NULL)
                                    AS dur_missing
                            FROM completed c
                            LEFT JOIN called_agg ca ON ca.queue_session_id = c.id
                        )
                        SELECT
                            local_date,
                            COUNT(*) AS completed_sessions,
                            COUNT(*) FILTER (WHERE wait_s >= 0) AS wait_n,
                            AVG(wait_s) FILTER (WHERE wait_s >= 0) AS wait_avg,
                            percentile_cont(0.5) WITHIN GROUP (ORDER BY wait_s)
                                FILTER (WHERE wait_s >= 0) AS wait_p50,
                            percentile_cont(0.95) WITHIN GROUP (ORDER BY wait_s)
                                FILTER (WHERE wait_s >= 0) AS wait_p95,
                            MIN(wait_s) FILTER (WHERE wait_s >= 0) AS wait_min,
                            MAX(wait_s) FILTER (WHERE wait_s >= 0) AS wait_max,
                            COUNT(*) FILTER (WHERE wait_missing) AS wait_excl_missing,
                            COUNT(*) FILTER (WHERE NOT wait_missing AND wait_s < 0)
                                AS wait_excl_neg,

                            COUNT(*) FILTER (WHERE fc_s >= 0) AS fc_n,
                            AVG(fc_s) FILTER (WHERE fc_s >= 0) AS fc_avg,
                            percentile_cont(0.5) WITHIN GROUP (ORDER BY fc_s)
                                FILTER (WHERE fc_s >= 0) AS fc_p50,
                            percentile_cont(0.95) WITHIN GROUP (ORDER BY fc_s)
                                FILTER (WHERE fc_s >= 0) AS fc_p95,
                            MIN(fc_s) FILTER (WHERE fc_s >= 0) AS fc_min,
                            MAX(fc_s) FILTER (WHERE fc_s >= 0) AS fc_max,
                            COUNT(*) FILTER (WHERE fc_missing AND invalid_called_count = 0)
                                AS fc_excl_missing,
                            COUNT(*) FILTER (WHERE fc_missing AND invalid_called_count > 0)
                                AS fc_excl_neg,
                            COALESCE(SUM(invalid_called_count), 0) AS invalid_called_ts,
                            COUNT(*) FILTER (WHERE fc_missing) AS missing_fc_events,

                            COUNT(*) FILTER (WHERE dur_s >= 0) AS dur_n,
                            AVG(dur_s) FILTER (WHERE dur_s >= 0) AS dur_avg,
                            percentile_cont(0.5) WITHIN GROUP (ORDER BY dur_s)
                                FILTER (WHERE dur_s >= 0) AS dur_p50,
                            percentile_cont(0.95) WITHIN GROUP (ORDER BY dur_s)
                                FILTER (WHERE dur_s >= 0) AS dur_p95,
                            MIN(dur_s) FILTER (WHERE dur_s >= 0) AS dur_min,
                            MAX(dur_s) FILTER (WHERE dur_s >= 0) AS dur_max,
                            COUNT(*) FILTER (WHERE dur_missing) AS dur_excl_missing,
                            COUNT(*) FILTER (WHERE NOT dur_missing AND dur_s < 0)
                                AS dur_excl_neg
                        FROM base
                        GROUP BY local_date
                        """
                    ),
                    {
                        "service_ids": svc_ids,
                        "tz": tz_name,
                        "utc_start": window.utc_start,
                        "utc_end": window.utc_end_exclusive,
                    },
                )
            ).all()
            comp_by_day = {r.local_date: r for r in comp_rows}

        items: list[DailyReportPoint] = []
        tot_legacy = 0
        tot_missing = 0
        tot_neg = 0
        tot_invalid_called = 0
        tot_missing_fc = 0

        for offset_days in range(window.inclusive_days):
            d = window.start_date + timedelta(days=offset_days)
            ir = intake_by_day.get(d)
            issued = int(ir.issued_count) if ir else 0
            i_comp = int(ir.completed_count) if ir else 0
            i_canc = int(ir.cancelled_count) if ir else 0
            i_ns = int(ir.no_show_count) if ir else 0
            i_inf = int(ir.in_flight_count) if ir else 0
            leg = legacy_by_day.get(d, 0)
            tot_legacy += leg

            cr = comp_by_day.get(d)
            c_cnt = int(cr.completed_sessions) if cr else 0
            wait_stats = _build_metric_stats(
                "total_queue_wait",
                cohort_size=c_cnt,
                sample_count=int(cr.wait_n) if cr else 0,
                avg_s=cr.wait_avg if cr else None,
                median_s=cr.wait_p50 if cr else None,
                p95_s=cr.wait_p95 if cr else None,
                min_s=cr.wait_min if cr else None,
                max_s=cr.wait_max if cr else None,
                excluded_missing=int(cr.wait_excl_missing) if cr else 0,
                excluded_negative=int(cr.wait_excl_neg) if cr else 0,
            )
            fc_stats = _build_metric_stats(
                "first_call_wait",
                cohort_size=c_cnt,
                sample_count=int(cr.fc_n) if cr else 0,
                avg_s=cr.fc_avg if cr else None,
                median_s=cr.fc_p50 if cr else None,
                p95_s=cr.fc_p95 if cr else None,
                min_s=cr.fc_min if cr else None,
                max_s=cr.fc_max if cr else None,
                excluded_missing=int(cr.fc_excl_missing) if cr else 0,
                excluded_negative=int(cr.fc_excl_neg) if cr else 0,
            )
            dur_stats = _build_metric_stats(
                "service_duration",
                cohort_size=c_cnt,
                sample_count=int(cr.dur_n) if cr else 0,
                avg_s=cr.dur_avg if cr else None,
                median_s=cr.dur_p50 if cr else None,
                p95_s=cr.dur_p95 if cr else None,
                min_s=cr.dur_min if cr else None,
                max_s=cr.dur_max if cr else None,
                excluded_missing=int(cr.dur_excl_missing) if cr else 0,
                excluded_negative=int(cr.dur_excl_neg) if cr else 0,
            )
            tot_missing += wait_stats.excluded_missing_count + dur_stats.excluded_missing_count
            tot_neg += (
                wait_stats.excluded_negative_count
                + fc_stats.excluded_negative_count
                + dur_stats.excluded_negative_count
            )
            if cr:
                tot_invalid_called += int(cr.invalid_called_ts or 0)
                tot_missing_fc += int(cr.missing_fc_events or 0)

            items.append(
                DailyReportPoint(
                    local_date=d,
                    intake_issued_count=issued,
                    intake_completed_count=i_comp,
                    intake_cancelled_count=i_canc,
                    intake_no_show_count=i_ns,
                    intake_in_flight_count=i_inf,
                    intake_completion_rate=_build_completion_rate(i_comp, i_canc, i_ns, i_inf),
                    completed_activity_count=c_cnt,
                    total_queue_wait=wait_stats,
                    first_call_wait=fc_stats,
                    service_duration=dur_stats,
                    legacy_without_issued_date_count=leg,
                )
            )

        dq = ReportDataQuality(
            legacy_sessions_without_issued_date=tot_legacy,
            missing_timestamp_anomalies=tot_missing,
            negative_duration_anomalies=tot_neg,
            invalid_called_event_timestamps=tot_invalid_called,
            missing_first_call_events=tot_missing_fc,
            duplicate_terminal_events_detected=0,
            conflicting_terminal_events_detected=0,
            duplicate_start_events_detected=0,
            duplicate_handoff_events_detected=0,
            unknown_completion_counter_count=0,
            warnings=_build_data_quality_warnings(
                tz=window.tz,
                legacy_no_issued=tot_legacy,
                missing_ts=tot_missing,
                negative_dur=tot_neg,
                invalid_called_ts=tot_invalid_called,
                missing_first_call=tot_missing_fc,
                dup_terminal=0,
                conflict_terminal=0,
                dup_starts=0,
                dup_handoffs=0,
                unknown_completion_counter=0,
                provenance_class=fac_meta.provenance_classification,
                environment=win_meta.environment,
                is_prod_telemetry=win_meta.is_production_telemetry,
            ),
        )
        return FacilityDailyReportResponse(
            facility=fac_meta,
            window=win_meta,
            items=items,
            total=len(items),
            data_quality=dq,
        )

    async def get_facility_hourly(
        self,
        *,
        facility_id: uuid.UUID,
        actor: User,
        service_ids: list[uuid.UUID] | None = None,
        start_date: date | None = None,
        end_date: date | None = None,
        include_empty: bool = True,
        limit: int = 168,
        offset: int = 0,
    ) -> FacilityHourlyReportResponse:
        """Returns paginated hourly operational series preserving DST fall-back uniqueness."""
        _loc, services, fac_meta, window, win_meta = await self._authorize_and_scope_facility(
            facility_id=facility_id,
            actor=actor,
            requested_service_ids=service_ids,
            start_date=start_date,
            end_date=end_date,
        )
        svc_ids = [s.id for s in services]
        all_buckets = _generate_hour_buckets(window)

        def _bucket_for_ts(ts: datetime) -> datetime:
            """Maps any UTC timestamp to its unique hour bucket start matching `all_buckets`."""
            ts_utc = ts.astimezone(UTC)
            # Compute hour offset from utc_start (exact across +05:30, +05:45, and DST!).
            delta_seconds = (ts_utc - window.utc_start).total_seconds()
            idx = int(delta_seconds // 3600)
            return window.utc_start + timedelta(hours=idx)

        if include_empty:
            total = len(all_buckets)
            page_buckets = all_buckets[offset : offset + limit]
            if page_buckets:
                query_utc_start = page_buckets[0].bucket_start_utc
                query_utc_end = page_buckets[-1].bucket_start_utc + timedelta(hours=1)
            else:
                query_utc_start = window.utc_start
                query_utc_end = window.utc_start
        else:
            # When omitting empty hours, query active buckets across the window.
            query_utc_start = window.utc_start
            query_utc_end = window.utc_end_exclusive

        checkin_counts: dict[datetime, int] = defaultdict(int)
        comp_cohort: dict[datetime, int] = defaultdict(int)
        wait_samples: dict[datetime, list[float]] = defaultdict(list)
        wait_miss: dict[datetime, int] = defaultdict(int)
        wait_neg: dict[datetime, int] = defaultdict(int)
        fc_samples: dict[datetime, list[float]] = defaultdict(list)
        fc_miss: dict[datetime, int] = defaultdict(int)
        fc_neg: dict[datetime, int] = defaultdict(int)
        dur_samples: dict[datetime, list[float]] = defaultdict(list)
        dur_miss: dict[datetime, int] = defaultdict(int)
        dur_neg: dict[datetime, int] = defaultdict(int)
        tot_invalid_called = 0
        tot_missing_fc = 0

        if svc_ids and query_utc_start < query_utc_end:
            ci_rows = (
                await self.session.execute(
                    text(
                        """
                        SELECT
                            date_bin(
                                INTERVAL '15 minutes',
                                checked_in_at,
                                TIMESTAMPTZ '2000-01-01 00:00:00+00'
                            ) AS bin_ts,
                            COUNT(*) AS cnt
                        FROM queue_sessions
                        WHERE service_id = ANY(:service_ids)
                          AND checked_in_at >= :utc_start
                          AND checked_in_at < :utc_end
                        GROUP BY 1
                        """
                    ),
                    {
                        "service_ids": svc_ids,
                        "utc_start": query_utc_start,
                        "utc_end": query_utc_end,
                    },
                )
            ).all()
            for bin_ts, cnt in ci_rows:
                checkin_counts[_bucket_for_ts(bin_ts)] += int(cnt)

            comp_rows = (
                await self.session.execute(
                    text(
                        """
                        WITH completed AS (
                            SELECT
                                qs.id,
                                qs.checked_in_at,
                                qs.service_started_at,
                                qs.completed_at
                            FROM queue_sessions qs
                            WHERE qs.service_id = ANY(:service_ids)
                              AND qs.status = 'COMPLETED'
                              AND qs.completed_at >= :utc_start
                              AND qs.completed_at < :utc_end
                        ),
                        called_agg AS (
                            SELECT
                                qe.queue_session_id,
                                MIN(qe.event_time) FILTER (
                                    WHERE qe.event_time >= c.checked_in_at
                                ) AS first_called_at,
                                COUNT(*) FILTER (
                                    WHERE qe.event_time < c.checked_in_at
                                ) AS invalid_called_count
                            FROM queue_events qe
                            JOIN completed c ON c.id = qe.queue_session_id
                            WHERE qe.event_type = 'CALLED'
                            GROUP BY qe.queue_session_id
                        )
                        SELECT
                            c.completed_at,
                            c.checked_in_at,
                            c.service_started_at,
                            ca.first_called_at,
                            COALESCE(ca.invalid_called_count, 0) AS invalid_called_count
                        FROM completed c
                        LEFT JOIN called_agg ca ON ca.queue_session_id = c.id
                        """
                    ),
                    {
                        "service_ids": svc_ids,
                        "utc_start": query_utc_start,
                        "utc_end": query_utc_end,
                    },
                )
            ).all()
            for comp_at, ci_at, ss_at, fc_at, inv_fc in comp_rows:
                bkey = _bucket_for_ts(comp_at)
                comp_cohort[bkey] += 1
                inv_fc_int = int(inv_fc or 0)
                tot_invalid_called += inv_fc_int

                if ci_at is None or ss_at is None:
                    wait_miss[bkey] += 1
                else:
                    ws = (ss_at - ci_at).total_seconds()
                    if ws >= 0:
                        wait_samples[bkey].append(ws)
                    else:
                        wait_neg[bkey] += 1

                if fc_at is None:
                    tot_missing_fc += 1
                    if inv_fc_int > 0:
                        fc_neg[bkey] += 1
                    else:
                        fc_miss[bkey] += 1
                else:
                    fcs = (fc_at - ci_at).total_seconds()
                    if fcs >= 0:
                        fc_samples[bkey].append(fcs)
                    else:
                        fc_neg[bkey] += 1

                if ss_at is None or comp_at is None:
                    dur_miss[bkey] += 1
                else:
                    ds = (comp_at - ss_at).total_seconds()
                    if ds >= 0:
                        dur_samples[bkey].append(ds)
                    else:
                        dur_neg[bkey] += 1

        if not include_empty:
            active_keys = set(checkin_counts.keys()) | set(comp_cohort.keys())
            non_empty = [b for b in all_buckets if b.bucket_start_utc in active_keys]
            total = len(non_empty)
            page_buckets = non_empty[offset : offset + limit]

        items: list[HourlyReportPoint] = []
        tot_missing = 0
        tot_neg = 0
        for b in page_buckets:
            k = b.bucket_start_utc
            c_cnt = comp_cohort.get(k, 0)
            w_stats = _compute_stats_from_samples(
                "total_queue_wait",
                wait_samples.get(k, []),
                cohort_size=c_cnt,
                excluded_missing=wait_miss.get(k, 0),
                excluded_negative=wait_neg.get(k, 0),
            )
            f_stats = _compute_stats_from_samples(
                "first_call_wait",
                fc_samples.get(k, []),
                cohort_size=c_cnt,
                excluded_missing=fc_miss.get(k, 0),
                excluded_negative=fc_neg.get(k, 0),
            )
            d_stats = _compute_stats_from_samples(
                "service_duration",
                dur_samples.get(k, []),
                cohort_size=c_cnt,
                excluded_missing=dur_miss.get(k, 0),
                excluded_negative=dur_neg.get(k, 0),
            )
            tot_missing += w_stats.excluded_missing_count + d_stats.excluded_missing_count
            tot_neg += (
                w_stats.excluded_negative_count
                + f_stats.excluded_negative_count
                + d_stats.excluded_negative_count
            )
            items.append(
                HourlyReportPoint(
                    bucket_start_utc=k,
                    local_date=b.local_date,
                    local_hour=b.local_hour,
                    utc_offset_label=b.utc_offset_label,
                    checked_in_count=checkin_counts.get(k, 0),
                    completed_activity_count=c_cnt,
                    total_queue_wait=w_stats,
                    first_call_wait=f_stats,
                    service_duration=d_stats,
                )
            )

        dq = ReportDataQuality(
            legacy_sessions_without_issued_date=0,
            missing_timestamp_anomalies=tot_missing,
            negative_duration_anomalies=tot_neg,
            invalid_called_event_timestamps=tot_invalid_called,
            missing_first_call_events=tot_missing_fc,
            duplicate_terminal_events_detected=0,
            conflicting_terminal_events_detected=0,
            duplicate_start_events_detected=0,
            duplicate_handoff_events_detected=0,
            unknown_completion_counter_count=0,
            warnings=_build_data_quality_warnings(
                tz=window.tz,
                legacy_no_issued=0,
                missing_ts=tot_missing,
                negative_dur=tot_neg,
                invalid_called_ts=tot_invalid_called,
                missing_first_call=tot_missing_fc,
                dup_terminal=0,
                conflict_terminal=0,
                dup_starts=0,
                dup_handoffs=0,
                unknown_completion_counter=0,
                provenance_class=fac_meta.provenance_classification,
                environment=win_meta.environment,
                is_prod_telemetry=win_meta.is_production_telemetry,
            ),
        )
        return FacilityHourlyReportResponse(
            facility=fac_meta,
            window=win_meta,
            items=items,
            total=total,
            limit=limit,
            offset=offset,
            include_empty=include_empty,
            data_quality=dq,
        )

    async def get_facility_services(
        self,
        *,
        facility_id: uuid.UUID,
        actor: User,
        service_ids: list[uuid.UUID] | None = None,
        start_date: date | None = None,
        end_date: date | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> FacilityServicesReportResponse:
        """Returns paginated service-level operational report breakdown."""
        loc, services, fac_meta, window, win_meta = await self._authorize_and_scope_facility(
            facility_id=facility_id,
            actor=actor,
            requested_service_ids=service_ids,
            start_date=start_date,
            end_date=end_date,
        )
        total = len(services)
        page_services = services[offset : offset + limit]
        page_ids = [s.id for s in page_services]

        intake_map: dict[uuid.UUID, Any] = {}
        legacy_map: dict[uuid.UUID, int] = {}
        comp_map: dict[uuid.UUID, Any] = {}
        live_map: dict[uuid.UUID, dict[str, int]] = defaultdict(lambda: defaultdict(int))
        cnt_map: dict[uuid.UUID, dict[str, int]] = defaultdict(lambda: defaultdict(int))

        if page_ids:
            i_rows = (
                await self.session.execute(
                    text(
                        """
                        SELECT
                            service_id,
                            COUNT(*) AS total_issued,
                            COUNT(*) FILTER (WHERE status = 'COMPLETED') AS completed_count,
                            COUNT(*) FILTER (WHERE status = 'CANCELLED') AS cancelled_count,
                            COUNT(*) FILTER (WHERE status = 'NO_SHOW') AS no_show_count,
                            COUNT(*) FILTER (
                                WHERE status IN ('WAITING', 'CALLED', 'IN_SERVICE')
                            ) AS in_flight_count
                        FROM queue_sessions
                        WHERE service_id = ANY(:service_ids)
                          AND issued_date >= :start_date
                          AND issued_date <= :end_date
                        GROUP BY service_id
                        """
                    ),
                    {
                        "service_ids": page_ids,
                        "start_date": window.start_date,
                        "end_date": window.end_date,
                    },
                )
            ).all()
            intake_map = {r.service_id: r for r in i_rows}

            leg_rows = (
                await self.session.execute(
                    text(
                        """
                        SELECT service_id, COUNT(*) AS cnt
                        FROM queue_sessions
                        WHERE service_id = ANY(:service_ids)
                          AND issued_date IS NULL
                          AND checked_in_at >= :utc_start
                          AND checked_in_at < :utc_end
                        GROUP BY service_id
                        """
                    ),
                    {
                        "service_ids": page_ids,
                        "utc_start": window.utc_start,
                        "utc_end": window.utc_end_exclusive,
                    },
                )
            ).all()
            legacy_map = {r.service_id: int(r.cnt) for r in leg_rows}

            c_rows = (
                await self.session.execute(
                    text(
                        """
                        WITH completed AS (
                            SELECT
                                qs.id,
                                qs.service_id,
                                qs.checked_in_at,
                                qs.service_started_at,
                                qs.completed_at
                            FROM queue_sessions qs
                            WHERE qs.service_id = ANY(:service_ids)
                              AND qs.status = 'COMPLETED'
                              AND qs.completed_at >= :utc_start
                              AND qs.completed_at < :utc_end
                        ),
                        called_agg AS (
                            SELECT
                                qe.queue_session_id,
                                MIN(qe.event_time) FILTER (
                                    WHERE qe.event_time >= c.checked_in_at
                                ) AS first_called_at,
                                COUNT(*) FILTER (
                                    WHERE qe.event_time < c.checked_in_at
                                ) AS invalid_called_count
                            FROM queue_events qe
                            JOIN completed c ON c.id = qe.queue_session_id
                            WHERE qe.event_type = 'CALLED'
                            GROUP BY qe.queue_session_id
                        ),
                        base AS (
                            SELECT
                                c.service_id,
                                CASE
                                    WHEN c.checked_in_at IS NOT NULL
                                     AND c.service_started_at IS NOT NULL
                                    THEN EXTRACT(
                                        EPOCH FROM (c.service_started_at - c.checked_in_at)
                                    )
                                END AS wait_s,
                                CASE
                                    WHEN c.checked_in_at IS NOT NULL
                                     AND ca.first_called_at IS NOT NULL
                                    THEN EXTRACT(EPOCH FROM (ca.first_called_at - c.checked_in_at))
                                END AS fc_s,
                                CASE
                                    WHEN c.service_started_at IS NOT NULL
                                     AND c.completed_at IS NOT NULL
                                    THEN EXTRACT(EPOCH FROM (c.completed_at - c.service_started_at))
                                END AS dur_s,
                                COALESCE(ca.invalid_called_count, 0) AS invalid_called_count,
                                (c.checked_in_at IS NULL OR c.service_started_at IS NULL)
                                    AS wait_missing,
                                (ca.first_called_at IS NULL) AS fc_missing,
                                (c.service_started_at IS NULL OR c.completed_at IS NULL)
                                    AS dur_missing
                            FROM completed c
                            LEFT JOIN called_agg ca ON ca.queue_session_id = c.id
                        )
                        SELECT
                            service_id,
                            COUNT(*) AS completed_sessions,
                            COUNT(*) FILTER (WHERE wait_s >= 0) AS wait_n,
                            AVG(wait_s) FILTER (WHERE wait_s >= 0) AS wait_avg,
                            percentile_cont(0.5) WITHIN GROUP (ORDER BY wait_s)
                                FILTER (WHERE wait_s >= 0) AS wait_p50,
                            percentile_cont(0.95) WITHIN GROUP (ORDER BY wait_s)
                                FILTER (WHERE wait_s >= 0) AS wait_p95,
                            MIN(wait_s) FILTER (WHERE wait_s >= 0) AS wait_min,
                            MAX(wait_s) FILTER (WHERE wait_s >= 0) AS wait_max,
                            COUNT(*) FILTER (WHERE wait_missing) AS wait_excl_missing,
                            COUNT(*) FILTER (WHERE NOT wait_missing AND wait_s < 0)
                                AS wait_excl_neg,

                            COUNT(*) FILTER (WHERE fc_s >= 0) AS fc_n,
                            AVG(fc_s) FILTER (WHERE fc_s >= 0) AS fc_avg,
                            percentile_cont(0.5) WITHIN GROUP (ORDER BY fc_s)
                                FILTER (WHERE fc_s >= 0) AS fc_p50,
                            percentile_cont(0.95) WITHIN GROUP (ORDER BY fc_s)
                                FILTER (WHERE fc_s >= 0) AS fc_p95,
                            MIN(fc_s) FILTER (WHERE fc_s >= 0) AS fc_min,
                            MAX(fc_s) FILTER (WHERE fc_s >= 0) AS fc_max,
                            COUNT(*) FILTER (WHERE fc_missing AND invalid_called_count = 0)
                                AS fc_excl_missing,
                            COUNT(*) FILTER (WHERE fc_missing AND invalid_called_count > 0)
                                AS fc_excl_neg,
                            COALESCE(SUM(invalid_called_count), 0) AS invalid_called_ts,
                            COUNT(*) FILTER (WHERE fc_missing) AS missing_fc_events,

                            COUNT(*) FILTER (WHERE dur_s >= 0) AS dur_n,
                            AVG(dur_s) FILTER (WHERE dur_s >= 0) AS dur_avg,
                            percentile_cont(0.5) WITHIN GROUP (ORDER BY dur_s)
                                FILTER (WHERE dur_s >= 0) AS dur_p50,
                            percentile_cont(0.95) WITHIN GROUP (ORDER BY dur_s)
                                FILTER (WHERE dur_s >= 0) AS dur_p95,
                            MIN(dur_s) FILTER (WHERE dur_s >= 0) AS dur_min,
                            MAX(dur_s) FILTER (WHERE dur_s >= 0) AS dur_max,
                            COUNT(*) FILTER (WHERE dur_missing) AS dur_excl_missing,
                            COUNT(*) FILTER (WHERE NOT dur_missing AND dur_s < 0)
                                AS dur_excl_neg
                        FROM base
                        GROUP BY service_id
                        """
                    ),
                    {
                        "service_ids": page_ids,
                        "utc_start": window.utc_start,
                        "utc_end": window.utc_end_exclusive,
                    },
                )
            ).all()
            comp_map = {r.service_id: r for r in c_rows}

            for sid, st, cnt in (
                await self.session.execute(
                    select(
                        QueueSession.service_id,
                        QueueSession.status,
                        func.count(QueueSession.id),
                    )
                    .where(
                        QueueSession.service_id.in_(page_ids),
                        QueueSession.status.in_(
                            (
                                QueueSessionStatus.WAITING,
                                QueueSessionStatus.CALLED,
                                QueueSessionStatus.IN_SERVICE,
                            )
                        ),
                    )
                    .group_by(QueueSession.service_id, QueueSession.status)
                )
            ).all():
                live_map[sid][st] = int(cnt)

            for sid, st, cnt in (
                await self.session.execute(
                    select(Counter.service_id, Counter.status, func.count(Counter.id))
                    .where(Counter.service_id.in_(page_ids))
                    .group_by(Counter.service_id, Counter.status)
                )
            ).all():
                cnt_map[sid][st] = int(cnt)
            staffed_by_svc = await self._query_staffed_active_counters_by_service(page_ids)
        else:
            staffed_by_svc = {}

        items: list[ServiceBreakdownItem] = []
        tot_legacy = 0
        tot_missing = 0
        tot_neg = 0
        tot_inv_fc = 0
        tot_miss_fc = 0

        for svc in page_services:
            ir = intake_map.get(svc.id)
            issued = int(ir.total_issued) if ir else 0
            i_comp = int(ir.completed_count) if ir else 0
            i_canc = int(ir.cancelled_count) if ir else 0
            i_ns = int(ir.no_show_count) if ir else 0
            i_inf = int(ir.in_flight_count) if ir else 0
            leg = legacy_map.get(svc.id, 0)
            tot_legacy += leg

            intake = IntakeCohortMetrics(
                total_issued=issued,
                completed_count=i_comp,
                cancelled_count=i_canc,
                no_show_count=i_ns,
                in_flight_count=i_inf,
                terminal_outcome_count=i_comp + i_canc + i_ns,
                completion_rate=_build_completion_rate(i_comp, i_canc, i_ns, i_inf),
                legacy_without_issued_date_in_window=leg,
            )

            cr = comp_map.get(svc.id)
            c_cnt = int(cr.completed_sessions) if cr else 0
            w_stats = _build_metric_stats(
                "total_queue_wait",
                cohort_size=c_cnt,
                sample_count=int(cr.wait_n) if cr else 0,
                avg_s=cr.wait_avg if cr else None,
                median_s=cr.wait_p50 if cr else None,
                p95_s=cr.wait_p95 if cr else None,
                min_s=cr.wait_min if cr else None,
                max_s=cr.wait_max if cr else None,
                excluded_missing=int(cr.wait_excl_missing) if cr else 0,
                excluded_negative=int(cr.wait_excl_neg) if cr else 0,
            )
            f_stats = _build_metric_stats(
                "first_call_wait",
                cohort_size=c_cnt,
                sample_count=int(cr.fc_n) if cr else 0,
                avg_s=cr.fc_avg if cr else None,
                median_s=cr.fc_p50 if cr else None,
                p95_s=cr.fc_p95 if cr else None,
                min_s=cr.fc_min if cr else None,
                max_s=cr.fc_max if cr else None,
                excluded_missing=int(cr.fc_excl_missing) if cr else 0,
                excluded_negative=int(cr.fc_excl_neg) if cr else 0,
            )
            d_stats = _build_metric_stats(
                "service_duration",
                cohort_size=c_cnt,
                sample_count=int(cr.dur_n) if cr else 0,
                avg_s=cr.dur_avg if cr else None,
                median_s=cr.dur_p50 if cr else None,
                p95_s=cr.dur_p95 if cr else None,
                min_s=cr.dur_min if cr else None,
                max_s=cr.dur_max if cr else None,
                excluded_missing=int(cr.dur_excl_missing) if cr else 0,
                excluded_negative=int(cr.dur_excl_neg) if cr else 0,
            )
            tot_missing += w_stats.excluded_missing_count + d_stats.excluded_missing_count
            tot_neg += (
                w_stats.excluded_negative_count
                + f_stats.excluded_negative_count
                + d_stats.excluded_negative_count
            )
            if cr:
                tot_inv_fc += int(cr.invalid_called_ts or 0)
                tot_miss_fc += int(cr.missing_fc_events or 0)

            items.append(
                ServiceBreakdownItem(
                    service_id=svc.id,
                    service_name=svc.name,
                    service_status=svc.status,
                    availability_status=svc.availability_status,
                    data_provenance=svc.data_provenance,
                    provenance_classification=_classify_provenance(
                        loc.data_provenance, [svc.data_provenance]
                    ),
                    intake_cohort=intake,
                    completion_activity=CompletionActivityMetrics(
                        completed_sessions=c_cnt,
                        total_queue_wait=w_stats,
                        first_call_wait=f_stats,
                        service_duration=d_stats,
                    ),
                    waiting_now=live_map[svc.id].get(QueueSessionStatus.WAITING, 0),
                    called_now=live_map[svc.id].get(QueueSessionStatus.CALLED, 0),
                    in_service_now=live_map[svc.id].get(QueueSessionStatus.IN_SERVICE, 0),
                    active_counters_now=cnt_map[svc.id].get(CounterStatus.ACTIVE, 0),
                    staffed_active_counters_now=staffed_by_svc.get(svc.id, 0),
                    unstaffed_active_counters_now=max(
                        0,
                        cnt_map[svc.id].get(CounterStatus.ACTIVE, 0)
                        - staffed_by_svc.get(svc.id, 0),
                    ),
                    total_counters=sum(cnt_map[svc.id].values()),
                )
            )

        dq = ReportDataQuality(
            legacy_sessions_without_issued_date=tot_legacy,
            missing_timestamp_anomalies=tot_missing,
            negative_duration_anomalies=tot_neg,
            invalid_called_event_timestamps=tot_inv_fc,
            missing_first_call_events=tot_miss_fc,
            duplicate_terminal_events_detected=0,
            conflicting_terminal_events_detected=0,
            duplicate_start_events_detected=0,
            duplicate_handoff_events_detected=0,
            unknown_completion_counter_count=0,
            warnings=_build_data_quality_warnings(
                tz=window.tz,
                legacy_no_issued=tot_legacy,
                missing_ts=tot_missing,
                negative_dur=tot_neg,
                invalid_called_ts=tot_inv_fc,
                missing_first_call=tot_miss_fc,
                dup_terminal=0,
                conflict_terminal=0,
                dup_starts=0,
                dup_handoffs=0,
                unknown_completion_counter=0,
                provenance_class=fac_meta.provenance_classification,
                environment=win_meta.environment,
                is_prod_telemetry=win_meta.is_production_telemetry,
            ),
        )
        return FacilityServicesReportResponse(
            facility=fac_meta,
            window=win_meta,
            items=items,
            total=total,
            limit=limit,
            offset=offset,
            data_quality=dq,
        )

    async def get_facility_counters(
        self,
        *,
        facility_id: uuid.UUID,
        actor: User,
        service_ids: list[uuid.UUID] | None = None,
        start_date: date | None = None,
        end_date: date | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> FacilityCountersReportResponse:
        """Returns counter starts, completions, handoffs in/out, and unknown attribution."""
        _loc, services, fac_meta, window, win_meta = await self._authorize_and_scope_facility(
            facility_id=facility_id,
            actor=actor,
            requested_service_ids=service_ids,
            start_date=start_date,
            end_date=end_date,
        )
        svc_ids = [s.id for s in services]
        svc_name_map = {s.id: s.name for s in services}

        counters: list[Counter] = []
        if svc_ids:
            counters = list(
                (
                    await self.session.execute(
                        select(Counter)
                        .where(Counter.service_id.in_(svc_ids))
                        .order_by(Counter.service_id.asc(), Counter.name.asc(), Counter.id.asc())
                    )
                )
                .scalars()
                .all()
            )
        ev_info = await self._analyze_event_and_counter_attribution(
            svc_ids, window.utc_start, window.utc_end_exclusive
        )
        total = len(counters)
        page_counters = counters[offset : offset + limit]

        items: list[CounterBreakdownItem] = []
        for cnt in page_counters:
            from_ev = int(ev_info["completed_event_by_counter"].get(cnt.id, 0))
            inferred = int(ev_info["completed_inferred_by_counter"].get(cnt.id, 0))
            note = "event_backed_plus_unambiguous_no_handoff" if inferred > 0 else "event_backed"
            items.append(
                CounterBreakdownItem(
                    counter_id=cnt.id,
                    counter_name=cnt.name,
                    counter_status=cnt.status,
                    service_id=cnt.service_id,
                    service_name=svc_name_map.get(cnt.service_id, ""),
                    started_sessions=int(ev_info["started_by_counter"].get(cnt.id, 0)),
                    completed_sessions=from_ev + inferred,
                    completed_from_event=from_ev,
                    completed_inferred_no_handoff=inferred,
                    handoffs_in=int(ev_info["handoffs_in_by_counter"].get(cnt.id, 0)),
                    handoffs_out=int(ev_info["handoffs_out_by_counter"].get(cnt.id, 0)),
                    attribution_note=note,
                )
            )

        dq = ReportDataQuality(
            legacy_sessions_without_issued_date=0,
            missing_timestamp_anomalies=0,
            negative_duration_anomalies=0,
            invalid_called_event_timestamps=0,
            missing_first_call_events=0,
            duplicate_terminal_events_detected=ev_info["duplicate_terminal_events"],
            conflicting_terminal_events_detected=ev_info["conflicting_terminal_events"],
            duplicate_start_events_detected=ev_info["duplicate_start_events"],
            duplicate_handoff_events_detected=ev_info["duplicate_handoff_events"],
            unknown_completion_counter_count=ev_info["unknown_completing_counter_count"],
            warnings=_build_data_quality_warnings(
                tz=window.tz,
                legacy_no_issued=0,
                missing_ts=0,
                negative_dur=0,
                invalid_called_ts=0,
                missing_first_call=0,
                dup_terminal=ev_info["duplicate_terminal_events"],
                conflict_terminal=ev_info["conflicting_terminal_events"],
                dup_starts=ev_info["duplicate_start_events"],
                dup_handoffs=ev_info["duplicate_handoff_events"],
                unknown_completion_counter=ev_info["unknown_completing_counter_count"],
                provenance_class=fac_meta.provenance_classification,
                environment=win_meta.environment,
                is_prod_telemetry=win_meta.is_production_telemetry,
            ),
        )
        return FacilityCountersReportResponse(
            facility=fac_meta,
            window=win_meta,
            items=items,
            total=total,
            limit=limit,
            offset=offset,
            unknown_starting_counter_count=ev_info["unknown_starting_counter_count"],
            unknown_completing_counter_count=ev_info["unknown_completing_counter_count"],
            data_quality=dq,
            metric_limitations=list(COUNTER_METRIC_LIMITATIONS),
        )

    async def export_facility_csv(
        self,
        *,
        facility_id: uuid.UUID,
        actor: User,
        dataset: ExportDataset = ExportDataset.DAILY,
        service_ids: list[uuid.UUID] | None = None,
        start_date: date | None = None,
        end_date: date | None = None,
    ) -> tuple[str, str]:
        """Generates a privacy-safe, formula-injection-protected aggregate CSV export."""
        buf = io.StringIO()
        writer = csv.writer(buf, lineterminator="\r\n")

        def _write_row(values: list[Any]) -> None:
            writer.writerow([sanitize_csv_cell(v) for v in values])

        if dataset == ExportDataset.SUMMARY:
            rep = await self.get_facility_summary(
                facility_id=facility_id,
                actor=actor,
                service_ids=service_ids,
                start_date=start_date,
                end_date=end_date,
            )
            _write_row(
                [
                    "facility_name",
                    "start_date",
                    "end_date",
                    "resolved_timezone",
                    "provenance_classification",
                    "environment",
                    "intake_issued",
                    "intake_completed",
                    "intake_cancelled",
                    "intake_no_show",
                    "intake_in_flight",
                    "intake_terminal_denominator",
                    "intake_completion_rate",
                    "completed_activity_sessions",
                    "total_queue_wait_avg_s",
                    "total_queue_wait_p50_s",
                    "total_queue_wait_p95_s",
                    "total_queue_wait_sample_count",
                    "total_queue_wait_status",
                    "first_call_wait_avg_s",
                    "first_call_wait_p50_s",
                    "first_call_wait_p95_s",
                    "first_call_wait_sample_count",
                    "first_call_wait_status",
                    "service_duration_avg_s",
                    "service_duration_p50_s",
                    "service_duration_p95_s",
                    "service_duration_sample_count",
                    "service_duration_status",
                    "waiting_now",
                    "called_now",
                    "in_service_now",
                    "active_counters_now",
                    "staffed_active_counters_now",
                    "unstaffed_active_counters_now",
                    "unknown_completion_counter_count",
                ]
            )
            _write_row(
                [
                    rep.facility.name,
                    rep.window.start_date.isoformat(),
                    rep.window.end_date.isoformat(),
                    rep.window.resolved_timezone,
                    rep.facility.provenance_classification.value,
                    rep.window.environment,
                    rep.intake_cohort.total_issued,
                    rep.intake_cohort.completed_count,
                    rep.intake_cohort.cancelled_count,
                    rep.intake_cohort.no_show_count,
                    rep.intake_cohort.in_flight_count,
                    rep.intake_cohort.terminal_outcome_count,
                    rep.intake_cohort.completion_rate.rate,
                    rep.completion_activity.completed_sessions,
                    rep.completion_activity.total_queue_wait.avg_seconds,
                    rep.completion_activity.total_queue_wait.median_seconds,
                    rep.completion_activity.total_queue_wait.p95_seconds,
                    rep.completion_activity.total_queue_wait.sample_count,
                    rep.completion_activity.total_queue_wait.status.value,
                    rep.completion_activity.first_call_wait.avg_seconds,
                    rep.completion_activity.first_call_wait.median_seconds,
                    rep.completion_activity.first_call_wait.p95_seconds,
                    rep.completion_activity.first_call_wait.sample_count,
                    rep.completion_activity.first_call_wait.status.value,
                    rep.completion_activity.service_duration.avg_seconds,
                    rep.completion_activity.service_duration.median_seconds,
                    rep.completion_activity.service_duration.p95_seconds,
                    rep.completion_activity.service_duration.sample_count,
                    rep.completion_activity.service_duration.status.value,
                    rep.current_snapshot.waiting_now,
                    rep.current_snapshot.called_now,
                    rep.current_snapshot.in_service_now,
                    rep.current_snapshot.active_counters_now,
                    rep.current_snapshot.staffed_active_counters_now,
                    rep.current_snapshot.unstaffed_active_counters_now,
                    rep.data_quality.unknown_completion_counter_count,
                ]
            )
            win = rep.window
        elif dataset == ExportDataset.DAILY:
            rep_d = await self.get_facility_daily(
                facility_id=facility_id,
                actor=actor,
                service_ids=service_ids,
                start_date=start_date,
                end_date=end_date,
            )
            _write_row(
                [
                    "facility_name",
                    "local_date",
                    "resolved_timezone",
                    "intake_issued_count",
                    "intake_completed_count",
                    "intake_cancelled_count",
                    "intake_no_show_count",
                    "intake_in_flight_count",
                    "intake_terminal_denominator",
                    "intake_completion_rate",
                    "completed_activity_count",
                    "total_queue_wait_avg_s",
                    "total_queue_wait_p50_s",
                    "total_queue_wait_p95_s",
                    "total_queue_wait_sample_count",
                    "total_queue_wait_status",
                    "first_call_wait_avg_s",
                    "first_call_wait_sample_count",
                    "first_call_wait_status",
                    "service_duration_avg_s",
                    "service_duration_sample_count",
                    "service_duration_status",
                    "legacy_without_issued_date_count",
                ]
            )
            for item in rep_d.items[:_MAX_CSV_EXPORT_ROWS]:
                _write_row(
                    [
                        rep_d.facility.name,
                        item.local_date.isoformat(),
                        rep_d.window.resolved_timezone,
                        item.intake_issued_count,
                        item.intake_completed_count,
                        item.intake_cancelled_count,
                        item.intake_no_show_count,
                        item.intake_in_flight_count,
                        item.intake_completion_rate.denominator_terminal,
                        item.intake_completion_rate.rate,
                        item.completed_activity_count,
                        item.total_queue_wait.avg_seconds,
                        item.total_queue_wait.median_seconds,
                        item.total_queue_wait.p95_seconds,
                        item.total_queue_wait.sample_count,
                        item.total_queue_wait.status.value,
                        item.first_call_wait.avg_seconds,
                        item.first_call_wait.sample_count,
                        item.first_call_wait.status.value,
                        item.service_duration.avg_seconds,
                        item.service_duration.sample_count,
                        item.service_duration.status.value,
                        item.legacy_without_issued_date_count,
                    ]
                )
            win = rep_d.window
        elif dataset == ExportDataset.HOURLY:
            _write_row(
                [
                    "bucket_start_utc",
                    "local_date",
                    "local_hour",
                    "utc_offset_label",
                    "checked_in_count",
                    "completed_activity_count",
                    "total_queue_wait_avg_s",
                    "total_queue_wait_sample_count",
                    "total_queue_wait_status",
                    "first_call_wait_avg_s",
                    "first_call_wait_sample_count",
                    "first_call_wait_status",
                    "service_duration_avg_s",
                    "service_duration_sample_count",
                    "service_duration_status",
                ]
            )
            page_offset = 0
            page_size = 500
            rows_written = 0
            win = None
            while rows_written < _MAX_CSV_EXPORT_ROWS:
                rep_h = await self.get_facility_hourly(
                    facility_id=facility_id,
                    actor=actor,
                    service_ids=service_ids,
                    start_date=start_date,
                    end_date=end_date,
                    include_empty=True,
                    limit=page_size,
                    offset=page_offset,
                )
                win = rep_h.window
                if not rep_h.items:
                    break
                for pt in rep_h.items:
                    if rows_written >= _MAX_CSV_EXPORT_ROWS:
                        break
                    _write_row(
                        [
                            pt.bucket_start_utc.isoformat(),
                            pt.local_date.isoformat(),
                            pt.local_hour,
                            pt.utc_offset_label,
                            pt.checked_in_count,
                            pt.completed_activity_count,
                            pt.total_queue_wait.avg_seconds,
                            pt.total_queue_wait.sample_count,
                            pt.total_queue_wait.status.value,
                            pt.first_call_wait.avg_seconds,
                            pt.first_call_wait.sample_count,
                            pt.first_call_wait.status.value,
                            pt.service_duration.avg_seconds,
                            pt.service_duration.sample_count,
                            pt.service_duration.status.value,
                        ]
                    )
                    rows_written += 1
                page_offset += len(rep_h.items)
                if page_offset >= rep_h.total:
                    break
            assert win is not None
        elif dataset == ExportDataset.SERVICES:
            rep_s = await self.get_facility_services(
                facility_id=facility_id,
                actor=actor,
                service_ids=service_ids,
                start_date=start_date,
                end_date=end_date,
                limit=min(_MAX_EXPORT_SERVICES_COUNTERS, 100),
                offset=0,
            )
            _write_row(
                [
                    "facility_name",
                    "service_name",
                    "service_status",
                    "availability_status",
                    "provenance_classification",
                    "intake_issued_count",
                    "intake_completed_count",
                    "intake_in_flight_count",
                    "intake_terminal_denominator",
                    "intake_completion_rate",
                    "completed_activity_count",
                    "total_queue_wait_avg_s",
                    "total_queue_wait_sample_count",
                    "total_queue_wait_status",
                    "first_call_wait_avg_s",
                    "first_call_wait_sample_count",
                    "service_duration_avg_s",
                    "service_duration_sample_count",
                    "waiting_now",
                    "in_service_now",
                    "active_counters_now",
                    "staffed_active_counters_now",
                    "unstaffed_active_counters_now",
                ]
            )
            cur_offset = 0
            written = 0
            cur_page = rep_s
            while cur_page.items and written < _MAX_EXPORT_SERVICES_COUNTERS:
                for svc in cur_page.items:
                    if written >= _MAX_EXPORT_SERVICES_COUNTERS:
                        break
                    _write_row(
                        [
                            cur_page.facility.name,
                            svc.service_name,
                            svc.service_status,
                            svc.availability_status,
                            svc.provenance_classification.value,
                            svc.intake_cohort.total_issued,
                            svc.intake_cohort.completed_count,
                            svc.intake_cohort.in_flight_count,
                            svc.intake_cohort.terminal_outcome_count,
                            svc.intake_cohort.completion_rate.rate,
                            svc.completion_activity.completed_sessions,
                            svc.completion_activity.total_queue_wait.avg_seconds,
                            svc.completion_activity.total_queue_wait.sample_count,
                            svc.completion_activity.total_queue_wait.status.value,
                            svc.completion_activity.first_call_wait.avg_seconds,
                            svc.completion_activity.first_call_wait.sample_count,
                            svc.completion_activity.service_duration.avg_seconds,
                            svc.completion_activity.service_duration.sample_count,
                            svc.waiting_now,
                            svc.in_service_now,
                            svc.active_counters_now,
                            svc.staffed_active_counters_now,
                            svc.unstaffed_active_counters_now,
                        ]
                    )
                    written += 1
                cur_offset += len(cur_page.items)
                if cur_offset >= cur_page.total or written >= _MAX_EXPORT_SERVICES_COUNTERS:
                    break
                cur_page = await self.get_facility_services(
                    facility_id=facility_id,
                    actor=actor,
                    service_ids=service_ids,
                    start_date=start_date,
                    end_date=end_date,
                    limit=100,
                    offset=cur_offset,
                )
            win = rep_s.window
        else:
            # ExportDataset.COUNTERS — single set-based SQL aggregation, no staff PII/durations.
            (
                _loc,
                c_services,
                c_fac_meta,
                c_window,
                c_win_meta,
            ) = await self._authorize_and_scope_facility(
                facility_id=facility_id,
                actor=actor,
                requested_service_ids=service_ids,
                start_date=start_date,
                end_date=end_date,
            )
            c_svc_ids = [s.id for s in c_services]
            c_svc_name_map = {s.id: s.name for s in c_services}
            c_rows: list[Counter] = []
            if c_svc_ids:
                c_rows = list(
                    (
                        await self.session.execute(
                            select(Counter)
                            .where(Counter.service_id.in_(c_svc_ids))
                            .order_by(
                                Counter.service_id.asc(), Counter.name.asc(), Counter.id.asc()
                            )
                            .limit(_MAX_EXPORT_SERVICES_COUNTERS)
                        )
                    )
                    .scalars()
                    .all()
                )
            ev_info = await self._analyze_event_and_counter_attribution(
                c_svc_ids, c_window.utc_start, c_window.utc_end_exclusive
            )
            _write_row(
                [
                    "facility_name",
                    "service_name",
                    "counter_name",
                    "counter_status",
                    "started_sessions",
                    "completed_sessions",
                    "completed_from_event",
                    "completed_inferred_no_handoff",
                    "handoffs_in",
                    "handoffs_out",
                    "attribution_note",
                ]
            )
            for cnt in c_rows:
                from_ev = int(ev_info["completed_event_by_counter"].get(cnt.id, 0))
                inferred = int(ev_info["completed_inferred_by_counter"].get(cnt.id, 0))
                note = (
                    "event_backed_plus_unambiguous_no_handoff" if inferred > 0 else "event_backed"
                )
                _write_row(
                    [
                        c_fac_meta.name,
                        c_svc_name_map.get(cnt.service_id, ""),
                        cnt.name,
                        cnt.status,
                        int(ev_info["started_by_counter"].get(cnt.id, 0)),
                        from_ev + inferred,
                        from_ev,
                        inferred,
                        int(ev_info["handoffs_in_by_counter"].get(cnt.id, 0)),
                        int(ev_info["handoffs_out_by_counter"].get(cnt.id, 0)),
                        note,
                    ]
                )
            win = c_win_meta

        filename = (
            f"facility-report-{dataset.value}-{win.start_date.isoformat()}"
            f"-{win.end_date.isoformat()}.csv"
        )
        return buf.getvalue(), filename

    # ------------------------------------------------------------------
    # Platform Admin Analytics (strictly Platform ADMIN only)
    # ------------------------------------------------------------------

    async def _load_facilities_with_provenance(
        self,
        *,
        partnership_status: PartnershipStatus | None = None,
        publication_status: PublicationStatus | None = None,
        data_provenance: DataProvenance | None = None,
    ) -> list[tuple[Location, list[uuid.UUID], ReportingProvenanceClass, ResolvedTimezone]]:
        loc_stmt = select(Location).order_by(Location.name.asc(), Location.id.asc())
        if partnership_status is not None:
            loc_stmt = loc_stmt.where(Location.partnership_status == partnership_status)
        if publication_status is not None:
            loc_stmt = loc_stmt.where(Location.publication_status == publication_status)
        if data_provenance is not None:
            loc_stmt = loc_stmt.where(Location.data_provenance == data_provenance)
        locations = list((await self.session.execute(loc_stmt)).scalars().all())
        if not locations:
            return []

        loc_ids = [loc.id for loc in locations]
        svc_rows = (
            await self.session.execute(
                select(Service.id, Service.location_id, Service.data_provenance).where(
                    Service.location_id.in_(loc_ids)
                )
            )
        ).all()
        svcs_by_loc: dict[uuid.UUID, list[tuple[uuid.UUID, str]]] = defaultdict(list)
        for sid, lid, prov in svc_rows:
            svcs_by_loc[lid].append((sid, prov))

        resolved_rows: list[
            tuple[Location, list[uuid.UUID], ReportingProvenanceClass, ResolvedTimezone]
        ] = []
        tz_cache: dict[str, ResolvedTimezone] = {}
        for loc in locations:
            s_list = svcs_by_loc.get(loc.id, [])
            p_class = _classify_provenance(loc.data_provenance, [p for _, p in s_list])
            raw_tz = loc.timezone or ""
            if raw_tz not in tz_cache:
                tz_cache[raw_tz] = await self._validate_pg_timezone(resolve_timezone(loc.timezone))
            resolved_rows.append((loc, [sid for sid, _ in s_list], p_class, tz_cache[raw_tz]))
        return resolved_rows

    def _admin_window_meta(
        self,
        *,
        start_date: date,
        end_date: date,
        include_simulated: bool,
        include_mixed_provenance: bool,
        now_utc: datetime,
    ) -> AdminAnalyticsWindowMeta:
        settings = get_settings()
        is_prod = settings.ENVIRONMENT == "production"
        note = (
            "Production telemetry environment."
            if is_prod
            else (
                f"Environment is '{settings.ENVIRONMENT}'. Non-simulated records in "
                "dev/test/staging/UAT environments must NOT be presented as verified "
                "real-world adoption."
            )
        )
        return AdminAnalyticsWindowMeta(
            start_date=start_date,
            end_date=end_date,
            inclusive_days=(end_date - start_date).days + 1,
            include_simulated=include_simulated,
            include_mixed_provenance=include_mixed_provenance,
            generated_at=now_utc,
            environment=settings.ENVIRONMENT,
            is_production_telemetry=is_prod,
            telemetry_classification_note=note,
        )

    def _group_services_by_tz(
        self,
        rows: list[tuple[Location, list[uuid.UUID], ReportingProvenanceClass, ResolvedTimezone]],
        start_date: date | None,
        end_date: date | None,
        now_utc: datetime,
    ) -> dict[str, tuple[ResolvedDateWindow, list[uuid.UUID]]]:
        """Groups service IDs by validated facility timezone with per-tz bounds.

        When both `start_date` and `end_date` are None (default trailing window), each
        timezone resolves its own facility-local trailing window relative to `now_utc`
        so recent post-midnight sessions in eastern timezones (e.g., Asia/Kolkata) are
        never dropped and western timezones never shift into tomorrow locally.
        """
        svcs_by_tz: dict[str, tuple[ResolvedDateWindow, list[uuid.UUID]]] = {}
        for _loc, sids, _pc, tz in rows:
            if not sids:
                continue
            if tz.resolved_name not in svcs_by_tz:
                fw = resolve_date_window(start_date, end_date, tz, now_utc)
                svcs_by_tz[tz.resolved_name] = (fw, [])
            svcs_by_tz[tz.resolved_name][1].extend(sids)
        return svcs_by_tz

    _ALLOWED_TZ_COLS = frozenset({"qs.checked_in_at", "qs.completed_at"})
    _ALLOWED_SVC_COLS = frozenset({"qs.service_id"})
    _ALLOWED_TZ_PREFIXES = frozenset({"leg", "cmp", "fleg", "fcmp", "tz"})
    _ALLOWED_TZ_DATE_COLS = frozenset({"issued_date", "qs.issued_date"})
    _ALLOWED_TZ_DATE_SVC_COLS = frozenset({"service_id", "qs.service_id"})
    _ALLOWED_TZ_DATE_PREFIXES = frozenset({"inc", "finc"})

    def _build_tz_date_or_predicate(
        self,
        svcs_by_tz: dict[str, tuple[ResolvedDateWindow, list[uuid.UUID]]],
        col_name: str,
        svc_col: str = "qs.service_id",
        prefix: str = "inc",
    ) -> tuple[str, dict[str, Any], list[Any]]:
        """Builds an allowlisted inclusive facility-local calendar-date OR predicate."""
        if col_name not in self._ALLOWED_TZ_DATE_COLS:
            raise ValueError(f"Disallowed date column: {col_name}")
        if svc_col not in self._ALLOWED_TZ_DATE_SVC_COLS:
            raise ValueError(f"Disallowed service column: {svc_col}")
        if prefix not in self._ALLOWED_TZ_DATE_PREFIXES:
            raise ValueError(f"Disallowed parameter prefix: {prefix}")
        clauses: list[str] = []
        params: dict[str, Any] = {}
        bindparams: list[Any] = []
        for idx, (fw, sids) in enumerate(svcs_by_tz.values()):
            skey = f"{prefix}_sids_{idx}"
            dkey1 = f"{prefix}_d1_{idx}"
            dkey2 = f"{prefix}_d2_{idx}"
            clauses.append(
                f"({svc_col} = ANY(:{skey}) AND {col_name} >= :{dkey1} AND {col_name} <= :{dkey2})"
            )
            params[skey] = sids
            params[dkey1] = fw.start_date
            params[dkey2] = fw.end_date
            bindparams.append(bindparam(skey))
        return " OR ".join(clauses), params, bindparams

    def _build_tz_or_predicate(
        self,
        svcs_by_tz: dict[str, tuple[ResolvedDateWindow, list[uuid.UUID]]],
        col_name: str,
        svc_col: str = "qs.service_id",
        prefix: str = "tz",
    ) -> tuple[str, dict[str, Any], list[Any]]:
        if col_name not in self._ALLOWED_TZ_COLS:
            raise ValueError(f"Disallowed timestamp column: {col_name}")
        if svc_col not in self._ALLOWED_SVC_COLS:
            raise ValueError(f"Disallowed service column: {svc_col}")
        if prefix not in self._ALLOWED_TZ_PREFIXES:
            raise ValueError(f"Disallowed parameter prefix: {prefix}")
        clauses: list[str] = []
        params: dict[str, Any] = {}
        bindparams: list[Any] = []
        for idx, (fw, sids) in enumerate(svcs_by_tz.values()):
            skey = f"{prefix}_sids_{idx}"
            ukey1 = f"{prefix}_u1_{idx}"
            ukey2 = f"{prefix}_u2_{idx}"
            clauses.append(
                f"({svc_col} = ANY(:{skey}) AND {col_name} >= :{ukey1} AND {col_name} < :{ukey2})"
            )
            params[skey] = sids
            params[ukey1] = fw.utc_start
            params[ukey2] = fw.utc_end_exclusive
            bindparams.append(bindparam(skey))
        return " OR ".join(clauses), params, bindparams

    async def _query_scoped_totals(
        self,
        rows: list[tuple[Location, list[uuid.UUID], ReportingProvenanceClass, ResolvedTimezone]],
        start_date: date | None,
        end_date: date | None,
        now_utc: datetime,
    ) -> tuple[
        IntakeCohortMetrics, CompletionActivityMetrics, CurrentOperationalSnapshot, int, int
    ]:
        """Computes isolated operational totals for one provenance bucket (multi-timezone safe)."""
        svc_ids = [sid for _, sids, _, _ in rows for sid in sids]
        svcs_by_tz = self._group_services_by_tz(rows, start_date, end_date, now_utc)

        intake_total = 0
        intake_comp = 0
        intake_canc = 0
        intake_ns = 0
        intake_inf = 0
        legacy_no_issued = 0

        if svcs_by_tz:
            inc_where, inc_params, inc_bps = self._build_tz_date_or_predicate(
                svcs_by_tz, "issued_date", svc_col="service_id", prefix="inc"
            )
            ir = (
                await self.session.execute(
                    # inc_where built from allowlisted identifiers and bound SQLAlchemy params.
                    text(
                        f"""
                        SELECT
                            COUNT(*) AS total_issued,
                            COUNT(*) FILTER (WHERE status = 'COMPLETED') AS completed_count,
                            COUNT(*) FILTER (WHERE status = 'CANCELLED') AS cancelled_count,
                            COUNT(*) FILTER (WHERE status = 'NO_SHOW') AS no_show_count,
                            COUNT(*) FILTER (
                                WHERE status IN ('WAITING', 'CALLED', 'IN_SERVICE')
                            ) AS in_flight_count
                        FROM queue_sessions
                        WHERE ({inc_where})
                        """  # nosec B608
                    ).bindparams(*inc_bps),
                    inc_params,
                )
            ).one()
            intake_total = int(ir.total_issued or 0)
            intake_comp = int(ir.completed_count or 0)
            intake_canc = int(ir.cancelled_count or 0)
            intake_ns = int(ir.no_show_count or 0)
            intake_inf = int(ir.in_flight_count or 0)

        if svcs_by_tz:
            leg_where, leg_params, leg_bps = self._build_tz_or_predicate(
                svcs_by_tz, "qs.checked_in_at", svc_col="qs.service_id", prefix="leg"
            )
            legacy_no_issued = int(
                (
                    await self.session.execute(
                        # leg_where built from allowlisted identifiers and bound SQLAlchemy params.
                        text(
                            f"""
                            SELECT COUNT(*)
                            FROM queue_sessions qs
                            WHERE qs.issued_date IS NULL
                              AND ({leg_where})
                            """  # nosec B608
                        ).bindparams(*leg_bps),
                        leg_params,
                    )
                ).scalar_one()
                or 0
            )

            where_or, params, bindparams = self._build_tz_or_predicate(
                svcs_by_tz, "qs.completed_at", svc_col="qs.service_id", prefix="cmp"
            )
            params["all_sids"] = svc_ids
            bindparams.append(bindparam("all_sids"))
            cr = (
                await self.session.execute(
                    # where_or built from allowlisted identifiers and bound SQLAlchemy params.
                    text(
                        f"""
                        WITH completed AS (
                            SELECT
                                qs.id,
                                qs.checked_in_at,
                                qs.service_started_at,
                                qs.completed_at
                            FROM queue_sessions qs
                            WHERE qs.status = 'COMPLETED'
                              AND qs.completed_at IS NOT NULL
                              AND ({where_or})
                        ),
                        called_agg AS (
                            SELECT
                                qe.queue_session_id,
                                MIN(qe.event_time) FILTER (
                                    WHERE qe.event_time >= c.checked_in_at
                                ) AS first_called_at,
                                COUNT(*) FILTER (
                                    WHERE qe.event_time < c.checked_in_at
                                ) AS invalid_called_count
                            FROM queue_events qe
                            JOIN completed c ON c.id = qe.queue_session_id
                            WHERE qe.event_type = 'CALLED'
                              AND qe.service_id = ANY(:all_sids)
                            GROUP BY qe.queue_session_id
                        ),
                        base AS (
                            SELECT
                                CASE
                                    WHEN c.checked_in_at IS NOT NULL
                                     AND c.service_started_at IS NOT NULL
                                    THEN EXTRACT(
                                        EPOCH FROM (c.service_started_at - c.checked_in_at)
                                    )
                                END AS wait_s,
                                CASE
                                    WHEN c.checked_in_at IS NOT NULL
                                     AND ca.first_called_at IS NOT NULL
                                    THEN EXTRACT(
                                        EPOCH FROM (ca.first_called_at - c.checked_in_at)
                                    )
                                END AS fc_s,
                                CASE
                                    WHEN c.service_started_at IS NOT NULL
                                     AND c.completed_at IS NOT NULL
                                    THEN EXTRACT(
                                        EPOCH FROM (c.completed_at - c.service_started_at)
                                    )
                                END AS dur_s,
                                COALESCE(ca.invalid_called_count, 0) AS invalid_called_count,
                                (c.checked_in_at IS NULL OR c.service_started_at IS NULL)
                                    AS wait_missing,
                                (ca.first_called_at IS NULL) AS fc_missing,
                                (c.service_started_at IS NULL OR c.completed_at IS NULL)
                                    AS dur_missing
                            FROM completed c
                            LEFT JOIN called_agg ca ON ca.queue_session_id = c.id
                        )
                        SELECT
                            COUNT(*) AS completed_sessions,
                            COUNT(*) FILTER (WHERE wait_s >= 0) AS wait_n,
                            AVG(wait_s) FILTER (WHERE wait_s >= 0) AS wait_avg,
                            percentile_cont(0.5) WITHIN GROUP (ORDER BY wait_s)
                                FILTER (WHERE wait_s >= 0) AS wait_p50,
                            percentile_cont(0.95) WITHIN GROUP (ORDER BY wait_s)
                                FILTER (WHERE wait_s >= 0) AS wait_p95,
                            MIN(wait_s) FILTER (WHERE wait_s >= 0) AS wait_min,
                            MAX(wait_s) FILTER (WHERE wait_s >= 0) AS wait_max,
                            COUNT(*) FILTER (WHERE wait_missing) AS wait_excl_missing,
                            COUNT(*) FILTER (WHERE NOT wait_missing AND wait_s < 0)
                                AS wait_excl_neg,

                            COUNT(*) FILTER (WHERE fc_s >= 0) AS fc_n,
                            AVG(fc_s) FILTER (WHERE fc_s >= 0) AS fc_avg,
                            percentile_cont(0.5) WITHIN GROUP (ORDER BY fc_s)
                                FILTER (WHERE fc_s >= 0) AS fc_p50,
                            percentile_cont(0.95) WITHIN GROUP (ORDER BY fc_s)
                                FILTER (WHERE fc_s >= 0) AS fc_p95,
                            MIN(fc_s) FILTER (WHERE fc_s >= 0) AS fc_min,
                            MAX(fc_s) FILTER (WHERE fc_s >= 0) AS fc_max,
                            COUNT(*) FILTER (WHERE fc_missing AND invalid_called_count = 0)
                                AS fc_excl_missing,
                            COUNT(*) FILTER (WHERE fc_missing AND invalid_called_count > 0)
                                AS fc_excl_neg,
                            COALESCE(SUM(invalid_called_count), 0) AS invalid_called_ts,
                            COUNT(*) FILTER (WHERE fc_missing) AS missing_fc_events,

                            COUNT(*) FILTER (WHERE dur_s >= 0) AS dur_n,
                            AVG(dur_s) FILTER (WHERE dur_s >= 0) AS dur_avg,
                            percentile_cont(0.5) WITHIN GROUP (ORDER BY dur_s)
                                FILTER (WHERE dur_s >= 0) AS dur_p50,
                            percentile_cont(0.95) WITHIN GROUP (ORDER BY dur_s)
                                FILTER (WHERE dur_s >= 0) AS dur_p95,
                            MIN(dur_s) FILTER (WHERE dur_s >= 0) AS dur_min,
                            MAX(dur_s) FILTER (WHERE dur_s >= 0) AS dur_max,
                            COUNT(*) FILTER (WHERE dur_missing) AS dur_excl_missing,
                            COUNT(*) FILTER (WHERE NOT dur_missing AND dur_s < 0)
                                AS dur_excl_neg
                        FROM base
                        """  # nosec B608
                    ).bindparams(*bindparams),
                    params,
                )
            ).one()
            c_cnt = int(cr.completed_sessions or 0)
            wait_stats = _build_metric_stats(
                "total_queue_wait",
                cohort_size=c_cnt,
                sample_count=int(cr.wait_n or 0),
                avg_s=cr.wait_avg,
                median_s=cr.wait_p50,
                p95_s=cr.wait_p95,
                min_s=cr.wait_min,
                max_s=cr.wait_max,
                excluded_missing=int(cr.wait_excl_missing or 0),
                excluded_negative=int(cr.wait_excl_neg or 0),
            )
            fc_stats = _build_metric_stats(
                "first_call_wait",
                cohort_size=c_cnt,
                sample_count=int(cr.fc_n or 0),
                avg_s=cr.fc_avg,
                median_s=cr.fc_p50,
                p95_s=cr.fc_p95,
                min_s=cr.fc_min,
                max_s=cr.fc_max,
                excluded_missing=int(cr.fc_excl_missing or 0),
                excluded_negative=int(cr.fc_excl_neg or 0),
            )
            dur_stats = _build_metric_stats(
                "service_duration",
                cohort_size=c_cnt,
                sample_count=int(cr.dur_n or 0),
                avg_s=cr.dur_avg,
                median_s=cr.dur_p50,
                p95_s=cr.dur_p95,
                min_s=cr.dur_min,
                max_s=cr.dur_max,
                excluded_missing=int(cr.dur_excl_missing or 0),
                excluded_negative=int(cr.dur_excl_neg or 0),
            )
            inv_fc = int(cr.invalid_called_ts or 0)
            miss_fc = int(cr.missing_fc_events or 0)
        else:
            c_cnt = 0
            wait_stats = _build_metric_stats(
                "total_queue_wait",
                cohort_size=0,
                sample_count=0,
                avg_s=None,
                median_s=None,
                p95_s=None,
                min_s=None,
                max_s=None,
                excluded_missing=0,
                excluded_negative=0,
            )
            fc_stats = wait_stats.model_copy(update={"metric_name": "first_call_wait"})
            dur_stats = wait_stats.model_copy(update={"metric_name": "service_duration"})
            inv_fc = 0
            miss_fc = 0

        snapshot = await self._query_snapshot(svc_ids, now_utc)
        intake = IntakeCohortMetrics(
            total_issued=intake_total,
            completed_count=intake_comp,
            cancelled_count=intake_canc,
            no_show_count=intake_ns,
            in_flight_count=intake_inf,
            terminal_outcome_count=intake_comp + intake_canc + intake_ns,
            completion_rate=_build_completion_rate(intake_comp, intake_canc, intake_ns, intake_inf),
            legacy_without_issued_date_in_window=legacy_no_issued,
        )
        completion = CompletionActivityMetrics(
            completed_sessions=c_cnt,
            total_queue_wait=wait_stats,
            first_call_wait=fc_stats,
            service_duration=dur_stats,
        )
        return intake, completion, snapshot, inv_fc, miss_fc

    async def get_admin_analytics_overview(
        self,
        *,
        start_date: date | None = None,
        end_date: date | None = None,
        include_simulated: bool = False,
        include_mixed_provenance: bool = False,
    ) -> AdminAnalyticsOverviewResponse:
        """Cross-facility overview keeping non-simulated operational totals strictly isolated."""
        now_utc = datetime.now(UTC)
        utc_win = resolve_date_window(start_date, end_date, resolve_timezone("UTC"), now_utc)
        all_rows = await self._load_facilities_with_provenance()

        non_sim_rows = [r for r in all_rows if r[2] == ReportingProvenanceClass.NON_SIMULATED]
        mixed_rows = [r for r in all_rows if r[2] == ReportingProvenanceClass.MIXED_PROVENANCE]
        sim_rows = [r for r in all_rows if r[2] == ReportingProvenanceClass.FULLY_SIMULATED_FIXTURE]

        allowed_classes = {ReportingProvenanceClass.NON_SIMULATED}
        if include_mixed_provenance:
            allowed_classes.add(ReportingProvenanceClass.MIXED_PROVENANCE)
        if include_simulated:
            allowed_classes.add(ReportingProvenanceClass.FULLY_SIMULATED_FIXTURE)

        posture_locs = [row[0] for row in all_rows if row[2] in allowed_classes]
        tz_fallback_cnt = sum(
            1 for _, _, pc, tz in all_rows if pc in allowed_classes and tz.fallback_applied
        )

        posture = AdminDirectoryPosture(
            total_facilities_in_scope=len(posture_locs),
            published_listings=sum(
                1
                for loc in posture_locs
                if loc.publication_status == PublicationStatus.PUBLISHED and not loc.is_archived
            ),
            draft_listings=sum(
                1 for loc in posture_locs if loc.publication_status == PublicationStatus.DRAFT
            ),
            archived_listings=sum(
                1
                for loc in posture_locs
                if loc.is_archived or loc.publication_status == PublicationStatus.ARCHIVED
            ),
            active_partners=sum(
                1
                for loc in posture_locs
                if loc.partnership_status == PartnershipStatus.ACTIVE_PARTNER
            ),
            onboarding_partners=sum(
                1 for loc in posture_locs if loc.partnership_status == PartnershipStatus.ONBOARDING
            ),
            partner_requested=sum(
                1
                for loc in posture_locs
                if loc.partnership_status == PartnershipStatus.PARTNER_REQUESTED
            ),
            suspended_partners=sum(
                1 for loc in posture_locs if loc.partnership_status == PartnershipStatus.SUSPENDED
            ),
            unpartnered_facilities=sum(
                1 for loc in posture_locs if loc.partnership_status == PartnershipStatus.UNPARTNERED
            ),
            verified_listings=sum(
                1 for loc in posture_locs if loc.verification_status == VerificationStatus.VERIFIED
            ),
        )

        # Top-level operational totals ALWAYS reflect strictly NON_SIMULATED facilities ONLY.
        # When both start_date and end_date are omitted, pass (None, None) so each facility
        # evaluates its own trailing 7-day facility-local calendar window rather than
        # reinterpreting UTC calendar dates in the facility's timezone.
        use_per_tz_default = start_date is None and end_date is None
        eff_start = None if use_per_tz_default else utc_win.start_date
        eff_end = None if use_per_tz_default else utc_win.end_date

        intake, completion, snapshot, inv_fc, miss_fc = await self._query_scoped_totals(
            non_sim_rows, eff_start, eff_end, now_utc
        )

        simulated_totals: ProvenanceScopedTotals | None = None
        if include_simulated:
            s_in, s_comp, s_snap, _, _ = await self._query_scoped_totals(
                sim_rows, eff_start, eff_end, now_utc
            )
            simulated_totals = ProvenanceScopedTotals(
                provenance_classification=ReportingProvenanceClass.FULLY_SIMULATED_FIXTURE,
                facility_count=len(sim_rows),
                intake_cohort=s_in,
                completion_activity=s_comp,
                current_snapshot=s_snap,
            )

        mixed_totals: ProvenanceScopedTotals | None = None
        if include_mixed_provenance:
            m_in, m_comp, m_snap, _, _ = await self._query_scoped_totals(
                mixed_rows, eff_start, eff_end, now_utc
            )
            mixed_totals = ProvenanceScopedTotals(
                provenance_classification=ReportingProvenanceClass.MIXED_PROVENANCE,
                facility_count=len(mixed_rows),
                intake_cohort=m_in,
                completion_activity=m_comp,
                current_snapshot=m_snap,
            )

        win_meta = self._admin_window_meta(
            start_date=utc_win.start_date,
            end_date=utc_win.end_date,
            include_simulated=include_simulated,
            include_mixed_provenance=include_mixed_provenance,
            now_utc=now_utc,
        )
        missing_ts = (
            completion.total_queue_wait.excluded_missing_count
            + completion.service_duration.excluded_missing_count
        )
        neg_dur = (
            completion.total_queue_wait.excluded_negative_count
            + completion.first_call_wait.excluded_negative_count
            + completion.service_duration.excluded_negative_count
        )
        warnings: list[DataQualityWarning] = []
        if use_per_tz_default:
            scoped_for_tz = [r for r in all_rows if r[2] in allowed_classes]
            tz_offset_fac_cnt = sum(
                1
                for _, _, _, tz in scoped_for_tz
                if now_utc.astimezone(tz.tzinfo).date() != utc_win.end_date
            )
            if tz_offset_fac_cnt > 0:
                warnings.append(
                    DataQualityWarning(
                        code="default_window_per_facility_local_date",
                        severity=WarningSeverity.INFO,
                        message=(
                            f"Default trailing 7-day window resolves in each facility's own local "
                            f"timezone; {tz_offset_fac_cnt} facility(ies) have a local date "
                            f"different from the UTC reference date "
                            f"({utc_win.end_date.isoformat()})."
                        ),
                        count=tz_offset_fac_cnt,
                    )
                )
        if tz_fallback_cnt > 0:
            warnings.append(
                DataQualityWarning(
                    code="facilities_with_invalid_timezone",
                    severity=WarningSeverity.WARNING,
                    message=(
                        f"{tz_fallback_cnt} facility(ies) have invalid timezone values and "
                        "fell back explicitly to UTC."
                    ),
                    count=tz_fallback_cnt,
                )
            )
        if not win_meta.is_production_telemetry:
            warnings.append(
                DataQualityWarning(
                    code="non_production_environment",
                    severity=WarningSeverity.INFO,
                    message=win_meta.telemetry_classification_note,
                )
            )
        if include_simulated and sim_rows:
            warnings.append(
                DataQualityWarning(
                    code="simulated_totals_isolated",
                    severity=WarningSeverity.INFO,
                    message=(
                        f"{len(sim_rows)} fully simulated fixture facility(ies) are reported "
                        "separately in simulated_totals and excluded from non-simulated totals."
                    ),
                    count=len(sim_rows),
                )
            )
        if include_mixed_provenance and mixed_rows:
            warnings.append(
                DataQualityWarning(
                    code="mixed_provenance_totals_isolated",
                    severity=WarningSeverity.WARNING,
                    message=(
                        f"{len(mixed_rows)} mixed-provenance facility(ies) are reported "
                        "separately in mixed_provenance_totals and excluded from "
                        "non-simulated totals."
                    ),
                    count=len(mixed_rows),
                )
            )
        if intake.legacy_without_issued_date_in_window > 0:
            warnings.append(
                DataQualityWarning(
                    code="legacy_sessions_without_issued_date",
                    severity=WarningSeverity.WARNING,
                    message=(
                        f"{intake.legacy_without_issued_date_in_window} non-simulated session(s) "
                        "lack issued_date and are excluded from intake-cohort totals."
                    ),
                    count=intake.legacy_without_issued_date_in_window,
                )
            )

        return AdminAnalyticsOverviewResponse(
            window=win_meta,
            provenance_summary=AdminProvenanceBreakdown(
                non_simulated_facilities=len(non_sim_rows),
                mixed_provenance_facilities=len(mixed_rows),
                fully_simulated_facilities=len(sim_rows),
            ),
            directory_posture=posture,
            operational_totals_scope=ReportingProvenanceClass.NON_SIMULATED,
            intake_cohort=intake,
            completion_activity=completion,
            current_snapshot=snapshot,
            simulated_totals=simulated_totals,
            mixed_provenance_totals=mixed_totals,
            facilities_with_timezone_fallback=tz_fallback_cnt,
            data_quality=ReportDataQuality(
                legacy_sessions_without_issued_date=intake.legacy_without_issued_date_in_window,
                missing_timestamp_anomalies=missing_ts,
                negative_duration_anomalies=neg_dur,
                invalid_called_event_timestamps=inv_fc,
                missing_first_call_events=miss_fc,
                duplicate_terminal_events_detected=0,
                conflicting_terminal_events_detected=0,
                duplicate_start_events_detected=0,
                duplicate_handoff_events_detected=0,
                unknown_completion_counter_count=0,
                warnings=warnings,
            ),
            metric_limitations=list(METRIC_LIMITATIONS),
        )

    async def get_admin_analytics_facilities(
        self,
        *,
        start_date: date | None = None,
        end_date: date | None = None,
        include_simulated: bool = False,
        include_mixed_provenance: bool = False,
        partnership_status: PartnershipStatus | None = None,
        publication_status: PublicationStatus | None = None,
        data_provenance: DataProvenance | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> AdminAnalyticsFacilitiesResponse:
        """Batched per-facility analytics (constant query count) honoring per-facility timezones."""
        now_utc = datetime.now(UTC)
        utc_win = resolve_date_window(start_date, end_date, resolve_timezone("UTC"), now_utc)
        all_rows = await self._load_facilities_with_provenance(
            partnership_status=partnership_status,
            publication_status=publication_status,
            data_provenance=data_provenance,
        )
        allowed_classes = {ReportingProvenanceClass.NON_SIMULATED}
        if include_mixed_provenance:
            allowed_classes.add(ReportingProvenanceClass.MIXED_PROVENANCE)
        if include_simulated:
            allowed_classes.add(ReportingProvenanceClass.FULLY_SIMULATED_FIXTURE)

        filtered = [r for r in all_rows if r[2] in allowed_classes]
        total = len(filtered)
        page_rows = filtered[offset : offset + limit]

        page_svc_ids = [sid for _, sids, _, _ in page_rows for sid in sids]
        svc_to_loc = {sid: loc.id for loc, sids, _, _ in page_rows for sid in sids}
        use_per_tz_default = start_date is None and end_date is None
        eff_start = None if use_per_tz_default else utc_win.start_date
        eff_end = None if use_per_tz_default else utc_win.end_date
        svcs_by_tz = self._group_services_by_tz(page_rows, eff_start, eff_end, now_utc)

        intake_by_loc: dict[uuid.UUID, Any] = {}
        legacy_by_loc: dict[uuid.UUID, int] = {}
        comp_by_loc: dict[uuid.UUID, Any] = {}
        live_by_loc: dict[uuid.UUID, dict[str, int]] = defaultdict(lambda: defaultdict(int))
        cnt_by_loc: dict[uuid.UUID, dict[str, int]] = defaultdict(lambda: defaultdict(int))
        staffed_by_loc: dict[uuid.UUID, int] = defaultdict(int)

        if svcs_by_tz:
            # 1. Batched intake cohort (GROUP BY location_id, per-facility local date bounds).
            inc_where, inc_params, inc_bps = self._build_tz_date_or_predicate(
                svcs_by_tz, "qs.issued_date", svc_col="qs.service_id", prefix="finc"
            )
            for r in (
                await self.session.execute(
                    # inc_where built from allowlisted identifiers and bound SQLAlchemy params.
                    text(
                        f"""
                        SELECT
                            s.location_id,
                            COUNT(*) AS total_issued,
                            COUNT(*) FILTER (WHERE qs.status = 'COMPLETED') AS completed_count,
                            COUNT(*) FILTER (WHERE qs.status = 'CANCELLED') AS cancelled_count,
                            COUNT(*) FILTER (WHERE qs.status = 'NO_SHOW') AS no_show_count,
                            COUNT(*) FILTER (
                                WHERE qs.status IN ('WAITING', 'CALLED', 'IN_SERVICE')
                            ) AS in_flight_count
                        FROM queue_sessions qs
                        JOIN services s ON s.id = qs.service_id
                        WHERE ({inc_where})
                        GROUP BY s.location_id
                        """  # nosec B608
                    ).bindparams(*inc_bps),
                    inc_params,
                )
            ).all():
                intake_by_loc[r.location_id] = r

            # 2. Batched legacy null-issued_date counts using per-facility timezone bounds.
            leg_where, leg_params, leg_bps = self._build_tz_or_predicate(
                svcs_by_tz, "qs.checked_in_at", svc_col="qs.service_id", prefix="fleg"
            )
            for r in (
                await self.session.execute(
                    # leg_where built from allowlisted identifiers and bound SQLAlchemy params.
                    text(
                        f"""
                        SELECT s.location_id, COUNT(*) AS cnt
                        FROM queue_sessions qs
                        JOIN services s ON s.id = qs.service_id
                        WHERE qs.issued_date IS NULL
                          AND ({leg_where})
                        GROUP BY s.location_id
                        """  # nosec B608
                    ).bindparams(*leg_bps),
                    leg_params,
                )
            ).all():
                legacy_by_loc[r.location_id] = int(r.cnt or 0)

            # 3. Batched completion activity (GROUP BY location_id, per-facility tz bounds).
            cmp_where, cmp_params, cmp_bps = self._build_tz_or_predicate(
                svcs_by_tz, "qs.completed_at", svc_col="qs.service_id", prefix="fcmp"
            )
            cmp_params["page_sids"] = page_svc_ids
            cmp_bps.append(bindparam("page_sids"))
            for r in (
                await self.session.execute(
                    # cmp_where built from allowlisted identifiers and bound SQLAlchemy params.
                    text(
                        f"""
                        WITH completed AS (
                            SELECT
                                qs.id,
                                s.location_id,
                                qs.checked_in_at,
                                qs.service_started_at,
                                qs.completed_at
                            FROM queue_sessions qs
                            JOIN services s ON s.id = qs.service_id
                            WHERE qs.status = 'COMPLETED'
                              AND qs.completed_at IS NOT NULL
                              AND ({cmp_where})
                        ),
                        called_agg AS (
                            SELECT
                                qe.queue_session_id,
                                MIN(qe.event_time) FILTER (
                                    WHERE qe.event_time >= c.checked_in_at
                                ) AS first_called_at,
                                COUNT(*) FILTER (
                                    WHERE qe.event_time < c.checked_in_at
                                ) AS invalid_called_count
                            FROM queue_events qe
                            JOIN completed c ON c.id = qe.queue_session_id
                            WHERE qe.event_type = 'CALLED'
                              AND qe.service_id = ANY(:page_sids)
                            GROUP BY qe.queue_session_id
                        ),
                        base AS (
                            SELECT
                                c.location_id,
                                CASE
                                    WHEN c.checked_in_at IS NOT NULL
                                     AND c.service_started_at IS NOT NULL
                                    THEN EXTRACT(
                                        EPOCH FROM (c.service_started_at - c.checked_in_at)
                                    )
                                END AS wait_s,
                                CASE
                                    WHEN c.checked_in_at IS NOT NULL
                                     AND ca.first_called_at IS NOT NULL
                                    THEN EXTRACT(
                                        EPOCH FROM (ca.first_called_at - c.checked_in_at)
                                    )
                                END AS fc_s,
                                CASE
                                    WHEN c.service_started_at IS NOT NULL
                                     AND c.completed_at IS NOT NULL
                                    THEN EXTRACT(
                                        EPOCH FROM (c.completed_at - c.service_started_at)
                                    )
                                END AS dur_s,
                                COALESCE(ca.invalid_called_count, 0) AS invalid_called_count,
                                (c.checked_in_at IS NULL OR c.service_started_at IS NULL)
                                    AS wait_missing,
                                (ca.first_called_at IS NULL) AS fc_missing,
                                (c.service_started_at IS NULL OR c.completed_at IS NULL)
                                    AS dur_missing
                            FROM completed c
                            LEFT JOIN called_agg ca ON ca.queue_session_id = c.id
                        )
                        SELECT
                            location_id,
                            COUNT(*) AS completed_sessions,
                            COUNT(*) FILTER (WHERE wait_s >= 0) AS wait_n,
                            AVG(wait_s) FILTER (WHERE wait_s >= 0) AS wait_avg,
                            percentile_cont(0.5) WITHIN GROUP (ORDER BY wait_s)
                                FILTER (WHERE wait_s >= 0) AS wait_p50,
                            percentile_cont(0.95) WITHIN GROUP (ORDER BY wait_s)
                                FILTER (WHERE wait_s >= 0) AS wait_p95,
                            MIN(wait_s) FILTER (WHERE wait_s >= 0) AS wait_min,
                            MAX(wait_s) FILTER (WHERE wait_s >= 0) AS wait_max,
                            COUNT(*) FILTER (WHERE wait_missing) AS wait_excl_missing,
                            COUNT(*) FILTER (WHERE NOT wait_missing AND wait_s < 0)
                                AS wait_excl_neg,

                            COUNT(*) FILTER (WHERE fc_s >= 0) AS fc_n,
                            AVG(fc_s) FILTER (WHERE fc_s >= 0) AS fc_avg,
                            percentile_cont(0.5) WITHIN GROUP (ORDER BY fc_s)
                                FILTER (WHERE fc_s >= 0) AS fc_p50,
                            percentile_cont(0.95) WITHIN GROUP (ORDER BY fc_s)
                                FILTER (WHERE fc_s >= 0) AS fc_p95,
                            MIN(fc_s) FILTER (WHERE fc_s >= 0) AS fc_min,
                            MAX(fc_s) FILTER (WHERE fc_s >= 0) AS fc_max,
                            COUNT(*) FILTER (WHERE fc_missing AND invalid_called_count = 0)
                                AS fc_excl_missing,
                            COUNT(*) FILTER (WHERE fc_missing AND invalid_called_count > 0)
                                AS fc_excl_neg,
                            COALESCE(SUM(invalid_called_count), 0) AS invalid_called_ts,
                            COUNT(*) FILTER (WHERE fc_missing) AS missing_fc_events,

                            COUNT(*) FILTER (WHERE dur_s >= 0) AS dur_n,
                            AVG(dur_s) FILTER (WHERE dur_s >= 0) AS dur_avg,
                            percentile_cont(0.5) WITHIN GROUP (ORDER BY dur_s)
                                FILTER (WHERE dur_s >= 0) AS dur_p50,
                            percentile_cont(0.95) WITHIN GROUP (ORDER BY dur_s)
                                FILTER (WHERE dur_s >= 0) AS dur_p95,
                            MIN(dur_s) FILTER (WHERE dur_s >= 0) AS dur_min,
                            MAX(dur_s) FILTER (WHERE dur_s >= 0) AS dur_max,
                            COUNT(*) FILTER (WHERE dur_missing) AS dur_excl_missing,
                            COUNT(*) FILTER (WHERE NOT dur_missing AND dur_s < 0)
                                AS dur_excl_neg
                        FROM base
                        GROUP BY location_id
                        """  # nosec B608
                    ).bindparams(*cmp_bps),
                    cmp_params,
                )
            ).all():
                comp_by_loc[r.location_id] = r

            # 4. Batched live queue snapshot (GROUP BY location_id, status).
            for lid, st, cnt in (
                await self.session.execute(
                    select(Service.location_id, QueueSession.status, func.count(QueueSession.id))
                    .join(Service, Service.id == QueueSession.service_id)
                    .where(
                        QueueSession.service_id.in_(page_svc_ids),
                        QueueSession.status.in_(
                            (
                                QueueSessionStatus.WAITING,
                                QueueSessionStatus.CALLED,
                                QueueSessionStatus.IN_SERVICE,
                            )
                        ),
                    )
                    .group_by(Service.location_id, QueueSession.status)
                )
            ).all():
                live_by_loc[lid][st] = int(cnt)

            # 5. Batched counter status counts (GROUP BY location_id, status).
            for lid, st, cnt in (
                await self.session.execute(
                    select(Service.location_id, Counter.status, func.count(Counter.id))
                    .join(Service, Service.id == Counter.service_id)
                    .where(Counter.service_id.in_(page_svc_ids))
                    .group_by(Service.location_id, Counter.status)
                )
            ).all():
                cnt_by_loc[lid][st] = int(cnt)

            # 6. Batched staffed active counter counts rolled up to location_id.
            staffed_svc_map = await self._query_staffed_active_counters_by_service(page_svc_ids)
            for sid, scnt in staffed_svc_map.items():
                lid = svc_to_loc.get(sid)
                if lid is not None:
                    staffed_by_loc[lid] += scnt

        items: list[AdminFacilityAnalyticsItem] = []
        tz_fallback_cnt = 0
        tot_legacy = 0
        tot_missing = 0
        tot_neg = 0
        tot_inv_fc = 0
        tot_miss_fc = 0

        for loc, _sids, p_class, tz in page_rows:
            if tz.fallback_applied:
                tz_fallback_cnt += 1
            ir = intake_by_loc.get(loc.id)
            i_issued = int(ir.total_issued) if ir else 0
            i_comp = int(ir.completed_count) if ir else 0
            i_canc = int(ir.cancelled_count) if ir else 0
            i_ns = int(ir.no_show_count) if ir else 0
            i_inf = int(ir.in_flight_count) if ir else 0
            leg = legacy_by_loc.get(loc.id, 0)
            tot_legacy += leg

            cr = comp_by_loc.get(loc.id)
            c_cnt = int(cr.completed_sessions) if cr else 0
            w_stats = _build_metric_stats(
                "total_queue_wait",
                cohort_size=c_cnt,
                sample_count=int(cr.wait_n) if cr else 0,
                avg_s=cr.wait_avg if cr else None,
                median_s=cr.wait_p50 if cr else None,
                p95_s=cr.wait_p95 if cr else None,
                min_s=cr.wait_min if cr else None,
                max_s=cr.wait_max if cr else None,
                excluded_missing=int(cr.wait_excl_missing) if cr else 0,
                excluded_negative=int(cr.wait_excl_neg) if cr else 0,
            )
            f_stats = _build_metric_stats(
                "first_call_wait",
                cohort_size=c_cnt,
                sample_count=int(cr.fc_n) if cr else 0,
                avg_s=cr.fc_avg if cr else None,
                median_s=cr.fc_p50 if cr else None,
                p95_s=cr.fc_p95 if cr else None,
                min_s=cr.fc_min if cr else None,
                max_s=cr.fc_max if cr else None,
                excluded_missing=int(cr.fc_excl_missing) if cr else 0,
                excluded_negative=int(cr.fc_excl_neg) if cr else 0,
            )
            d_stats = _build_metric_stats(
                "service_duration",
                cohort_size=c_cnt,
                sample_count=int(cr.dur_n) if cr else 0,
                avg_s=cr.dur_avg if cr else None,
                median_s=cr.dur_p50 if cr else None,
                p95_s=cr.dur_p95 if cr else None,
                min_s=cr.dur_min if cr else None,
                max_s=cr.dur_max if cr else None,
                excluded_missing=int(cr.dur_excl_missing) if cr else 0,
                excluded_negative=int(cr.dur_excl_neg) if cr else 0,
            )
            tot_missing += w_stats.excluded_missing_count + d_stats.excluded_missing_count
            tot_neg += (
                w_stats.excluded_negative_count
                + f_stats.excluded_negative_count
                + d_stats.excluded_negative_count
            )
            if cr:
                tot_inv_fc += int(cr.invalid_called_ts or 0)
                tot_miss_fc += int(cr.missing_fc_events or 0)

            active_now = cnt_by_loc[loc.id].get(CounterStatus.ACTIVE, 0)
            staffed_now = staffed_by_loc.get(loc.id, 0)
            items.append(
                AdminFacilityAnalyticsItem(
                    facility_id=loc.id,
                    slug=loc.slug,
                    name=loc.name,
                    city=loc.city,
                    state=loc.state,
                    configured_timezone=tz.configured,
                    resolved_timezone=tz.resolved_name,
                    timezone_fallback_applied=tz.fallback_applied,
                    data_provenance=loc.data_provenance,
                    provenance_classification=p_class,
                    partnership_status=loc.partnership_status,
                    publication_status=loc.publication_status,
                    verification_status=loc.verification_status,
                    intake_issued_count=i_issued,
                    intake_completed_count=i_comp,
                    intake_in_flight_count=i_inf,
                    intake_completion_rate=_build_completion_rate(i_comp, i_canc, i_ns, i_inf),
                    completed_activity_count=c_cnt,
                    total_queue_wait=w_stats,
                    first_call_wait=f_stats,
                    service_duration=d_stats,
                    waiting_now=live_by_loc[loc.id].get(QueueSessionStatus.WAITING, 0),
                    in_service_now=live_by_loc[loc.id].get(QueueSessionStatus.IN_SERVICE, 0),
                    active_counters_now=active_now,
                    staffed_active_counters_now=staffed_now,
                    unstaffed_active_counters_now=max(0, active_now - staffed_now),
                    total_counters=sum(cnt_by_loc[loc.id].values()),
                )
            )

        win_meta = self._admin_window_meta(
            start_date=utc_win.start_date,
            end_date=utc_win.end_date,
            include_simulated=include_simulated,
            include_mixed_provenance=include_mixed_provenance,
            now_utc=now_utc,
        )
        warnings: list[DataQualityWarning] = []
        if use_per_tz_default:
            tz_offset_fac_cnt = sum(
                1
                for _, _, _, tz in page_rows
                if now_utc.astimezone(tz.tzinfo).date() != utc_win.end_date
            )
            if tz_offset_fac_cnt > 0:
                warnings.append(
                    DataQualityWarning(
                        code="default_window_per_facility_local_date",
                        severity=WarningSeverity.INFO,
                        message=(
                            f"Default trailing 7-day window resolves in each facility's own local "
                            f"timezone; {tz_offset_fac_cnt} facility(ies) on this page have a "
                            f"local date different from the UTC reference date "
                            f"({utc_win.end_date.isoformat()})."
                        ),
                        count=tz_offset_fac_cnt,
                    )
                )
        if tz_fallback_cnt > 0:
            warnings.append(
                DataQualityWarning(
                    code="facilities_with_invalid_timezone",
                    severity=WarningSeverity.WARNING,
                    message=(
                        f"{tz_fallback_cnt} facility(ies) on this page fell back to UTC "
                        "due to invalid timezone configuration."
                    ),
                    count=tz_fallback_cnt,
                )
            )
        if not win_meta.is_production_telemetry:
            warnings.append(
                DataQualityWarning(
                    code="non_production_environment",
                    severity=WarningSeverity.INFO,
                    message=win_meta.telemetry_classification_note,
                )
            )

        return AdminAnalyticsFacilitiesResponse(
            window=win_meta,
            items=items,
            total=total,
            limit=limit,
            offset=offset,
            data_quality=ReportDataQuality(
                legacy_sessions_without_issued_date=tot_legacy,
                missing_timestamp_anomalies=tot_missing,
                negative_duration_anomalies=tot_neg,
                invalid_called_event_timestamps=tot_inv_fc,
                missing_first_call_events=tot_miss_fc,
                duplicate_terminal_events_detected=0,
                conflicting_terminal_events_detected=0,
                duplicate_start_events_detected=0,
                duplicate_handoff_events_detected=0,
                unknown_completion_counter_count=0,
                warnings=warnings,
            ),
        )
