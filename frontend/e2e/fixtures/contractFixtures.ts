import type {
  AdminDirectorySummary,
  AdminFacility,
  AdminService,
  DirectoryAuditLog,
} from '../../src/types/adminDirectory'
import type {
  DirectoryCitySummary,
  DirectoryFacilityPublic,
  DirectoryServicePublic,
  PaginatedResponse,
} from '../../src/types/directory'
import type { HealthResponse } from '../../src/types/health'
import type {
  FacilityOperationalSummaryResponse,
  OperatorScopeResponse,
} from '../../src/types/operations'
import type { VisitPlanResponse } from '../../src/types/planner'
import type {
  AdminAnalyticsFacilitiesResponse,
  AdminAnalyticsOverviewResponse,
  MetricStats,
  ReportDataQuality,
} from '../../src/types/reports'
import type { Location, QueueStatusResponse, Service } from '../../src/types/queue'

const NOW_ISO = '2026-12-30T08:00:00Z'

export const CONTRACT_FACILITY_ID = 'fac-qb013-1'
export const CONTRACT_FACILITY_B_ID = 'fac-qb013-2'
export const CONTRACT_SERVICE_ID = 'svc-qb013-1'

export function buildAdminService(overrides: Partial<AdminService> = {}): AdminService {
  return {
    id: CONTRACT_SERVICE_ID,
    location_id: CONTRACT_FACILITY_ID,
    name: 'Domicile & Income Certificate Issuance',
    description: 'Citizen facilitation desk for residence and income verification certificates.',
    status: 'active',
    publication_status: 'published',
    data_provenance: 'verified_source',
    verification_status: 'verified',
    availability_status: 'available',
    source_title: 'Maharashtra Aaple Sarkar Portal',
    source_url: 'https://aaplesarkar.mahaonline.gov.in',
    last_verified_at: NOW_ISO,
    verified_by_user_id: null,
    is_archived: false,
    created_at: NOW_ISO,
    updated_at: NOW_ISO,
    ...overrides,
  } satisfies AdminService
}

export function buildDirectoryServicePublic(
  overrides: Partial<DirectoryServicePublic> = {}
): DirectoryServicePublic {
  return {
    id: CONTRACT_SERVICE_ID,
    location_id: CONTRACT_FACILITY_ID,
    name: 'Domicile & Income Certificate Issuance',
    description: 'Citizen facilitation desk for residence and income verification certificates.',
    status: 'active',
    availability_status: 'available',
    verification_status: 'verified',
    data_provenance: 'verified_source',
    is_simulated: false,
    live_queue_enabled: true,
    source_title: 'Maharashtra Aaple Sarkar Portal',
    source_url: 'https://aaplesarkar.mahaonline.gov.in',
    last_verified_at: NOW_ISO,
    created_at: NOW_ISO,
    updated_at: NOW_ISO,
    ...overrides,
  } satisfies DirectoryServicePublic
}

export function buildAdminDirectorySummary(
  overrides: Partial<AdminDirectorySummary> = {}
): AdminDirectorySummary {
  return {
    total_facilities: 14,
    published_facilities: 8,
    publicly_visible_facilities: 7,
    draft_facilities: 3,
    archived_facilities: 1,
    unverified_facilities: 2,
    in_review_facilities: 2,
    needs_reverification_facilities: 1,
    verification_workload: 5,
    active_partners: 4,
    live_queue_eligible_facilities: 3,
    simulated_facilities: 2,
    pending_staff_approvals: 2,
    public_city_allowlist_active: false,
    ...overrides,
  } satisfies AdminDirectorySummary
}

export function buildHealthResponse(overrides: Partial<HealthResponse> = {}): HealthResponse {
  return {
    status: 'ok',
    database: 'connected',
    environment: 'development',
    ...overrides,
  } satisfies HealthResponse
}

