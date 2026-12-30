import type {
  AdminDirectorySummary,
  AdminFacility,
  AdminFacilityCreatePayload,
  AdminFacilityFilters,
  AdminFacilityUpdatePayload,
  AdminPublicationUpdatePayload,
  AdminService,
  AdminServiceCreatePayload,
  AdminServiceUpdatePayload,
  AdminVerificationReviewPayload,
  DirectoryAuditLog,
  PaginatedResponse,
} from '../types/adminDirectory'
import { authenticatedFetch } from './auth'
import { API_BASE_URL, ApiError, parseRetryAfterSeconds } from './client'

async function parseJsonOrThrow<T>(response: Response, fallback: string): Promise<T> {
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
      // Ignore non-JSON error body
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

export async function fetchAdminDirectorySummary(
  signal?: AbortSignal
): Promise<AdminDirectorySummary> {
  const res = await authenticatedFetch(`${API_BASE_URL}/api/v1/admin/directory/summary`, {
    headers: { Accept: 'application/json' },
    signal,
  })
  return parseJsonOrThrow<AdminDirectorySummary>(res, 'Unable to load directory summary')
}

export async function fetchAdminFacilities(
  filters: AdminFacilityFilters = {},
  signal?: AbortSignal
): Promise<PaginatedResponse<AdminFacility>> {
  const params = new URLSearchParams()
  if (filters.city?.trim()) params.set('city', filters.city.trim())
  if (filters.q?.trim()) params.set('q', filters.q.trim())
  if (filters.category) params.set('category', filters.category)
  if (filters.ownership_type) params.set('ownership_type', filters.ownership_type)
  if (filters.verification_status) params.set('verification_status', filters.verification_status)
  if (filters.partnership_status) params.set('partnership_status', filters.partnership_status)
  if (filters.publication_status) params.set('publication_status', filters.publication_status)
  if (filters.data_provenance) params.set('data_provenance', filters.data_provenance)
  params.set('include_archived', String(Boolean(filters.include_archived)))
  params.set('include_simulated', String(Boolean(filters.include_simulated)))
  params.set('limit', String(filters.limit ?? 20))
  params.set('offset', String(filters.offset ?? 0))

  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/admin/directory/facilities?${params.toString()}`,
    { headers: { Accept: 'application/json' }, signal }
  )
  return parseJsonOrThrow<PaginatedResponse<AdminFacility>>(res, 'Unable to load facilities')
}

export async function fetchAdminFacility(
  facilityId: string,
  signal?: AbortSignal
): Promise<AdminFacility> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/admin/directory/facilities/${encodeURIComponent(facilityId)}`,
    { headers: { Accept: 'application/json' }, signal }
  )
  return parseJsonOrThrow<AdminFacility>(res, 'Unable to load facility')
}

export async function createAdminFacility(
  payload: AdminFacilityCreatePayload
): Promise<AdminFacility> {
  const res = await authenticatedFetch(`${API_BASE_URL}/api/v1/admin/directory/facilities`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseJsonOrThrow<AdminFacility>(res, 'Unable to create facility')
}

export async function updateAdminFacility(
  facilityId: string,
  payload: AdminFacilityUpdatePayload
): Promise<AdminFacility> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/admin/directory/facilities/${encodeURIComponent(facilityId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    }
  )
  return parseJsonOrThrow<AdminFacility>(res, 'Unable to update facility')
}

export async function reviewAdminFacility(
  facilityId: string,
  payload: AdminVerificationReviewPayload
): Promise<AdminFacility> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/admin/directory/facilities/${encodeURIComponent(facilityId)}/review`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    }
  )
  return parseJsonOrThrow<AdminFacility>(res, 'Unable to record verification review')
}

export async function setAdminFacilityPublication(
  facilityId: string,
  payload: AdminPublicationUpdatePayload
): Promise<AdminFacility> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/admin/directory/facilities/${encodeURIComponent(facilityId)}/publication`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    }
  )
  return parseJsonOrThrow<AdminFacility>(res, 'Unable to update publication status')
}

export async function fetchAdminFacilityServices(
  facilityId: string,
  options: {
    includeArchived?: boolean
    includeSimulated?: boolean
    limit?: number
    offset?: number
    signal?: AbortSignal
  } = {}
): Promise<PaginatedResponse<AdminService>> {
  const params = new URLSearchParams()
  params.set('include_archived', String(options.includeArchived ?? true))
  params.set('include_simulated', String(options.includeSimulated ?? false))
  params.set('limit', String(options.limit ?? 50))
  params.set('offset', String(options.offset ?? 0))

  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/admin/directory/facilities/${encodeURIComponent(facilityId)}/services?${params.toString()}`,
    { headers: { Accept: 'application/json' }, signal: options.signal }
  )
  return parseJsonOrThrow<PaginatedResponse<AdminService>>(res, 'Unable to load facility services')
}

export async function createAdminService(
  facilityId: string,
  payload: AdminServiceCreatePayload
): Promise<AdminService> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/admin/directory/facilities/${encodeURIComponent(facilityId)}/services`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    }
  )
  return parseJsonOrThrow<AdminService>(res, 'Unable to create service')
}

export async function updateAdminService(
  serviceId: string,
  payload: AdminServiceUpdatePayload
): Promise<AdminService> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/admin/directory/services/${encodeURIComponent(serviceId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    }
  )
  return parseJsonOrThrow<AdminService>(res, 'Unable to update service')
}

export async function reviewAdminService(
  serviceId: string,
  payload: AdminVerificationReviewPayload
): Promise<AdminService> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/admin/directory/services/${encodeURIComponent(serviceId)}/review`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    }
  )
  return parseJsonOrThrow<AdminService>(res, 'Unable to review service')
}

export async function setAdminServicePublication(
  serviceId: string,
  payload: AdminPublicationUpdatePayload
): Promise<AdminService> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/admin/directory/services/${encodeURIComponent(serviceId)}/publication`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    }
  )
  return parseJsonOrThrow<AdminService>(res, 'Unable to update service publication')
}

export async function fetchAdminAuditLogs(
  options: { entityType?: string; entityId?: string; limit?: number; offset?: number; signal?: AbortSignal } = {}
): Promise<PaginatedResponse<DirectoryAuditLog>> {
  const params = new URLSearchParams()
  if (options.entityType?.trim()) params.set('entity_type', options.entityType.trim())
  if (options.entityId?.trim()) params.set('entity_id', options.entityId.trim())
  params.set('limit', String(options.limit ?? 30))
  params.set('offset', String(options.offset ?? 0))

  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/admin/directory/audit-logs?${params.toString()}`,
    { headers: { Accept: 'application/json' }, signal: options.signal }
  )
  return parseJsonOrThrow<PaginatedResponse<DirectoryAuditLog>>(res, 'Unable to load audit logs')
}
