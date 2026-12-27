"""Typed Pydantic response schemas for operational reporting and admin analytics (Phase 2F.2)."""

import uuid
from datetime import date, datetime
from enum import StrEnum

from pydantic import BaseModel, Field

LOW_SAMPLE_THRESHOLD = 5
MAX_REPORT_WINDOW_DAYS = 93
DEFAULT_REPORT_WINDOW_DAYS = 7


class ObservationStatus(StrEnum):
    """Explicit observation state distinguishing zero activity from missing/small samples."""

    SUFFICIENT = "sufficient"
    INSUFFICIENT_SAMPLE = "insufficient_sample"
    NO_VALID_OBSERVATIONS = "no_valid_observations"
    NO_ACTIVITY = "no_activity"


class ReportingProvenanceClass(StrEnum):
    """Derived reporting rollup built on existing `data_provenance` (no new DB enum value)."""

    NON_SIMULATED = "non_simulated"
    MIXED_PROVENANCE = "mixed_provenance"
    FULLY_SIMULATED_FIXTURE = "fully_simulated_fixture"


class ExportDataset(StrEnum):
    """Supported privacy-safe aggregate CSV export datasets."""

    SUMMARY = "summary"
    DAILY = "daily"
    HOURLY = "hourly"
    SERVICES = "services"
    COUNTERS = "counters"


class WarningSeverity(StrEnum):
    """Severity of a data-quality or interpretation warning."""

    INFO = "info"
    WARNING = "warning"


class DataQualityWarning(BaseModel):
    """Structured warning describing missing data, timezone fallback, or event anomalies."""

    code: str
    severity: WarningSeverity
    message: str
    count: int | None = Field(default=None, ge=0)


class ReportWindowMeta(BaseModel):
    """Authoritative reporting window bounds and timezone resolution metadata."""

    start_date: date
    end_date: date
    inclusive_days: int = Field(..., ge=1, le=MAX_REPORT_WINDOW_DAYS)
    utc_start: datetime
    utc_end_exclusive: datetime
    configured_timezone: str | None = None
    resolved_timezone: str
    timezone_valid: bool
    timezone_fallback_applied: bool = False
    generated_at: datetime
    low_sample_threshold: int = LOW_SAMPLE_THRESHOLD
    environment: str
    is_production_telemetry: bool


class ReportFacilityMeta(BaseModel):
    """Facility identity and provenance rollup for scoped reports."""

    id: uuid.UUID
    slug: str
    name: str
    city: str
    state: str
    data_provenance: str
    partnership_status: str
    publication_status: str
    verification_status: str
    provenance_classification: ReportingProvenanceClass
    simulated_records_included: bool
    mixed_provenance_included: bool
    selected_service_ids: list[uuid.UUID]


class ReportDataQuality(BaseModel):
    """Data-quality counters and explicit caveats for a report payload."""

    legacy_sessions_without_issued_date: int = Field(..., ge=0)
    missing_timestamp_anomalies: int = Field(..., ge=0)
    negative_duration_anomalies: int = Field(..., ge=0)
    invalid_called_event_timestamps: int = Field(..., ge=0)
    missing_first_call_events: int = Field(..., ge=0)
    duplicate_terminal_events_detected: int = Field(..., ge=0)
    conflicting_terminal_events_detected: int = Field(..., ge=0)
    duplicate_start_events_detected: int = Field(..., ge=0)
    duplicate_handoff_events_detected: int = Field(..., ge=0)
    unknown_completion_counter_count: int = Field(..., ge=0)
    warnings: list[DataQualityWarning] = Field(default_factory=list)


class MetricStats(BaseModel):
    """Aggregate duration/wait statistics computed strictly from completed sessions."""

    metric_name: str
    metric_basis: str = "completed_at"
    status: ObservationStatus
    sample_count: int = Field(..., ge=0)
    low_sample_threshold: int = LOW_SAMPLE_THRESHOLD
    is_low_sample: bool
    avg_seconds: float | None = Field(default=None, ge=0)
    median_seconds: float | None = Field(default=None, ge=0)
    p95_seconds: float | None = Field(default=None, ge=0)
    min_seconds: float | None = Field(default=None, ge=0)
    max_seconds: float | None = Field(default=None, ge=0)
    excluded_missing_count: int = Field(..., ge=0)
    excluded_negative_count: int = Field(..., ge=0)