export function buildAdminFacility(overrides: Partial<AdminFacility> = {}): AdminFacility {
  return {
    id: CONTRACT_FACILITY_ID,
    slug: 'pune-district-collectorate-cfc',
    name: 'Pune District Collectorate & Integrated Citizen Facilitation Centre',
    category: 'government_office',
    address: 'Collector Office Compound, Station Road, Pune 411001',
    city: 'Pune',
    city_code: 'pune',
    state: 'Maharashtra',
    state_code: 'MH',
    timezone: 'Asia/Kolkata',
    latitude: 18.5204,
    longitude: 73.8567,
    status: 'active',
    ownership_type: 'government',
    verification_status: 'in_review',
    partnership_status: 'active_partner',
    publication_status: 'published',
    data_provenance: 'verified_source',
    source_title: 'Maharashtra District Portal',
    source_url: 'https://pune.gov.in',
    last_verified_at: NOW_ISO,
    verified_by_user_id: null,
    website_url: 'https://pune.gov.in',
    contact_phone: '+91-20-2612-0000',
    contact_email: 'info@pune.gov.in',
    is_archived: false,
    services_count: 3,
    created_at: NOW_ISO,
    updated_at: NOW_ISO,
    ...overrides,
  } satisfies AdminFacility
}

export function buildDirectoryFacilityPublic(
  overrides: Partial<DirectoryFacilityPublic> = {}
): DirectoryFacilityPublic {
  return {
    id: CONTRACT_FACILITY_ID,
    slug: 'pune-district-collectorate-cfc',
    name: 'Pune District Collectorate & Integrated Citizen Facilitation Centre',
    category: 'government_office',
    address: 'Collector Office Compound, Station Road, Pune 411001',
    city: 'Pune',
    city_code: 'pune',
    state: 'Maharashtra',
    state_code: 'MH',
    timezone: 'Asia/Kolkata',
    latitude: 18.5204,
    longitude: 73.8567,
    status: 'active',
    ownership_type: 'government',
    verification_status: 'verified',
    partnership_status: 'active_partner',
    data_provenance: 'verified_source',
    is_simulated: false,
    is_verified_partner: true,
    live_queue_enabled: true,
    source_title: 'Maharashtra District Portal',
    source_url: 'https://pune.gov.in',
    last_verified_at: NOW_ISO,
    website_url: 'https://pune.gov.in',
    contact_phone: '+91-20-2612-0000',
    contact_email: 'info@pune.gov.in',
    services_count: 3,
    created_at: NOW_ISO,
    updated_at: NOW_ISO,
    ...overrides,
  } satisfies DirectoryFacilityPublic
}

export function buildDirectoryCitySummary(
  overrides: Partial<DirectoryCitySummary> = {}
): DirectoryCitySummary {
  return {
    city: 'Pune',
    city_code: 'pune',
    state: 'Maharashtra',
    state_code: 'MH',
    facility_count: 2,
    ...overrides,
  } satisfies DirectoryCitySummary
}

export function buildSimulationLocation(overrides: Partial<Location> = {}): Location {
  return {
    id: CONTRACT_FACILITY_ID,
    name: 'Pune District Collectorate & Integrated Citizen Facilitation Centre',
    category: 'government_office',
    address: 'Collector Office Compound, Station Road, Pune 411001',
    city: 'Pune',
    state: 'Maharashtra',
    timezone: 'Asia/Kolkata',
    latitude: 18.5204,
    longitude: 73.8567,
    status: 'active',
    created_at: NOW_ISO,
    updated_at: NOW_ISO,
    ...overrides,
  } satisfies Location
}

export function buildSimulationService(overrides: Partial<Service> = {}): Service {
  return {
    id: CONTRACT_SERVICE_ID,
    location_id: CONTRACT_FACILITY_ID,
    name: 'Domicile & Income Certificate Issuance',
    description: 'Citizen facilitation desk for residence and income verification certificates.',
    status: 'active',
    created_at: NOW_ISO,
    updated_at: NOW_ISO,
    ...overrides,
  } satisfies Service
}

