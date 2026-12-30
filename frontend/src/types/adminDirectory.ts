import type {
  DataProvenance,
  FacilityOwnership,
  LocationCategory,
  PaginatedResponse,
  PartnershipStatus,
  PublicationStatus,
  ServiceAvailabilityStatus,
  VerificationStatus,
} from './directory'

export type { PaginatedResponse }

export interface AdminDirectorySummary {
  total_facilities: number
  published_facilities: number
  publicly_visible_facilities: number
  draft_facilities: number
  archived_facilities: number
  unverified_facilities: number
  in_review_facilities: number
  needs_reverification_facilities: number
  verification_workload: number
  active_partners: number
  live_queue_eligible_facilities: number
  simulated_facilities: number
  pending_staff_approvals: number
  public_city_allowlist_active: boolean
}

export interface AdminFacility {
  id: string
  slug: string
  name: string
  category: LocationCategory | string
  address: string
  city: string
  city_code: string
  state: string
  state_code: string
  timezone: string
  latitude: number | null
  longitude: number | null
  status: 'active' | 'inactive' | string
  ownership_type: FacilityOwnership | string
  verification_status: VerificationStatus | string
  partnership_status: PartnershipStatus | string
  publication_status: PublicationStatus | string
  data_provenance: DataProvenance | string
  source_title: string | null
  source_url: string | null
  last_verified_at: string | null
  verified_by_user_id: string | null
  website_url: string | null
  contact_phone: string | null
  contact_email: string | null
  is_archived: boolean
  services_count: number
  created_at: string
  updated_at: string
}

export interface AdminFacilityCreatePayload {
  name: string
  slug?: string | null
  category: LocationCategory
  address: string
  city: string
  state: string
  timezone?: string
  ownership_type?: FacilityOwnership
  data_provenance?: DataProvenance
  source_title?: string | null
  source_url?: string | null
  website_url?: string | null
  contact_phone?: string | null
  contact_email?: string | null
  note?: string | null
}

export interface AdminFacilityUpdatePayload {
  name?: string
  slug?: string | null
  category?: LocationCategory
  address?: string
  city?: string
  state?: string
  timezone?: string
  status?: 'active' | 'inactive'
  ownership_type?: FacilityOwnership
  data_provenance?: DataProvenance
  source_title?: string | null
  source_url?: string | null
  website_url?: string | null
  contact_phone?: string | null
  contact_email?: string | null
  note?: string | null
}

export interface AdminFacilityFilters {
  city?: string
  q?: string
  category?: LocationCategory | ''
  ownership_type?: FacilityOwnership | ''
  verification_status?: VerificationStatus | ''
  partnership_status?: PartnershipStatus | ''
  publication_status?: PublicationStatus | ''
  data_provenance?: DataProvenance | ''
  include_archived?: boolean
  include_simulated?: boolean
  limit?: number
  offset?: number
}

export interface AdminService {
  id: string
  location_id: string
  name: string
  description: string | null
  status: 'active' | 'inactive' | string
  publication_status: PublicationStatus | string
  data_provenance: DataProvenance | string
  verification_status: VerificationStatus | string
  availability_status: ServiceAvailabilityStatus | string
  source_title: string | null
  source_url: string | null
  last_verified_at: string | null
  verified_by_user_id: string | null
  is_archived: boolean
  created_at: string
  updated_at: string
}

export interface AdminServiceCreatePayload {
  name: string
  description?: string | null
  status?: 'active' | 'inactive'
  availability_status?: ServiceAvailabilityStatus
  data_provenance?: DataProvenance
  source_title?: string | null
  source_url?: string | null
  note?: string | null
}

export interface AdminServiceUpdatePayload {
  name?: string
  description?: string | null
  status?: 'active' | 'inactive'
  availability_status?: ServiceAvailabilityStatus
  data_provenance?: DataProvenance
  source_title?: string | null
  source_url?: string | null
  note?: string | null
}

export interface AdminVerificationReviewPayload {
  verification_status: VerificationStatus
  source_title?: string | null
  source_url?: string | null
  note?: string | null
  expected_updated_at?: string | null
}

export interface AdminPublicationUpdatePayload {
  publication_status: PublicationStatus
  note?: string | null
}

export interface DirectoryAuditLog {
  id: string
  actor_user_id: string | null
  entity_type: string
  entity_id: string
  action: string
  changes: Record<string, unknown>
  note: string | null
  data_provenance?: string | null
  is_simulated?: boolean | null
  provenance_source?: 'event' | 'current_record' | 'unknown' | null
  created_at: string
}