class CompletionRateMetric(BaseModel):
    """Explicit intake-cohort completion rate exposing numerator, denominator, and in-flight."""

    metric_basis: str = "issued_date"
    numerator_completed: int = Field(..., ge=0)
    denominator_terminal: int = Field(..., ge=0)
    in_flight_count: int = Field(..., ge=0)
    rate: float | None = Field(default=None, ge=0, le=1)
    status: ObservationStatus


class IntakeCohortMetrics(BaseModel):
    """Queue session volume and terminal outcomes grouped by `issued_date`."""

    metric_basis: str = "issued_date"
    total_issued: int = Field(..., ge=0)
    completed_count: int = Field(..., ge=0)
    cancelled_count: int = Field(..., ge=0)
    no_show_count: int = Field(..., ge=0)
    in_flight_count: int = Field(..., ge=0)
    terminal_outcome_count: int = Field(..., ge=0)
    completion_rate: CompletionRateMetric
    legacy_without_issued_date_in_window: int = Field(..., ge=0)


class CompletionActivityMetrics(BaseModel):
    """Throughput and duration aggregates strictly over sessions completed in the UTC window."""

    metric_basis: str = "completed_at"
    cohort_note: str = (
        "Includes only status='COMPLETED' sessions with completed_at inside the facility-local "
        "window mapped to UTC. Handed-off sessions are counted once. IN_SERVICE sessions are "
        "never mixed into waiting or duration statistics."
    )
    completed_sessions: int = Field(..., ge=0)
    total_queue_wait: MetricStats
    first_call_wait: MetricStats
    service_duration: MetricStats


class CurrentOperationalSnapshot(BaseModel):
    """Point-in-time live operational counts anchored at `generated_at`."""

    metric_basis: str = "generated_at"
    snapshot_note: str = (
        "Present-time operational snapshot captured at generated_at; not historical capacity."
    )
    generated_at: datetime
    waiting_now: int = Field(..., ge=0)
    called_now: int = Field(..., ge=0)
    in_service_now: int = Field(..., ge=0)
    active_counters_now: int = Field(..., ge=0)
    staffed_active_counters_now: int = Field(..., ge=0)
    unstaffed_active_counters_now: int = Field(..., ge=0)
    paused_counters_now: int = Field(..., ge=0)
    maintenance_counters_now: int = Field(..., ge=0)
    inactive_counters_now: int = Field(..., ge=0)
    total_counters: int = Field(..., ge=0)


class FacilityReportSummaryResponse(BaseModel):
    """Facility-scoped operational summary separating intake, completion, and live snapshot."""

    facility: ReportFacilityMeta
    window: ReportWindowMeta
    intake_cohort: IntakeCohortMetrics
    completion_activity: CompletionActivityMetrics
    current_snapshot: CurrentOperationalSnapshot
    data_quality: ReportDataQuality
    metric_limitations: list[str] = Field(default_factory=list)


class DailyReportPoint(BaseModel):
    """One facility-local calendar day combining intake-cohort and completion-activity metrics."""

    local_date: date
    intake_issued_count: int = Field(..., ge=0)
    intake_completed_count: int = Field(..., ge=0)
    intake_cancelled_count: int = Field(..., ge=0)
    intake_no_show_count: int = Field(..., ge=0)
    intake_in_flight_count: int = Field(..., ge=0)
    intake_completion_rate: CompletionRateMetric
    completed_activity_count: int = Field(..., ge=0)
    total_queue_wait: MetricStats
    first_call_wait: MetricStats
    service_duration: MetricStats
    legacy_without_issued_date_count: int = Field(..., ge=0)


class FacilityDailyReportResponse(BaseModel):
    """Bounded daily historical time series (max 93 inclusive facility-local calendar days)."""

    facility: ReportFacilityMeta
    window: ReportWindowMeta
    items: list[DailyReportPoint]
    total: int = Field(..., ge=0)
    data_quality: ReportDataQuality