export function buildQueueStatusResponse(
  overrides: Partial<QueueStatusResponse> = {}
): QueueStatusResponse {
  const service = overrides.service ?? buildSimulationService()
  return {
    service,
    queue_state: {
      waiting_count: 7,
      in_service_count: 2,
      active_counters: 2,
    },
    people_ahead: 7,
    active_counters: 2,
    operational_status: {
      status: 'QUEUE_ACTIVE',
      is_counter_open: true,
      open_counters: 2,
      occupied_counters: 2,
      available_counters: 0,
      counter_capacity_verified: true,
      immediate_service_possible: false,
      message: 'Active queue moving normally across 2 counters.',
    },
    estimated_wait: {
      is_available: true,
      lower_minutes: 18,
      upper_minutes: 32,
      expected_minutes: 25,
      confidence: 'MEDIUM',
      sample_size: 14,
      freshness_seconds: 120,
      model_version: 'v1-deterministic',
      reason: 'Based on recent completed sessions in this simulation.',
    },
    is_simulated: true,
    ...overrides,
  } satisfies QueueStatusResponse
}

export function buildVisitPlanResponse(
  overrides: Partial<VisitPlanResponse> = {}
): VisitPlanResponse {
  return {
    service_id: CONTRACT_SERVICE_ID,
    service_name: 'Domicile & Income Certificate Issuance',
    location_name: 'Pune District Collectorate & Integrated Citizen Facilitation Centre',
    city: 'Pune',
    arrival_window: {
      is_recommended: true,
      confidence: 'MEDIUM',
      window_start_minutes: 15,
      window_end_minutes: 35,
      suggested_arrival_text: 'Within 15–35 minutes',
      data_freshness_seconds: 120,
      last_updated: NOW_ISO,
      reason: 'Based on recent counter throughput in this simulation.',
      assumptions: ['Assumes 2 counters remain active.'],
      disclaimer:
        'This arrival window is a statistical estimate, not an appointment or guarantee of service.',
    },
    document_checklist: {
      service_id: CONTRACT_SERVICE_ID,
      service_name: 'Domicile & Income Certificate Issuance',
      verification_status: 'VERIFIED',
      has_verified_checklist: true,
      source_title: 'Maharashtra Aaple Sarkar Portal',
      source_url: 'https://aaplesarkar.mahaonline.gov.in',
      verification_date: '2026-12-01',
      disclaimer: 'Completing this checklist does not guarantee approval or service.',
      items: [
        {
          id: 'doc-aadhaar',
          name: 'Aadhaar Card / Identity Proof',
          description: 'Valid government-issued photo identity proof.',
          requirement_type: 'BOTH_ORIGINAL_AND_PHOTOCOPY',
          is_mandatory: true,
        },
        {
          id: 'doc-address',
          name: 'Address Proof',
          description: 'Utility bill, ration card, or voter ID showing Pune residence.',
          requirement_type: 'ORIGINAL_ONLY',
          is_mandatory: true,
        },
      ],
    },
    is_simulated: true,
    ...overrides,
  } satisfies VisitPlanResponse
}

export function buildOperatorScopeResponse(
  role: 'ADMIN' | 'OPERATOR',
  userId: string
): OperatorScopeResponse {
  const facA = {
    facility_id: CONTRACT_FACILITY_ID,
    facility_name: 'Pune District Collectorate & Integrated Citizen Facilitation Centre',
    facility_slug: 'pune-district-collectorate-cfc',
    city: 'Pune',
    state: 'Maharashtra',
    partnership_status: 'active_partner' as const,
    data_provenance: 'verified_source',
    is_archived: false,
  }
  const facB = {
    facility_id: CONTRACT_FACILITY_B_ID,
    facility_name: 'Jaipur Nagar Nigam Civil Services Hospital',
    facility_slug: 'jaipur-civil-hospital',
    city: 'Jaipur',
    state: 'Rajasthan',
    partnership_status: 'active_partner' as const,
    data_provenance: 'verified_source',
    is_archived: false,
  }
  return {
    user_id: userId,
    global_role: role,
    is_admin: role === 'ADMIN',
    memberships: [
      {
        membership_id: 'mem-qb013-1',
        facility_id: facA.facility_id,
        facility_name: facA.facility_name,
        facility_slug: facA.facility_slug,
        city: facA.city,
        state: facA.state,
        timezone: 'Asia/Kolkata',
        partnership_status: 'active_partner',
        verification_status: 'verified',
        publication_status: 'published',
        data_provenance: 'verified_source',
        is_live_queue_eligible: true,
        facility_role: 'FACILITY_MANAGER',
        assigned_service_id: null,
        assigned_service_name: null,
        active_counter_assignment: null,
      },
    ],
    legacy_simulated_service: null,
    admin_facilities: role === 'ADMIN' ? [facA, facB] : [],
  } satisfies OperatorScopeResponse
}

