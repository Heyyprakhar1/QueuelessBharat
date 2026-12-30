import type {
  DirectoryCitySummary,
  DirectoryFacilityFilters,
  DirectoryFacilityPublic,
  DirectoryServicePublic,
  PaginatedResponse,
} from '../types/directory'
import { authenticatedFetch } from './auth'
import { API_BASE_URL, ApiError, parseRetryAfterSeconds } from './client'

/**
 * Explicitly opt-in simulation toggle strictly for development/test previews.
 * Defaults to false so public discovery never silently shows simulated records.
 */
export function isDevSimulationAllowed(): boolean {
  return Boolean(import.meta.env.DEV || import.meta.env.VITE_ENABLE_SIMULATION === 'true')
}

async function handleJson<T>(response: Response, fallbackMsg: string): Promise<T> {
  if (!response.ok) {
    let detail: string | undefined
    try {
      const body = await response.json()
      if (typeof body?.detail === 'string') {
        detail = body.detail
      }
    } catch {
      // ignore non-JSON error bodies
    }
    throw new ApiError(
      response.status,
      detail || `${fallbackMsg} (HTTP ${response.status})`,
      detail,
      parseRetryAfterSeconds(response.headers.get('Retry-After'))
    )
  }
  return response.json() as Promise<T>
}

/**
 * Fetches cities with published directory facilities restricted by deployment policy.
 * Never falls back to hardcoded demo cities.
 */
export async function fetchDirectoryCities(
  options: { includeSimulated?: boolean; signal?: AbortSignal } = {}
): Promise<DirectoryCitySummary[]> {
  const params = new URLSearchParams()
  if (options.includeSimulated && isDevSimulationAllowed()) {
    params.set('include_simulated', 'true')
  }
  const qs = params.toString()
  const url = `${API_BASE_URL}/api/v1/directory/cities${qs ? `?${qs}` : ''}`
  const response = await authenticatedFetch(url, {
    headers: { Accept: 'application/json' },
    signal: options.signal,
  })
  return handleJson<DirectoryCitySummary[]>(response, 'Unable to load available cities')
}

/**
 * Searches and filters published civic directory facilities with pagination.
 */
export async function fetchDirectoryFacilities(
  filters: DirectoryFacilityFilters = {},
  signal?: AbortSignal
): Promise<PaginatedResponse<DirectoryFacilityPublic>> {
  const params = new URLSearchParams()
  if (filters.city?.trim()) params.set('city', filters.city.trim())
  if (filters.state?.trim()) params.set('state', filters.state.trim())
  if (filters.q?.trim()) params.set('q', filters.q.trim())
  if (filters.category) params.set('category', filters.category)
  if (filters.ownership_type) params.set('ownership_type', filters.ownership_type)
  if (filters.verification_status) params.set('verification_status', filters.verification_status)
  if (filters.partnership_status) params.set('partnership_status', filters.partnership_status)
  if (filters.include_simulated && isDevSimulationAllowed()) {
    params.set('include_simulated', 'true')
  }
  if (typeof filters.limit === 'number') params.set('limit', String(filters.limit))
  if (typeof filters.offset === 'number') params.set('offset', String(filters.offset))

  const qs = params.toString()
  const url = `${API_BASE_URL}/api/v1/directory/facilities${qs ? `?${qs}` : ''}`
  const response = await authenticatedFetch(url, {
    headers: { Accept: 'application/json' },
    signal,
  })
  return handleJson<PaginatedResponse<DirectoryFacilityPublic>>(
    response,
    'Unable to load facilities'
  )
}

/**
 * Fetches public directory details for a single facility by stable slug.
 */
export async function fetchDirectoryFacility(
  slug: string,
  options: { includeSimulated?: boolean; signal?: AbortSignal } = {}
): Promise<DirectoryFacilityPublic> {
  const params = new URLSearchParams()
  if (options.includeSimulated && isDevSimulationAllowed()) {
    params.set('include_simulated', 'true')
  }
  const qs = params.toString()
  const url = `${API_BASE_URL}/api/v1/directory/facilities/${encodeURIComponent(slug)}${qs ? `?${qs}` : ''}`
  const response = await authenticatedFetch(url, {
    headers: { Accept: 'application/json' },
    signal: options.signal,
  })
  return handleJson<DirectoryFacilityPublic>(response, 'Facility not found')
}

/**
 * Lists published directory services associated with a facility slug.
 */
export async function fetchDirectoryFacilityServices(
  slug: string,
  options: { includeSimulated?: boolean; limit?: number; offset?: number; signal?: AbortSignal } = {}
): Promise<PaginatedResponse<DirectoryServicePublic>> {
  const params = new URLSearchParams()
  if (options.includeSimulated && isDevSimulationAllowed()) {
    params.set('include_simulated', 'true')
  }
  if (typeof options.limit === 'number') params.set('limit', String(options.limit))
  if (typeof options.offset === 'number') params.set('offset', String(options.offset))
  const qs = params.toString()
  const url = `${API_BASE_URL}/api/v1/directory/facilities/${encodeURIComponent(slug)}/services${qs ? `?${qs}` : ''}`
  const response = await authenticatedFetch(url, {
    headers: { Accept: 'application/json' },
    signal: options.signal,
  })
  return handleJson<PaginatedResponse<DirectoryServicePublic>>(
    response,
    'Unable to load services for this facility'
  )
}
