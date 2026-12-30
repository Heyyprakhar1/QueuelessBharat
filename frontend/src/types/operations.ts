export type CounterStatus = 'active' | 'paused' | 'maintenance' | 'inactive'

export type ServiceAvailabilityStatus =
  | 'unknown'
  | 'available'
  | 'temporarily_unavailable'
  | 'paused'
  | 'discontinued'

export type PartnershipStatus =
  | 'unpartnered'
  | 'partner_requested'
  | 'onboarding'
  | 'active_partner'
  | 'suspended'

export type PartnershipApplicationStatus =
  | 'submitted'
  | 'in_review'
  | 'approved'
  | 'rejected'
  | 'withdrawn'

export type FacilityRole = 'FACILITY_MANAGER' | 'OPERATOR'

export interface ScopedCounterAssignmentSummary {
  assignment_id: string
  counter_id: string
  counter_name: string
  counter_status: string
  service_id: string
}

export interface AuthorizedFacilityMembershipSummary {
  membership_id: string
  facility_id: string
  facility_name: string
  facility_slug: string
  city: string
  state: string
  timezone: string
  partnership_status: PartnershipStatus
  verification_status: string
  publication_status: string
  data_provenance: string
  is_live_queue_eligible: boolean
  facility_role: FacilityRole
  assigned_service_id?: string | null
  assigned_service_name?: string | null
  active_counter_assignment?: ScopedCounterAssignmentSummary | null
}

export interface OperatorLegacyServiceSummary {
  service_id: string
  service_name: string
  facility_id: string
  facility_name: string
  city: string
  state: string
  timezone: string
  data_provenance: string
}

export interface AdminFacilityOptionSummary {
  facility_id: string
  facility_name: string
  facility_slug: string
  city: string
  state: string
  partnership_status: PartnershipStatus
  data_provenance: string
  is_archived: boolean
}

export interface OperatorScopeResponse {
  user_id: string
  global_role: string
  is_admin: boolean
  memberships: AuthorizedFacilityMembershipSummary[]
  legacy_simulated_service?: OperatorLegacyServiceSummary | null
  admin_facilities: AdminFacilityOptionSummary[]
}

export interface AttentionNotice {
  code: string
  severity: 'info' | 'warning' | 'error' | string
  message: string
}

export interface OperatingWindow {
  open: string
  close: string
}

export interface FacilitySummaryFacilityInfo {
  id: string
  name: string
  slug: string
  city: string
  state: string
  address: string
  timezone: string
  status: string
  partnership_status: PartnershipStatus
  verification_status: string
  publication_status: string
  data_provenance: string
  is_archived: boolean
  is_live_queue_eligible: boolean
  advisory_no_show_minutes?: number | null
  operating_hours?: Record<string, OperatingWindow[]> | null
  operational_support_contact?: string | null
}

export interface ReadinessSummary {
  ready_for_activation: boolean
  is_live_queue_eligible: boolean
  failed_checks: string[]
}

export interface FacilityOperationalSummaryResponse {
  facility: FacilitySummaryFacilityInfo
  caller_role: string
  can_manage_facility: boolean
  services_total: number
  services_available: number
  services_paused: number
  counters_total: number
  counters_active: number
  counters_staffed?: number
  counters_paused: number
  counters_maintenance: number
  counters_inactive: number
  waiting_count: number
  called_count: number
  in_service_count: number
  active_staff_count?: number | null
  attention_notices: AttentionNotice[]
  readiness_summary?: ReadinessSummary | null
  public_app_base_url?: string | null
  public_app_origin_status?: string
  public_app_origin_warning?: string | null
  data_fetched_at: string
}

export interface FacilityServiceSummaryItem {
  id: string
  location_id: string
  name: string
  description?: string | null
  status: string
  availability_status: ServiceAvailabilityStatus
  token_prefix?: string | null
  data_provenance: string
  verification_status: string
  publication_status: string
  is_archived: boolean
  is_live_queue_eligible: boolean
  waiting_count: number
  called_count: number
  in_service_count: number
  counters_total: number
  counters_active: number
  counters_staffed?: number
}

export interface CounterAssignedOperatorSummary {
  assignment_id: string
  membership_id: string
  user_id: string
  user_full_name: string
}

export interface CounterActiveSessionSummary {
  id: string
  token_code: string
  status: string
  called_at?: string | null
  service_started_at?: string | null
}

export interface FacilityCounterSummaryItem {
  id: string
  service_id: string
  service_name: string
  name: string
  status: CounterStatus
  created_at: string
  updated_at: string
  assigned_operator?: CounterAssignedOperatorSummary | null
  active_session?: CounterActiveSessionSummary | null
}

export interface FacilityOperationalSettingsResponse {
  facility_id: string
  timezone: string
  advisory_no_show_minutes?: number | null
  operating_hours?: Record<string, OperatingWindow[]> | null
  operational_support_contact?: string | null
}

export interface FacilityOperationalSettingsUpdatePayload {
  timezone?: string
  advisory_no_show_minutes?: number | null
  operating_hours?: Record<string, OperatingWindow[]> | null
  operational_support_contact?: string | null
}

export interface ServiceAvailabilityResponse {
  id: string
  location_id: string
  name: string
  availability_status: ServiceAvailabilityStatus
  token_prefix?: string | null
}

export interface FacilityMembershipItem {
  id: string
  location_id: string
  user_id: string
  user_full_name: string
  facility_role: FacilityRole
  assigned_service_id?: string | null
  is_active: boolean
  revoked_at?: string | null
  granted_by_user_id?: string | null
  revoked_by_user_id?: string | null
  created_at: string
  updated_at: string
}

export interface CounterAssignmentItem {
  id: string
  counter_id: string
  facility_membership_id: string
  user_id: string
  service_id: string
  assigned_by_user_id?: string | null
  released_by_user_id?: string | null
  assigned_at: string
  released_at?: string | null
}

export interface PartnershipApplication {
  id: string
  location_id: string
  official_facility_name: string
  representative_name: string
  work_email: string
  official_contact_phone?: string | null
  evidence_reference?: string | null
  representative_verified: boolean
  representative_verified_at?: string | null
  representative_verified_by_user_id?: string | null
  notes?: string | null
  status: PartnershipApplicationStatus
  created_by_user_id?: string | null
  created_at: string
  updated_at: string
}

export interface PartnershipApplicationListItem extends PartnershipApplication {
  facility_name: string
  facility_city: string
  facility_partnership_status: PartnershipStatus
  facility_data_provenance: string
}

export interface ReadinessCheckItem {
  code: string
  label: string
  passed: boolean
  detail: string
}

export interface PartnershipReadinessResponse {
  facility_id: string
  partnership_status: PartnershipStatus
  ready_for_activation: boolean
  is_live_queue_eligible: boolean
  checks: ReadinessCheckItem[]
  failed_checks: string[]
  public_visibility_checks: ReadinessCheckItem[]
}

export interface PartnershipTransitionResponse {
  facility_id: string
  previous_status: PartnershipStatus
  new_status: PartnershipStatus
  is_live_queue_eligible: boolean
  reason?: string | null
  updated_at: string
}
