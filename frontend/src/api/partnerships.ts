import type { PaginatedResponse } from '../types/adminDirectory'
import type {
  PartnershipApplication,
  PartnershipApplicationListItem,
  PartnershipApplicationStatus,
  PartnershipReadinessResponse,
  PartnershipStatus,
  PartnershipTransitionResponse,
} from '../types/operations'
import { authenticatedFetch } from './auth'
import { API_BASE_URL, ApiError, parseRetryAfterSeconds } from './client'

async function parseOrThrow<T>(response: Response, fallback: string): Promise<T> {
  if (!response.ok) {
    let detail: string | undefined
    try {
      const body = await response.json()
      if (typeof body?.detail === 'string') {
        detail = body.detail
      } else if (Array.isArray(body?.detail) && body.detail.length > 0) {
        const first = body.detail[0]
        const loc = Array.isArray(first?.loc) ? first.loc.slice(1).join('.') : ''
        detail = loc ? `${loc}: ${first?.msg || 'Invalid value'}` : String(first?.msg || fallback)
      }
    } catch {
      // Ignore non-JSON body
    }
    throw new ApiError(
      response.status,
      detail || `${fallback} (HTTP ${response.status})`,
      detail,
      parseRetryAfterSeconds(response.headers.get('Retry-After'))
    )
  }
  return response.json() as Promise<T>
}

export async function fetchAdminPartnershipApplications(
  filters: {
    status?: PartnershipApplicationStatus | ''
    locationId?: string
    includeSimulated?: boolean
    limit?: number
    offset?: number
  } = {},
  signal?: AbortSignal
): Promise<PaginatedResponse<PartnershipApplicationListItem>> {
  const params = new URLSearchParams()
  if (filters.status) params.set('status', filters.status)
  if (filters.locationId) params.set('location_id', filters.locationId)
  params.set('include_simulated', String(Boolean(filters.includeSimulated)))
  params.set('limit', String(filters.limit ?? 50))
  params.set('offset', String(filters.offset ?? 0))

  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/admin/partnerships/applications?${params.toString()}`,
    { headers: { Accept: 'application/json' }, signal }
  )
  return parseOrThrow<PaginatedResponse<PartnershipApplicationListItem>>(
    res,
    'Unable to load partnership applications'
  )
}

export async function fetchFacilityPartnershipApplications(
  facilityId: string,
  signal?: AbortSignal
): Promise<PartnershipApplication[]> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/admin/partnerships/facilities/${encodeURIComponent(facilityId)}/applications`,
    { headers: { Accept: 'application/json' }, signal }
  )
  return parseOrThrow<PartnershipApplication[]>(
    res,
    'Unable to load facility partnership applications'
  )
}

export async function createPartnershipApplication(payload: {
  location_id: string
  official_facility_name: string
  representative_name: string
  work_email: string
  official_contact_phone?: string
  evidence_reference?: string
  notes?: string
}): Promise<PartnershipApplication> {
  const res = await authenticatedFetch(`${API_BASE_URL}/api/v1/admin/partnerships/applications`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseOrThrow<PartnershipApplication>(res, 'Unable to create partnership application')
}

export async function verifyPartnershipRepresentative(
  applicationId: string,
  payload: { evidence_reference?: string; note?: string }
): Promise<PartnershipApplication> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/admin/partnerships/applications/${encodeURIComponent(applicationId)}/verify-representative`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    }
  )
  return parseOrThrow<PartnershipApplication>(res, 'Unable to verify representative')
}

export async function updatePartnershipApplicationStatus(
  applicationId: string,
  payload: { status: PartnershipApplicationStatus; note?: string }
): Promise<PartnershipApplication> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/admin/partnerships/applications/${encodeURIComponent(applicationId)}/status`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    }
  )
  return parseOrThrow<PartnershipApplication>(
    res,
    'Unable to update partnership application status'
  )
}

export async function fetchAdminFacilityReadiness(
  facilityId: string,
  signal?: AbortSignal
): Promise<PartnershipReadinessResponse> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/admin/partnerships/facilities/${encodeURIComponent(facilityId)}/readiness`,
    { headers: { Accept: 'application/json' }, signal }
  )
  return parseOrThrow<PartnershipReadinessResponse>(res, 'Unable to evaluate operational readiness')
}

export async function transitionFacilityPartnership(
  facilityId: string,
  payload: { target_status: PartnershipStatus; reason?: string }
): Promise<PartnershipTransitionResponse> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/admin/partnerships/facilities/${encodeURIComponent(facilityId)}/transition`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    }
  )
  return parseOrThrow<PartnershipTransitionResponse>(
    res,
    'Unable to transition partnership status'
  )
}