class HourlyReportPoint(BaseModel):
    """One facility-local hour bucket preserving DST fall-back uniqueness via `bucket_start_utc`."""

    bucket_start_utc: datetime
    local_date: date
    local_hour: int = Field(..., ge=0, le=23)
    utc_offset_label: str
    checked_in_count: int = Field(..., ge=0)
    completed_activity_count: int = Field(..., ge=0)
    total_queue_wait: MetricStats
    first_call_wait: MetricStats
    service_duration: MetricStats


class FacilityHourlyReportResponse(BaseModel):
    """Paginated hourly operational time series preserving timezone and DST boundaries."""

    facility: ReportFacilityMeta
    window: ReportWindowMeta
    items: list[HourlyReportPoint]
    total: int = Field(..., ge=0)
    limit: int = Field(..., ge=1, le=500)
    offset: int = Field(..., ge=0)
    include_empty: bool
    data_quality: ReportDataQuality


class ServiceBreakdownItem(BaseModel):
    """Service-level operational report metrics within a facility."""

    service_id: uuid.UUID
    service_name: str
    service_status: str
    availability_status: str
    data_provenance: str
    provenance_classification: ReportingProvenanceClass
    intake_cohort: IntakeCohortMetrics
    completion_activity: CompletionActivityMetrics
    waiting_now: int = Field(..., ge=0)
    called_now: int = Field(..., ge=0)
    in_service_now: int = Field(..., ge=0)
    active_counters_now: int = Field(..., ge=0)
    staffed_active_counters_now: int = Field(..., ge=0)
    unstaffed_active_counters_now: int = Field(..., ge=0)
    total_counters: int = Field(..., ge=0)


class FacilityServicesReportResponse(BaseModel):
    """Paginated service breakdown report for an authorized facility."""

    facility: ReportFacilityMeta
    window: ReportWindowMeta
    items: list[ServiceBreakdownItem]
    total: int = Field(..., ge=0)
    limit: int = Field(..., ge=1, le=100)
    offset: int = Field(..., ge=0)
    data_quality: ReportDataQuality


class CounterBreakdownItem(BaseModel):
    """Counter-level operational event counts without unsupported duration or ranking metrics."""

    counter_id: uuid.UUID
    counter_name: str
    counter_status: str
    service_id: uuid.UUID
    service_name: str
    started_sessions: int = Field(..., ge=0)
    completed_sessions: int = Field(..., ge=0)
    completed_from_event: int = Field(..., ge=0)
    completed_inferred_no_handoff: int = Field(..., ge=0)
    handoffs_in: int = Field(..., ge=0)
    handoffs_out: int = Field(..., ge=0)
    attribution_note: str


class FacilityCountersReportResponse(BaseModel):
    """Paginated counter breakdown report separating starts, completions, and handoffs."""

    facility: ReportFacilityMeta
    window: ReportWindowMeta
    items: list[CounterBreakdownItem]
    total: int = Field(..., ge=0)
    limit: int = Field(..., ge=1, le=100)
    offset: int = Field(..., ge=0)
    unknown_starting_counter_count: int = Field(..., ge=0)
    unknown_completing_counter_count: int = Field(..., ge=0)
    data_quality: ReportDataQuality
    metric_limitations: list[str] = Field(default_factory=list)


class AdminProvenanceBreakdown(BaseModel):
    """Mutually exclusive facility counts grouped by reporting provenance class."""

    non_simulated_facilities: int = Field(..., ge=0)
    mixed_provenance_facilities: int = Field(..., ge=0)
    fully_simulated_facilities: int = Field(..., ge=0)
    note: str = (
        "Non-simulated records in development/test/UAT environments must not be interpreted "
        "as verified real-world adoption."
    )