export function buildFacilitySummaryResponse(
  overrides: Partial<FacilityOperationalSummaryResponse> = {}
): FacilityOperationalSummaryResponse {
  return {
    facility: {
      id: CONTRACT_FACILITY_ID,
      name: 'Pune District Collectorate & Integrated Citizen Facilitation Centre',
      slug: 'pune-district-collectorate-cfc',
      city: 'Pune',
      state: 'Maharashtra',
      address: 'Collector Office Compound, Station Road, Pune 411001',
      timezone: 'Asia/Kolkata',
      status: 'active',
      partnership_status: 'active_partner',
      verification_status: 'verified',
      publication_status: 'published',
      data_provenance: 'verified_source',
      is_archived: false,
      is_live_queue_eligible: true,
    },
    caller_role: 'FACILITY_MANAGER',
    can_manage_facility: true,
    services_total: 2,
    services_available: 2,
    services_paused: 0,
    counters_total: 4,
    counters_active: 3,
    counters_staffed: 3,
    counters_paused: 1,
    counters_maintenance: 0,
    counters_inactive: 0,
    waiting_count: 11,
    called_count: 2,
    in_service_count: 3,
    active_staff_count: 5,
    attention_notices: [],
    readiness_summary: {
      ready_for_activation: true,
      is_live_queue_eligible: true,
      failed_checks: [],
    },
    data_fetched_at: NOW_ISO,
    ...overrides,
  } satisfies FacilityOperationalSummaryResponse
}

export function buildAuditLogResponse(): PaginatedResponse<DirectoryAuditLog> {
  return {
    items: [
      {
        id: 'audit-1',
        actor_user_id: 'u-admin',
        entity_type: 'facility',
        entity_id: CONTRACT_FACILITY_ID,
        action: 'verification_updated',
        changes: { verification_status: ['unverified', 'in_review'] },
        note: 'Submitted official district portal reference for verification.',
        data_provenance: 'verified_source',
        is_simulated: false,
        provenance_source: 'event',
        created_at: NOW_ISO,
      },
    ],
    total: 1,
    limit: 20,
    offset: 0,
  } satisfies PaginatedResponse<DirectoryAuditLog>
}

function buildEmptyDataQuality(): ReportDataQuality {
  return {
    legacy_sessions_without_issued_date: 0,
    missing_timestamp_anomalies: 0,
    negative_duration_anomalies: 0,
    invalid_called_event_timestamps: 0,
    missing_first_call_events: 0,
    duplicate_terminal_events_detected: 0,
    conflicting_terminal_events_detected: 0,
    duplicate_start_events_detected: 0,
    duplicate_handoff_events_detected: 0,
    unknown_completion_counter_count: 0,
    warnings: [],
  }
}

function buildMetricStats(metricName: string, avgSeconds: number): MetricStats {
  return {
    metric_name: metricName,
    metric_basis: 'completed_sessions',
    status: 'sufficient',
    sample_count: 24,
    low_sample_threshold: 5,
    is_low_sample: false,
    avg_seconds: avgSeconds,
    median_seconds: avgSeconds - 30,
    p95_seconds: avgSeconds + 180,
    min_seconds: Math.max(60, avgSeconds - 240),
    max_seconds: avgSeconds + 420,
    excluded_missing_count: 0,
    excluded_negative_count: 0,
  }
}

