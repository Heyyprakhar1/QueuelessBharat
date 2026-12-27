/**
 * Strict TypeScript contracts matching backend/app/schemas/reports.py (Phase 2F.2).
 */

export type ObservationStatus =
  | 'sufficient'
  | 'insufficient_sample'
  | 'no_valid_observations'
  | 'no_activity'

export type ReportingProvenanceClass =
  | 'non_simulated'
  | 'mixed_provenance'
  | 'fully_simulated_fixture'

export type ExportDataset = 'summary' | 'daily' | 'hourly' | 'services' | 'counters'

export type WarningSeverity = 'info' | 'warning'

export interface DataQualityWarning {
  code: string
  severity: WarningSeverity
  message: string
  count?: number | null
}

export interface ReportWindowMeta {
  start_date: string
  end_date: string
  inclusive_days: number
  utc_start: string
  utc_end_exclusive: string
  configured_timezone: string | null
  resolved_timezone: string
  timezone_valid: boolean
  timezone_fallback_applied: boolean
  generated_at: string
  low_sample_threshold: number
  environment: string
  is_production_telemetry: boolean
}

export interface ReportFacilityMeta {
  id: string
  slug: string
  name: string
  city: string
  state: string
  data_provenance: string
  partnership_status: string
  publication_status: string
  verification_status: string
  provenance_classification: ReportingProvenanceClass
  simulated_records_included: boolean
  mixed_provenance_included: boolean
  selected_service_ids: string[]
}

export interface ReportDataQuality {
  legacy_sessions_without_issued_date: number
  missing_timestamp_anomalies: number
  negative_duration_anomalies: number
  invalid_called_event_timestamps: number
  missing_first_call_events: number
  duplicate_terminal_events_detected: number
  conflicting_terminal_events_detected: number
  duplicate_start_events_detected: number
  duplicate_handoff_events_detected: number
  unknown_completion_counter_count: number
  warnings: DataQualityWarning[]
}

export interface MetricStats {
  metric_name: string
  metric_basis: string
  status: ObservationStatus
  sample_count: number
  low_sample_threshold: number
  is_low_sample: boolean
  avg_seconds: number | null
  median_seconds: number | null
  p95_seconds: number | null
  min_seconds: number | null
  max_seconds: number | null
  excluded_missing_count: number
  excluded_negative_count: number
}

export interface CompletionRateMetric {
  metric_basis: string
  numerator_completed: number
  denominator_terminal: number
  in_flight_count: number
  rate: number | null
  status: ObservationStatus
}

export interface IntakeCohortMetrics {
  metric_basis: string
  total_issued: number
  completed_count: number
  cancelled_count: number
  no_show_count: number
  in_flight_count: number
  terminal_outcome_count: number
  completion_rate: CompletionRateMetric
  legacy_without_issued_date_in_window: number
}

export interface CompletionActivityMetrics {
  metric_basis: string
  cohort_note: string
  completed_sessions: number
  total_queue_wait: MetricStats
  first_call_wait: MetricStats
  service_duration: MetricStats
}

export interface CurrentOperationalSnapshot {
  metric_basis: string
  snapshot_note: string
  generated_at: string
  waiting_now: number
  called_now: number
  in_service_now: number
  active_counters_now: number
  staffed_active_counters_now: number
  unstaffed_active_counters_now: number
  paused_counters_now: number
  maintenance_counters_now: number
  inactive_counters_now: number
  total_counters: number
}

export interface FacilityReportSummaryResponse {
  facility: ReportFacilityMeta
  window: ReportWindowMeta
  intake_cohort: IntakeCohortMetrics
  completion_activity: CompletionActivityMetrics
  current_snapshot: CurrentOperationalSnapshot
  data_quality: ReportDataQuality
  metric_limitations: string[]
}

export interface DailyReportPoint {
  local_date: string
  intake_issued_count: number
  intake_completed_count: number
  intake_cancelled_count: number
  intake_no_show_count: number
  intake_in_flight_count: number
  intake_completion_rate: CompletionRateMetric
  completed_activity_count: number
  total_queue_wait: MetricStats
  first_call_wait: MetricStats
  service_duration: MetricStats
  legacy_without_issued_date_count: number
}

export interface FacilityDailyReportResponse {
  facility: ReportFacilityMeta
  window: ReportWindowMeta
  items: DailyReportPoint[]
  total: number
  data_quality: ReportDataQuality
}

export interface HourlyReportPoint {
  bucket_start_utc: string
  local_date: string
  local_hour: number
  utc_offset_label: string
  checked_in_count: number
  completed_activity_count: number
  total_queue_wait: MetricStats
  first_call_wait: MetricStats
  service_duration: MetricStats
}

