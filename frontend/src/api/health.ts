import type { HealthResponse } from '../types/health'
import { authenticatedFetch } from './auth'
import { API_BASE_URL, ApiError, parseRetryAfterSeconds } from './client'

/**
 * Fetches health and readiness status from the backend API.
 */
export async function fetchHealth(): Promise<HealthResponse> {
  const response = await authenticatedFetch(`${API_BASE_URL}/api/v1/health`, {
    headers: {
      Accept: 'application/json',
    },
  })

  if (!response.ok && response.status !== 503) {
    throw new ApiError(
      response.status,
      `Health check failed with HTTP ${response.status}`,
      undefined,
      parseRetryAfterSeconds(response.headers.get('Retry-After'))
    )
  }

  const data: HealthResponse = await response.json()
  return data
}
