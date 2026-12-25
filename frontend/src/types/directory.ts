/**
 * TypeScript contracts matching Sprint 1A backend schemas:
 * backend/app/schemas/directory.py and backend/app/domain/enums.py
 */

export type LocationCategory =
  | 'hospital'
  | 'government_office'
  | 'rto'
  | 'municipal_service_centre'
  | 'university'
  | 'college'
  | 'diagnostic_centre'
  | 'bank'
  | 'restaurant'
  | 'cafeteria'
  | 'hotel'
  | 'public_service_centre'

export type FacilityOwnership = 'government' | 'private' | 'ppp' | 'unknown'

export type VerificationStatus =
  | 'unverified'
  | 'in_review'
  | 'verified'
  | 'needs_reverification'
  | 'rejected'

export type PartnershipStatus =
  | 'unpartnered'
  | 'partner_requested'
  | 'onboarding'
  | 'active_partner'
  | 'suspended'

export type DataProvenance =
  | 'simulated'
  | 'verified_source'
  | 'manually_maintained'
  | 'unverified'

export type PublicationStatus = 'draft' | 'published' | 'archived'

export type ServiceAvailabilityStatus =
  | 'available'
  | 'temporarily_unavailable'
  | 'discontinued'
  | 'unknown'

export interface PaginatedResponse<T> {
  items: T[]
  total: number
  limit: number
  offset: number
}

export interface DirectoryCitySummary {
  city: string
  city_code: string
  state: string
  state_code: string
  facility_count: number
}

export interface DirectoryFacilityPublic {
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
  status: string
  ownership_type: FacilityOwnership | string
  verification_status: VerificationStatus | string
  partnership_status: PartnershipStatus | string
  data_provenance: DataProvenance | string
  is_simulated: boolean
  is_verified_partner: boolean
  live_queue_enabled: boolean
  source_title: string | null
  source_url: string | null
  last_verified_at: string | null
  website_url: string | null
  contact_phone: string | null
  contact_email: string | null
  services_count: number
  created_at: string
  updated_at: string
}

export interface DirectoryServicePublic {
  id: string
  location_id: string
  name: string
  description: string | null
  status: string
  availability_status: ServiceAvailabilityStatus | string
  verification_status: VerificationStatus | string
  data_provenance: DataProvenance | string
  is_simulated: boolean
  live_queue_enabled: boolean
  source_title: string | null
  source_url: string | null
  last_verified_at: string | null
  created_at: string
  updated_at: string
}

export interface DirectoryFacilityFilters {
  city?: string
  state?: string
  q?: string
  category?: LocationCategory | ''
  ownership_type?: FacilityOwnership | ''
  verification_status?: VerificationStatus | ''
  partnership_status?: PartnershipStatus | ''
  include_simulated?: boolean
  limit?: number
  offset?: number
}