export interface FacilityHourlyReportResponse {
  facility: ReportFacilityMeta
  window: ReportWindowMeta
  items: HourlyReportPoint[]
  total: number
  limit: number
  offset: number
  include_empty: boolean
  data_quality: ReportDataQuality
}

export interface ServiceBreakdownItem {
  service_id: string
  service_name: string
  service_status: string
  availability_status: string
  data_provenance: string
  provenance_classification: ReportingProvenanceClass
  intake_cohort: IntakeCohortMetrics
  completion_activity: CompletionActivityMetrics
  waiting_now: number
  called_now: number
  in_service_now: number
  active_counters_now: number
  staffed_active_counters_now: number
  unstaffed_active_counters_now: number
  total_counters: number
}

export interface FacilityServicesReportResponse {
  facility: ReportFacilityMeta
  window: ReportWindowMeta
  items: ServiceBreakdownItem[]
  total: number
  limit: number
  offset: number
  data_quality: ReportDataQuality
}

export interface CounterBreakdownItem {
  counter_id: string
  counter_name: string
  counter_status: string
  service_id: string
  service_name: string
  started_sessions: number
  completed_sessions: number
  completed_from_event: number
  completed_inferred_no_handoff: number
  handoffs_in: number
  handoffs_out: number
  attribution_note: string
}

export interface FacilityCountersReportResponse {
  facility: ReportFacilityMeta
  window: ReportWindowMeta
  items: CounterBreakdownItem[]
  total: number
  limit: number
  offset: number
  unknown_starting_counter_count: number
  unknown_completing_counter_count: number
  data_quality: ReportDataQuality
  metric_limitations: string[]
}

export interface AdminProvenanceBreakdown {
  non_simulated_facilities: number
  mixed_provenance_facilities: number
  fully_simulated_facilities: number
  note: string
}

export interface AdminDirectoryPosture {
  total_facilities_in_scope: number
  published_listings: number
  draft_listings: number
  archived_listings: number
  active_partners: number
  onboarding_partners: number
  partner_requested: number
  suspended_partners: number
  unpartnered_facilities: number
  verified_listings: number
  overlap_note: string
}

export interface AdminAnalyticsWindowMeta {
  start_date: string
  end_date: string
  inclusive_days: number
  reference_calendar: string
  include_simulated: boolean
  include_mixed_provenance: boolean
  generated_at: string
  low_sample_threshold: number
  environment: string
  is_production_telemetry: boolean
  telemetry_classification_note: string
}

export interface ProvenanceScopedTotals {
  provenance_classification: ReportingProvenanceClass
  facility_count: number
  intake_cohort: IntakeCohortMetrics
  completion_activity: CompletionActivityMetrics
  current_snapshot: CurrentOperationalSnapshot
}

export interface AdminAnalyticsOverviewResponse {
  window: AdminAnalyticsWindowMeta
  provenance_summary: AdminProvenanceBreakdown
  directory_posture: AdminDirectoryPosture
  operational_totals_scope: ReportingProvenanceClass
  intake_cohort: IntakeCohortMetrics
  completion_activity: CompletionActivityMetrics
  current_snapshot: CurrentOperationalSnapshot
  simulated_totals: ProvenanceScopedTotals | null
  mixed_provenance_totals: ProvenanceScopedTotals | null
  facilities_with_timezone_fallback: number
  data_quality: ReportDataQuality
  metric_limitations: string[]
}

export interface AdminFacilityAnalyticsItem {
  facility_id: string
  slug: string
  name: string
  city: string
  state: string
  configured_timezone: string | null
  resolved_timezone: string
  timezone_fallback_applied: boolean
  data_provenance: string
  provenance_classification: ReportingProvenanceClass
  partnership_status: string
  publication_status: string
  verification_status: string
  intake_issued_count: number
  intake_completed_count: number
  intake_in_flight_count: number
  intake_completion_rate: CompletionRateMetric
  completed_activity_count: number
  total_queue_wait: MetricStats
  first_call_wait: MetricStats
  service_duration: MetricStats
  waiting_now: number
  in_service_now: number
  active_counters_now: number
  staffed_active_counters_now: number
  unstaffed_active_counters_now: number
  total_counters: number
}

export interface AdminAnalyticsFacilitiesResponse {
  window: AdminAnalyticsWindowMeta
  items: AdminFacilityAnalyticsItem[]
  total: number
  limit: number
  offset: number
  data_quality: ReportDataQuality
}