class AdminDirectoryPosture(BaseModel):
    """Overlapping facility governance posture counts (NOT a mutually exclusive total)."""

    total_facilities_in_scope: int = Field(..., ge=0)
    published_listings: int = Field(..., ge=0)
    draft_listings: int = Field(..., ge=0)
    archived_listings: int = Field(..., ge=0)
    active_partners: int = Field(..., ge=0)
    onboarding_partners: int = Field(..., ge=0)
    partner_requested: int = Field(..., ge=0)
    suspended_partners: int = Field(..., ge=0)
    unpartnered_facilities: int = Field(..., ge=0)
    verified_listings: int = Field(..., ge=0)
    overlap_note: str = (
        "Posture categories such as published_listings, active_partners, and verified_listings "
        "overlap and must not be added together as a single mutually exclusive total."
    )


class AdminAnalyticsWindowMeta(BaseModel):
    """Platform analytics window metadata (each facility applies its own local timezone)."""

    start_date: date
    end_date: date
    inclusive_days: int = Field(..., ge=1, le=MAX_REPORT_WINDOW_DAYS)
    reference_calendar: str = "facility_local_date"
    include_simulated: bool
    include_mixed_provenance: bool
    generated_at: datetime
    low_sample_threshold: int = LOW_SAMPLE_THRESHOLD
    environment: str
    is_production_telemetry: bool
    telemetry_classification_note: str


class ProvenanceScopedTotals(BaseModel):
    """Isolated operational totals for simulated or mixed-provenance records."""

    provenance_classification: ReportingProvenanceClass
    facility_count: int = Field(..., ge=0)
    intake_cohort: IntakeCohortMetrics
    completion_activity: CompletionActivityMetrics
    current_snapshot: CurrentOperationalSnapshot


class AdminAnalyticsOverviewResponse(BaseModel):
    """Platform Admin cross-facility operational analytics overview.

    Top-level `intake_cohort`, `completion_activity`, and `current_snapshot` strictly
    reflect `non_simulated` facilities ONLY. Simulated and mixed-provenance records are
    returned exclusively inside their separate optional breakdown objects when requested.
    """

    window: AdminAnalyticsWindowMeta
    provenance_summary: AdminProvenanceBreakdown
    directory_posture: AdminDirectoryPosture
    operational_totals_scope: ReportingProvenanceClass = ReportingProvenanceClass.NON_SIMULATED
    intake_cohort: IntakeCohortMetrics
    completion_activity: CompletionActivityMetrics
    current_snapshot: CurrentOperationalSnapshot
    simulated_totals: ProvenanceScopedTotals | None = None
    mixed_provenance_totals: ProvenanceScopedTotals | None = None
    facilities_with_timezone_fallback: int = Field(..., ge=0)
    data_quality: ReportDataQuality
    metric_limitations: list[str] = Field(default_factory=list)


class AdminFacilityAnalyticsItem(BaseModel):
    """Per-facility analytics summary computed strictly in that facility's local timezone."""

    facility_id: uuid.UUID
    slug: str
    name: str
    city: str
    state: str
    configured_timezone: str | None = None
    resolved_timezone: str
    timezone_fallback_applied: bool
    data_provenance: str
    provenance_classification: ReportingProvenanceClass
    partnership_status: str
    publication_status: str
    verification_status: str
    intake_issued_count: int = Field(..., ge=0)
    intake_completed_count: int = Field(..., ge=0)
    intake_in_flight_count: int = Field(..., ge=0)
    intake_completion_rate: CompletionRateMetric
    completed_activity_count: int = Field(..., ge=0)
    total_queue_wait: MetricStats
    first_call_wait: MetricStats
    service_duration: MetricStats
    waiting_now: int = Field(..., ge=0)
    in_service_now: int = Field(..., ge=0)
    active_counters_now: int = Field(..., ge=0)
    staffed_active_counters_now: int = Field(..., ge=0)
    unstaffed_active_counters_now: int = Field(..., ge=0)
    total_counters: int = Field(..., ge=0)


class AdminAnalyticsFacilitiesResponse(BaseModel):
    """Paginated per-facility platform analytics listing (Platform Admin only)."""

    window: AdminAnalyticsWindowMeta
    items: list[AdminFacilityAnalyticsItem]
    total: int = Field(..., ge=0)
    limit: int = Field(..., ge=1, le=100)
    offset: int = Field(..., ge=0)
    data_quality: ReportDataQuality