export function buildAdminAnalyticsOverviewResponse(): AdminAnalyticsOverviewResponse {
  return {
    window: {
      start_date: '2026-12-01',
      end_date: '2026-12-30',
      inclusive_days: 30,
      reference_calendar: 'UTC',
      include_simulated: false,
      include_mixed_provenance: false,
      generated_at: NOW_ISO,
      low_sample_threshold: 5,
      environment: 'development',
      is_production_telemetry: false,
      telemetry_classification_note: 'Mock contract fixture',
    },
    provenance_summary: {
      non_simulated_facilities: 12,
      mixed_provenance_facilities: 0,
      fully_simulated_facilities: 2,
      note: 'Non-simulated totals exclude simulated fixtures.',
    },
    directory_posture: {
      total_facilities_in_scope: 12,
      published_listings: 8,
      draft_listings: 3,
      archived_listings: 1,
      active_partners: 4,
      onboarding_partners: 1,
      partner_requested: 1,
      suspended_partners: 0,
      unpartnered_facilities: 6,
      verified_listings: 7,
      overlap_note: 'Statuses can overlap.',
    },
    operational_totals_scope: 'non_simulated',
    intake_cohort: {
      metric_basis: 'issued_in_window',
      total_issued: 120,
      completed_count: 98,
      cancelled_count: 8,
      no_show_count: 6,
      in_flight_count: 8,
      terminal_outcome_count: 112,
      completion_rate: {
        metric_basis: 'terminal_outcomes',
        numerator_completed: 98,
        denominator_terminal: 112,
        in_flight_count: 8,
        rate: 0.875,
        status: 'sufficient',
      },
      legacy_without_issued_date_in_window: 0,
    },
    completion_activity: {
      metric_basis: 'completed_in_window',
      cohort_note: 'Completed tokens within window.',
      completed_sessions: 98,
      total_queue_wait: buildMetricStats('total_queue_wait', 900),
      first_call_wait: buildMetricStats('first_call_wait', 600),
      service_duration: buildMetricStats('service_duration', 360),
    },
    current_snapshot: {
      metric_basis: 'live_snapshot',
      snapshot_note: 'Current point-in-time counts.',
      generated_at: NOW_ISO,
      waiting_now: 11,
      called_now: 2,
      in_service_now: 3,
      active_counters_now: 3,
      staffed_active_counters_now: 3,
      unstaffed_active_counters_now: 0,
      paused_counters_now: 1,
      maintenance_counters_now: 0,
      inactive_counters_now: 0,
      total_counters: 4,
    },
    simulated_totals: null,
    mixed_provenance_totals: null,
    facilities_with_timezone_fallback: 0,
    data_quality: buildEmptyDataQuality(),
    metric_limitations: [],
  } satisfies AdminAnalyticsOverviewResponse
}

export function buildAdminAnalyticsFacilitiesResponse(): AdminAnalyticsFacilitiesResponse {
  return {
    window: buildAdminAnalyticsOverviewResponse().window,
    items: [
      {
        facility_id: CONTRACT_FACILITY_ID,
        slug: 'pune-district-collectorate-cfc',
        name: 'Pune District Collectorate & Integrated Citizen Facilitation Centre',
        city: 'Pune',
        state: 'Maharashtra',
        configured_timezone: 'Asia/Kolkata',
        resolved_timezone: 'Asia/Kolkata',
        timezone_fallback_applied: false,
        data_provenance: 'verified_source',
        provenance_classification: 'non_simulated',
        partnership_status: 'active_partner',
        publication_status: 'published',
        verification_status: 'verified',
        intake_issued_count: 120,
        intake_completed_count: 98,
        intake_in_flight_count: 8,
        intake_completion_rate: {
          metric_basis: 'terminal_outcomes',
          numerator_completed: 98,
          denominator_terminal: 112,
          in_flight_count: 8,
          rate: 0.875,
          status: 'sufficient',
        },
        completed_activity_count: 98,
        total_queue_wait: buildMetricStats('total_queue_wait', 900),
        first_call_wait: buildMetricStats('first_call_wait', 600),
        service_duration: buildMetricStats('service_duration', 360),
        waiting_now: 11,
        in_service_now: 3,
        active_counters_now: 3,
        staffed_active_counters_now: 3,
        unstaffed_active_counters_now: 0,
        total_counters: 4,
      },
    ],
    total: 1,
    limit: 20,
    offset: 0,
    data_quality: buildEmptyDataQuality(),
  } satisfies AdminAnalyticsFacilitiesResponse
}
